// Headless Playwright boot smoke test against `vite preview` (ADR-0010, ticket #113).
// Verifies Orbit Eats title renders, WebGL initializes without console/page/network
// errors, and clicking Play enters the live HUD.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SWIFTSHADER_ARGS = Object.freeze([
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--no-sandbox',
]);

const SYSTEM_CHROMIUM_FALLBACK = '/usr/bin/chromium';

/**
 * Resolve Playwright Chromium launch options: honors PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
 * uses Playwright's bundled browser when present (CI), and falls back to /usr/bin/chromium
 * on local Linux dev hosts without a downloaded ms-playwright cache.
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   bundledExecutablePath?: string,
 *   existsSyncImpl?: (p: string) => boolean,
 * }} [options]
 */
export function resolveChromiumLaunchOptions(options = {}) {
  const env = options.env ?? process.env;
  const exists = options.existsSyncImpl ?? existsSync;
  const base = {
    headless: true,
    args: [...SWIFTSHADER_ARGS],
  };
  if (env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return { ...base, executablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH };
  }
  if (options.bundledExecutablePath && exists(options.bundledExecutablePath)) {
    return base;
  }
  if (exists(SYSTEM_CHROMIUM_FALLBACK)) {
    return { ...base, executablePath: SYSTEM_CHROMIUM_FALLBACK };
  }
  return base;
}

function findFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4173;
      srv.close(() => resolvePort(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not ready yet.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

export async function runSmokeTest() {
  const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const distDir = join(rootDir, 'dist');
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error('dist/index.html missing — run `npm run build` before `npm run test:smoke`');
  }

  const { chromium } = await import('playwright');
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}/chats-cool-game/`;
  const viteBin = join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');

  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let serverStderr = '';
  server.stderr.on('data', (chunk) => {
    serverStderr += chunk.toString();
  });

  let browser = null;
  try {
    await waitForServer(baseUrl, 15000);

    let bundledPath = '';
    try {
      bundledPath = chromium.executablePath();
    } catch {
      bundledPath = '';
    }
    const launchOptions = resolveChromiumLaunchOptions({
      bundledExecutablePath: bundledPath,
    });
    browser = await chromium.launch(launchOptions);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('requestfailed', (req) => {
      errors.push(`requestfailed: ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        errors.push(`http ${res.status()}: ${res.url()}`);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(
      () => document.body.dataset.screen === 'title',
      null,
      { timeout: 15000 }
    );
    await page.locator('#title-screen').waitFor({ state: 'visible', timeout: 10000 });

    const titleHeading = (await page.locator('#title-screen h1').textContent())?.trim() ?? '';
    if (!titleHeading.includes('Orbit Eats')) {
      throw new Error(`Expected Orbit Eats title heading, got: '${titleHeading}'`);
    }

    const webglInfo = await page.evaluate(() => {
      const canvas = document.querySelector('canvas:not(#radar-canvas)');
      if (!canvas) return { ok: false, reason: 'missing WebGL canvas' };
      const rect = canvas.getBoundingClientRect();
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      return {
        ok: rect.width > 0 && rect.height > 0 && canvas.width > 0 && canvas.height > 0,
        width: canvas.width,
        height: canvas.height,
        hasContext: Boolean(gl),
      };
    });
    if (!webglInfo.ok) {
      throw new Error(`WebGL canvas failed check: ${JSON.stringify(webglInfo)}`);
    }

    // Click Play and wait through Tier 1 asset preload into live HUD.
    await page.locator('#play').click();
    await page.waitForFunction(
      () => document.body.dataset.screen === 'playing',
      null,
      { timeout: 20000 }
    );

    for (const hudSelector of ['#delivery-hud', '#wallet-hud', '#health-hud']) {
      await page.locator(hudSelector).waitFor({ state: 'visible', timeout: 5000 });
    }

    // Let several frames render to surface any deferred WebGL or asset errors.
    await page.waitForTimeout(500);

    if (errors.length > 0) {
      throw new Error(`Runtime errors during smoke test:\n  ${errors.join('\n  ')}`);
    }

    console.log(
      `smoke-test: PASS (title='${titleHeading}', canvas=${webglInfo.width}x${webglInfo.height}, live HUD verified, 0 errors)`
    );
  } catch (err) {
    if (serverStderr.trim()) {
      console.error('vite preview stderr:', serverStderr.trim());
    }
    throw err;
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runSmokeTest().catch((err) => {
    console.error(`smoke-test: FAIL — ${err.message}`);
    process.exit(1);
  });
}
