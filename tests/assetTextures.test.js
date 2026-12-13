import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectUsedAssetNames } from '../scripts/standaloneAssets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assetsSrcDir = join(root, 'assets-src');
const manifest = JSON.parse(readFileSync(join(assetsSrcDir, 'asset-index.json'), 'utf8'));
const byName = new Map();
for (const entries of Object.values(manifest)) {
  for (const e of entries) byName.set(e.name, e);
}

function resolveSourcePath(entry) {
  return join(assetsSrcDir, entry.path.replace(/^assets\//, ''));
}

describe('GLB asset textures', () => {
  it('every referenced GLB has zero external image URIs and valid embedded image bytes', () => {
    const used = [...collectUsedAssetNames(join(root, 'src'), manifest)].sort();
    expect(used.length).toBeGreaterThan(0);
    const broken = [];
    for (const name of used) {
      const entry = byName.get(name);
      const buf = readFileSync(resolveSourcePath(entry));
      if (buf.readUInt32LE(0) !== 0x46546c67) continue;
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
      const binOff = 20 + jsonLen;
      const binLen = binOff < buf.length ? buf.readUInt32LE(binOff) : 0;
      const bin = binOff < buf.length ? buf.subarray(binOff + 8, binOff + 8 + binLen) : Buffer.alloc(0);
      for (const img of gltf.images || []) {
        if (img.uri && !img.uri.startsWith('data:')) {
          broken.push(`${name}: external URI ${img.uri}`);
        } else if (img.bufferView !== undefined) {
          const bv = gltf.bufferViews[img.bufferView];
          const off = bv.byteOffset ?? 0;
          const slice = bin.subarray(off, off + bv.byteLength);
          const isPng = slice.length >= 8 && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47;
          const isJpg = slice.length >= 3 && slice[0] === 0xff && slice[1] === 0xd8 && slice[2] === 0xff;
          if (!isPng && !isJpg) broken.push(`${name}: invalid embedded image bytes`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('core character and tree assets embed a valid texture', () => {
    const mustHaveImage = ['character-a', 'tree-large', 'tree-small', 'tree-pine'];
    for (const name of mustHaveImage) {
      const entry = byName.get(name);
      expect(entry, `missing manifest entry ${name}`).toBeDefined();
      const buf = readFileSync(resolveSourcePath(entry));
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
      expect((gltf.images || []).length, `${name} has no embedded image`).toBeGreaterThan(0);
      expect(gltf.images[0].bufferView, `${name} image not embedded in bufferView`).toBeDefined();
    }
  });
});
