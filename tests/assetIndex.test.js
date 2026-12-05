import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createAssetIndex } from '../src/assetIndex.js';

describe('createAssetIndex', () => {
  const manifest = {
    'city-kit-suburban': [
      { name: 'building-type-a', path: 'assets/city-kit-suburban/building-type-a.glb', scale: 3.5 },
      { name: 'tree-large', path: 'assets/city-kit-suburban/tree-large.glb', scale: 3.5 },
    ],
    'blocky-characters': [
      { name: 'character-a', path: 'assets/blocky-characters/character-a.glb', scale: 0.2 },
    ],
  };

  it('resolves a logical name to its loadable path and scale', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('building-type-a')).toEqual({
      path: 'assets/city-kit-suburban/building-type-a.glb',
      scale: 3.5,
    });
  });

  it('resolves across kits by name', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('character-a').path).toBe('assets/blocky-characters/character-a.glb');
    expect(index.resolve('character-a').scale).toBe(0.2);
  });

  it('defaults scale to 1 for entries without one', () => {
    const index = createAssetIndex({
      k: [{ name: 'plain', path: 'assets/k/plain.glb' }],
    });
    expect(index.resolve('plain')).toEqual({ path: 'assets/k/plain.glb', scale: 1 });
  });

  it('throws on an unknown logical name', () => {
    const index = createAssetIndex(manifest);
    expect(() => index.resolve('nope')).toThrow(/Unknown asset/);
  });
});

// The manifest is generated (scripts/generate-asset-index.mjs, wired as
// prebuild). Contract: every entry carries a numeric per-kit scale so the
// resolver never hands out an unscaled asset.
describe('generated asset-index.json', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/assets/asset-index.json', import.meta.url), 'utf8')
  );

  it('carries a positive numeric scale on every entry of every kit', () => {
    const kits = Object.keys(manifest);
    expect(kits.length).toBeGreaterThan(0);
    for (const kit of kits) {
      expect(manifest[kit].length).toBeGreaterThan(0);
      for (const entry of manifest[kit]) {
        expect(entry.path, `${kit}/${entry.name} path`).toMatch(new RegExp(`^assets/${kit}/`));
        expect(typeof entry.scale, `${kit}/${entry.name} scale`).toBe('number');
        expect(entry.scale, `${kit}/${entry.name} scale`).toBeGreaterThan(0);
      }
    }
  });
});
