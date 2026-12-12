// Build-artifact integrity verifier (ADR-0010, ticket #113).
// Verifies required shell/PWA files, Three.js vendor chunk split, base paths,
// content-hashed referenced assets, zero unreferenced kit bloat, SW precache
// hygiene, and gzip/raw bundle budgets.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { collectUsedAssetNames } from './standaloneAssets.mjs';
import { buildPrunedManifest } from './viteAssetPlugin.mjs';

export const DEFAULT_BASE_PATH = '/chats-cool-game/';
export const MAX_APP_JS_GZIP_BYTES = 250 * 1024;
export const MAX_TOTAL_RAW_BYTES = 15 * 1024 * 1024;

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function toPosix(p) {
  return p.split('\\').join('/');
}

/**
 * Verify dist/ output against Orbit Eats production build budgets & invariants.
 * @param {{
 *   distDir?: string,
 *   assetsSrcDir?: string,
 *   srcDir?: string,
 *   basePath?: string,
 *   maxAppJsGzipBytes?: number,
 *   maxTotalRawBytes?: number,
 * }} [options]
 */
export function verifyDist(options = {}) {
  const rootDir = process.cwd();
  const distDir = resolve(options.distDir ?? join(rootDir, 'dist'));
  const assetsSrcDir = resolve(options.assetsSrcDir ?? join(rootDir, 'assets-src'));
  const srcDir = resolve(options.srcDir ?? join(rootDir, 'src'));
  const basePath = options.basePath ?? DEFAULT_BASE_PATH;
  const maxAppJsGzipBytes = options.maxAppJsGzipBytes ?? MAX_APP_JS_GZIP_BYTES;
  const maxTotalRawBytes = options.maxTotalRawBytes ?? MAX_TOTAL_RAW_BYTES;

  const errors = [];
  const metrics = {
    referencedCount: 0,
    kitFilesOnDisk: 0,
    appJsGzipBytes: 0,
    vendorThreeGzipBytes: 0,
    totalRawBytes: 0,
  };

  // 1. Required shell & PWA files exist.
  const requiredFiles = [
    'index.html',
    'manifest.webmanifest',
    'sw.js',
    'assets/asset-index.json',
  ];
  for (const rel of requiredFiles) {
    if (!existsSync(join(distDir, rel))) {
      errors.push(`Missing required build output: dist/${rel}`);
    }
  }

  // 2. PWA manifest icons exist in dist/.
  const manifestPath = join(distDir, 'manifest.webmanifest');
  if (existsSync(manifestPath)) {
    const webManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const icon of webManifest.icons ?? []) {
      const iconRel = icon.src.replace(/^\/+/, '');
      if (!existsSync(join(distDir, iconRel))) {
        errors.push(`Missing PWA manifest icon in dist/: ${icon.src}`);
      }
    }
  }

  // 3. Base-path sanity in dist/index.html.
  const indexHtmlPath = join(distDir, 'index.html');
  if (existsSync(indexHtmlPath)) {
    const html = readFileSync(indexHtmlPath, 'utf8');
    const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
    if (!html.includes(`${normalizedBase}assets/`)) {
      errors.push(`dist/index.html missing expected base path '${normalizedBase}assets/'`);
    }
    if (html.includes('dev.html')) {
      errors.push('dist/index.html still references legacy dev.html');
    }
  }

  // 4. Three.js vendor chunk split & App JS gzipped budget (< 250 KB).
  const assetsDir = join(distDir, 'assets');
  const topLevelAssets = existsSync(assetsDir)
    ? readdirSync(assetsDir, { withFileTypes: true }).filter((e) => e.isFile())
    : [];
  const jsFiles = topLevelAssets.filter((e) => e.name.endsWith('.js')).map((e) => e.name);
  const vendorChunks = jsFiles.filter((name) => name.startsWith('vendor-three-'));
  if (vendorChunks.length === 0) {
    errors.push('Missing Three.js vendor chunk (expected dist/assets/vendor-three-*.js)');
  }
  for (const name of jsFiles) {
    const gz = gzipSync(readFileSync(join(assetsDir, name))).length;
    if (name.startsWith('vendor-three-')) {
      metrics.vendorThreeGzipBytes += gz;
    } else {
      metrics.appJsGzipBytes += gz;
    }
  }
  if (metrics.appJsGzipBytes >= maxAppJsGzipBytes) {
    errors.push(
      `App JS gzipped size ${(metrics.appJsGzipBytes / 1024).toFixed(1)} KB exceeds ${(maxAppJsGzipBytes / 1024).toFixed(0)} KB budget`
    );
  }

  // 5. Referenced assets present & content-hashed; zero unreferenced kit bloat.
  const fullManifest = JSON.parse(readFileSync(join(assetsSrcDir, 'asset-index.json'), 'utf8'));
  const usedNames = collectUsedAssetNames(srcDir, fullManifest);
  const { filesToCopy } = buildPrunedManifest(fullManifest, usedNames);
  metrics.referencedCount = filesToCopy.length;

  const distAssetIndexPath = join(distDir, 'assets', 'asset-index.json');
  const expectedKitFiles = new Set();
  if (existsSync(distAssetIndexPath)) {
    const distManifest = JSON.parse(readFileSync(distAssetIndexPath, 'utf8'));
    const distByName = new Map();
    for (const entries of Object.values(distManifest)) {
      for (const entry of entries) distByName.set(entry.name, entry);
    }

    for (const expected of filesToCopy) {
      const entry = distByName.get(expected.name);
      if (!entry) {
        errors.push(`Referenced asset missing from dist/assets/asset-index.json: ${expected.name}`);
        continue;
      }
      if (!/\.[0-9a-f]{8}\.[a-z0-9]+$/i.test(entry.path)) {
        errors.push(`Asset path is not content-hashed: ${entry.name} -> ${entry.path}`);
      }
      expectedKitFiles.add(entry.path);
      if (!existsSync(join(distDir, entry.path))) {
        errors.push(`Referenced hashed asset missing on disk: dist/${entry.path}`);
      }
    }

    if (distByName.size !== filesToCopy.length) {
      errors.push(
        `dist/assets/asset-index.json has ${distByName.size} entries, expected ${filesToCopy.length} referenced entries`
      );
    }
  }

  // Check every file inside dist/assets/<kit>/** matches expectedKitFiles exactly.
  if (existsSync(assetsDir)) {
    const kitDirs = readdirSync(assetsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
    for (const kd of kitDirs) {
      for (const fullFile of walkFiles(join(assetsDir, kd.name))) {
        const rel = toPosix(relative(distDir, fullFile));
        metrics.kitFilesOnDisk++;
        if (!expectedKitFiles.has(rel)) {
          errors.push(`Extra unreferenced kit file in dist/: ${rel}`);
        }
      }
    }
  }

  // 6. Service worker precache hygiene: precache Tier 0 JS shell, never kit GLBs or asset-index.json.
  const swPath = join(distDir, 'sw.js');
  if (existsSync(swPath)) {
    const swText = readFileSync(swPath, 'utf8');
    const precacheMatch = swText.match(/precacheAndRoute\(\[([^\]]*)\]/);
    const precacheList = precacheMatch ? precacheMatch[1] : '';
    if (!precacheList.includes('assets/vendor-three-')) {
      errors.push('dist/sw.js does not precache the Tier 0 vendor-three chunk');
    }
    if (/\.(?:glb|webp)/i.test(precacheList)) {
      errors.push('dist/sw.js precaches .glb/.webp kit assets (should be runtime CacheFirst only)');
    }
    if (precacheList.includes('asset-index.json')) {
      errors.push('dist/sw.js precaches asset-index.json (should be NetworkFirst only)');
    }
  }

  // 7. Total raw dist/ size budget (< 15 MB).
  for (const fullFile of walkFiles(distDir)) {
    metrics.totalRawBytes += statSync(fullFile).size;
  }
  if (metrics.totalRawBytes >= maxTotalRawBytes) {
    errors.push(
      `Total dist/ raw size ${(metrics.totalRawBytes / (1024 * 1024)).toFixed(2)} MB exceeds ${(maxTotalRawBytes / (1024 * 1024)).toFixed(0)} MB budget`
    );
  }

  return { ok: errors.length === 0, errors, metrics };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { ok, errors, metrics } = verifyDist();
  console.log(
    `verify-dist: ${metrics.referencedCount} referenced assets (${metrics.kitFilesOnDisk} kit files on disk), app JS ${(metrics.appJsGzipBytes / 1024).toFixed(1)} KB gzipped, vendor-three ${(metrics.vendorThreeGzipBytes / 1024).toFixed(1)} KB gzipped, total ${(metrics.totalRawBytes / (1024 * 1024)).toFixed(2)} MB raw`
  );
  if (!ok) {
    for (const err of errors) console.error(`  FAIL: ${err}`);
    process.exit(1);
  }
  console.log('verify-dist: PASS');
}
