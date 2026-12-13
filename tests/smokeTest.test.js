import { describe, expect, it } from 'vitest';
import { SWIFTSHADER_ARGS, resolveChromiumLaunchOptions } from '../scripts/smoke-test.mjs';

describe('resolveChromiumLaunchOptions', () => {
  it('prefers PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH when set', () => {
    const opts = resolveChromiumLaunchOptions({
      env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/custom/chrome' },
      bundledExecutablePath: '/bundled/chrome',
      existsSyncImpl: () => true,
    });
    expect(opts.executablePath).toBe('/custom/chrome');
    expect(opts.headless).toBe(true);
    expect(opts.args).toEqual(SWIFTSHADER_ARGS);
  });

  it('uses Playwright bundled chromium when installed and no env override is set', () => {
    const opts = resolveChromiumLaunchOptions({
      env: {},
      bundledExecutablePath: '/cache/ms-playwright/chrome',
      existsSyncImpl: (p) => p === '/cache/ms-playwright/chrome',
    });
    expect(opts.executablePath).toBeUndefined();
    expect(opts.args).toContain('--use-angle=swiftshader');
  });

  it('falls back to /usr/bin/chromium when Playwright bundled binary is absent locally', () => {
    const opts = resolveChromiumLaunchOptions({
      env: {},
      bundledExecutablePath: '/cache/ms-playwright/missing',
      existsSyncImpl: (p) => p === '/usr/bin/chromium',
    });
    expect(opts.executablePath).toBe('/usr/bin/chromium');
  });
});
