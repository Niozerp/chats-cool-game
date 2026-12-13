import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyDist } from '../scripts/verify-dist.mjs';

function buildValidFixture(tmp) {
  const assetsSrcDir = join(tmp, 'assets-src');
  const srcDir = join(tmp, 'src');
  const distDir = join(tmp, 'dist');
  mkdirSync(join(assetsSrcDir, 'kit-a'), { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(join(distDir, 'assets', 'kit-a'), { recursive: true });

  writeFileSync(
    join(assetsSrcDir, 'asset-index.json'),
    JSON.stringify({
      'kit-a': [
        { name: 'hero', path: 'assets/kit-a/hero.glb', hash: '1234abcd', scale: 1 },
        { name: 'unused', path: 'assets/kit-a/unused.glb', hash: 'deadbeef', scale: 1 },
      ],
    })
  );
  writeFileSync(join(srcDir, 'main.js'), "export const HERO = 'hero';\n");

  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><script type="module" src="/chats-cool-game/assets/index-abc123.js"></script>'
  );
  writeFileSync(
    join(distDir, 'manifest.webmanifest'),
    JSON.stringify({
      name: 'Orbit Eats',
      icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
    })
  );
  writeFileSync(join(distDir, 'pwa-192x192.png'), Buffer.from('PNG'));
  writeFileSync(
    join(distDir, 'sw.js'),
    'e.precacheAndRoute([{url:"index.html"},{url:"assets/index-abc123.js"},{url:"assets/vendor-three-xyz789.js"}],{});'
  );
  writeFileSync(join(distDir, 'assets', 'index-abc123.js'), 'console.log("app");');
  writeFileSync(join(distDir, 'assets', 'vendor-three-xyz789.js'), 'export const THREE = {};');
  writeFileSync(join(distDir, 'assets', 'kit-a', 'hero.1234abcd.glb'), Buffer.from('GLB'));
  writeFileSync(
    join(distDir, 'assets', 'asset-index.json'),
    JSON.stringify({
      'kit-a': [
        { name: 'hero', path: 'assets/kit-a/hero.1234abcd.glb', hash: '1234abcd', scale: 1 },
      ],
    })
  );
  return { assetsSrcDir, srcDir, distDir };
}

describe('verifyDist', () => {
  it('passes on a valid multi-asset dist output and returns measured metrics', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'orbit-eats-verify-ok-'));
    try {
      const fixture = buildValidFixture(tmp);
      const result = verifyDist(fixture);
      expect(result.errors).toEqual([]);
      expect(result.metrics.referencedCount).toBe(1);
      expect(result.metrics.appJsGzipBytes).toBeGreaterThan(0);
      expect(result.metrics.totalRawBytes).toBeGreaterThan(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags unreferenced kit bloat, wrong base path, missing vendor chunk, and budget violations', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'orbit-eats-verify-fail-'));
    try {
      const fixture = buildValidFixture(tmp);
      // Inject unreferenced kit bloat + bad base path + oversized raw budget
      writeFileSync(join(fixture.distDir, 'assets', 'kit-a', 'LICENSE.txt'), 'bloat');
      writeFileSync(join(fixture.distDir, 'index.html'), '<script src="/assets/index-abc123.js"></script>');
      rmSync(join(fixture.distDir, 'assets', 'vendor-three-xyz789.js'));

      const result = verifyDist({ ...fixture, maxTotalRawBytes: 10 });
      expect(result.errors.some((e) => /unreferenced|extra/i.test(e))).toBe(true);
      expect(result.errors.some((e) => /base path/i.test(e))).toBe(true);
      expect(result.errors.some((e) => /vendor-three/i.test(e))).toBe(true);
      expect(result.errors.some((e) => /raw size/i.test(e))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
