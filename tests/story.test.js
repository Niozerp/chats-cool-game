import { describe, it, expect } from 'vitest';
import { BIOMES, storyForLevel } from '../src/story.js';

describe('story & biomes', () => {
  it('cycles through all 4 biomes deterministically', () => {
    const ids = [0, 1, 2, 3].map((i) => storyForLevel(i, 'seed-a').biome.id);
    expect(ids).toEqual(BIOMES.map((b) => b.id));
    expect(storyForLevel(4, 'seed-a').biome.id).toBe(BIOMES[0].id);
  });

  it('produces identical story beats for the same seed and level', () => {
    expect(storyForLevel(2, 'alpha')).toEqual(storyForLevel(2, 'alpha'));
  });
});
