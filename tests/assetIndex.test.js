import { describe, it, expect } from 'vitest';
import { createAssetIndex } from '../src/assetIndex.js';

describe('createAssetIndex', () => {
  const manifest = {
    'city-kit-suburban': [
      { name: 'building-type-a', path: 'assets/city-kit-suburban/building-type-a.glb' },
      { name: 'tree-large', path: 'assets/city-kit-suburban/tree-large.glb' },
    ],
    'blocky-characters': [
      { name: 'character-a', path: 'assets/blocky-characters/character-a.glb' },
    ],
  };

  it('resolves a logical name to its loadable path', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('building-type-a')).toBe('assets/city-kit-suburban/building-type-a.glb');
  });

  it('resolves across kits by name', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('character-a')).toBe('assets/blocky-characters/character-a.glb');
  });

  it('throws on an unknown logical name', () => {
    const index = createAssetIndex(manifest);
    expect(() => index.resolve('nope')).toThrow(/Unknown asset/);
  });

  it('lists all entries', () => {
    const index = createAssetIndex(manifest);
    expect(index.entries()).toHaveLength(3);
  });
});
