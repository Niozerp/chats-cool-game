import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPrunedManifest,
  hashedAssetFilename,
  pruneAndEmitAssets,
} from '../scripts/viteAssetPlugin.mjs';

describe('viteAssetPlugin', () => {
  it('inserts the 8-char content hash before the file extension', () => {
    expect(hashedAssetFilename('assets/toy-car-kit/vehicle-suv.glb', 'a1b2c3d4')).toBe(
      'assets/toy-car-kit/vehicle-suv.a1b2c3d4.glb'
    );
  });

  it('prunes unreferenced entries, drops empty kits, and preserves last-kit-wins duplicate resolution', () => {
    const fullManifest = {
      'holiday-kit': [
        { name: 'tree', path: 'assets/holiday-kit/tree.glb', hash: '11111111', scale: 1 },
        { name: 'snowman', path: 'assets/holiday-kit/snowman.glb', hash: '22222222', scale: 1 },
      ],
      'toy-car-kit': [
        { name: 'tree', path: 'assets/toy-car-kit/tree.glb', hash: '33333333', scale: 4.5 },
        { name: 'vehicle-suv', path: 'assets/toy-car-kit/vehicle-suv.glb', hash: '44444444', scale: 4.5, referenceSizeMeters: 4 },
      ],
      'unused-kit': [
        { name: 'unused-prop', path: 'assets/unused-kit/unused-prop.glb', hash: '55555555', scale: 1 },
      ],
    };

    const { prunedManifest, filesToCopy } = buildPrunedManifest(
      fullManifest,
      new Set(['tree', 'vehicle-suv'])
    );

    expect(Object.keys(prunedManifest)).toEqual(['toy-car-kit']);
    expect(prunedManifest['toy-car-kit']).toEqual([
      {
        name: 'tree',
        path: 'assets/toy-car-kit/tree.33333333.glb',
        hash: '33333333',
        scale: 4.5,
      },
      {
        name: 'vehicle-suv',
        path: 'assets/toy-car-kit/vehicle-suv.44444444.glb',
        hash: '44444444',
        scale: 4.5,
        referenceSizeMeters: 4,
      },
    ]);
    expect(filesToCopy).toHaveLength(2);
  });

  it('recursively scans nested src/ subfolders, copies only referenced assets hashed, and writes pruned asset-index.json', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'orbit-eats-prune-'));
    try {
      const assetsSrcDir = join(tmp, 'assets-src');
      const srcDir = join(tmp, 'src');
      const outDir = join(tmp, 'dist');
      mkdirSync(join(assetsSrcDir, 'kit-a'), { recursive: true });
      mkdirSync(join(srcDir, 'game'), { recursive: true });
      mkdirSync(outDir, { recursive: true });

      writeFileSync(join(assetsSrcDir, 'kit-a', 'used-model.glb'), Buffer.from('GLB_USED'));
      writeFileSync(join(assetsSrcDir, 'kit-a', 'unused-model.glb'), Buffer.from('GLB_UNUSED'));
      writeFileSync(join(assetsSrcDir, 'kit-a', 'LICENSE.txt'), 'CC0');
      writeFileSync(
        join(assetsSrcDir, 'asset-index.json'),
        JSON.stringify({
          'kit-a': [
            { name: 'used-model', path: 'assets/kit-a/used-model.glb', hash: 'abcdef01', scale: 2 },
            { name: 'unused-model', path: 'assets/kit-a/unused-model.glb', hash: '99999999', scale: 2 },
          ],
        })
      );
      // Reference lives inside nested src/game/ folder (matching post-#114 layout).
      writeFileSync(join(srcDir, 'game', 'catalog.js'), "export const MODEL = 'used-model';\n");

      const result = pruneAndEmitAssets({ assetsSrcDir, srcDir, outDir });
      expect(result.usedCount).toBe(1);
      expect(existsSync(join(outDir, 'assets', 'kit-a', 'used-model.abcdef01.glb'))).toBe(true);
      expect(existsSync(join(outDir, 'assets', 'kit-a', 'unused-model.99999999.glb'))).toBe(false);
      expect(existsSync(join(outDir, 'assets', 'kit-a', 'LICENSE.txt'))).toBe(false);

      const emittedManifest = JSON.parse(
        readFileSync(join(outDir, 'assets', 'asset-index.json'), 'utf8')
      );
      expect(emittedManifest).toEqual({
        'kit-a': [
          {
            name: 'used-model',
            path: 'assets/kit-a/used-model.abcdef01.glb',
            hash: 'abcdef01',
            scale: 2,
          },
        ],
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
