import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { props as streetProps, BOUNDS as STREET_BOUNDS } from '../src/streetLayout.js';
import { generateLevel, DEFAULT_WORLD_SEED } from '../src/generator.js';
import { BIOMES } from '../src/story.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'asset-index.json'), 'utf8'));
const byName = new Map();
for (const entries of Object.values(manifest)) {
  for (const e of entries) byName.set(e.name, e);
}

function usedAssetNames() {
  const used = new Set();
  for (const f of readdirSync(join(root, 'src'))) {
    if (!f.endsWith('.js')) continue;
    const src = readFileSync(join(root, 'src', f), 'utf8');
    for (const m of src.matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)) {
      if (byName.has(m[1])) used.add(m[1]);
    }
  }
  return [...used].sort();
}

describe('GLB asset textures', () => {
  it('every referenced GLB has zero external image URIs and valid embedded image bytes', () => {
    const used = usedAssetNames();
    expect(used.length).toBeGreaterThan(20);
    const broken = [];
    for (const name of used) {
      const entry = byName.get(name);
      const buf = readFileSync(join(root, 'public', entry.path));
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

  it('every story NPC and tree asset embeds a valid texture', () => {
    const mustHaveImage = [...BIOMES.map((b) => b.npcAsset), 'character-a', 'tree-large', 'tree-small', 'tree-pine'];
    for (const name of mustHaveImage) {
      const entry = byName.get(name);
      expect(entry, `missing manifest entry ${name}`).toBeDefined();
      const buf = readFileSync(join(root, 'public', entry.path));
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
      expect((gltf.images || []).length, `${name} has no embedded image`).toBeGreaterThan(0);
      expect(gltf.images[0].bufferView, `${name} image not embedded in bufferView`).toBeDefined();
    }
  });
});

describe('natural level containment', () => {
  it('Level 1 encloses left, right, rear cul-de-sac, and far backdrop without blocking the road', () => {
    const left = streetProps.filter((p) => p.x <= -10 && p.z >= STREET_BOUNDS.minZ && p.z <= STREET_BOUNDS.maxZ);
    const right = streetProps.filter((p) => p.x >= 10 && p.z >= STREET_BOUNDS.minZ && p.z <= STREET_BOUNDS.maxZ);
    const rear = streetProps.filter((p) => p.z < STREET_BOUNDS.minZ);
    const far = streetProps.filter((p) => p.z > STREET_BOUNDS.maxZ);
    expect(left.length).toBeGreaterThanOrEqual(12);
    expect(right.length).toBeGreaterThanOrEqual(12);
    expect(rear.length).toBeGreaterThanOrEqual(8);
    expect(far.length).toBeGreaterThanOrEqual(6);
    const onRoad = streetProps.filter((p) => Math.abs(p.x) < 7 && p.z >= STREET_BOUNDS.minZ && p.z <= STREET_BOUNDS.maxZ);
    expect(onRoad).toEqual([]);
  });

  it('generated levels across all 4 biomes enclose all sides and keep the road clear', () => {
    for (let levelIndex = 1; levelIndex <= 4; levelIndex++) {
      const lvl = generateLevel(DEFAULT_WORLD_SEED, levelIndex, 0);
      const first = lvl.spine[0].layout;
      const last = lvl.spine[lvl.spine.length - 1].layout;
      expect(first.props.filter((p) => p.z < first.bounds.minZ).length).toBeGreaterThanOrEqual(8);
      expect(last.props.filter((p) => p.z > last.bounds.maxZ).length).toBeGreaterThanOrEqual(6);
      for (const area of lvl.spine) {
        const b = area.layout.bounds;
        const onRoad = area.layout.props.filter((p) => Math.abs(p.x) < 7 && p.z >= b.minZ && p.z <= b.maxZ);
        expect(onRoad, `level ${levelIndex} prop on road`).toEqual([]);
      }
    }
  });
});
