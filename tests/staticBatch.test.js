import { describe, it, expect } from 'vitest';
import { groupForMerge } from '../src/render/staticBatch.js';

describe('groupForMerge', () => {
  it('groups placements by asset name, one batch per name', () => {
    const groups = groupForMerge([
      { name: 'tree-large', x: -8, z: -14 },
      { name: 'fence', x: -16, z: -18 },
      { name: 'tree-large', x: -8, z: -2 },
    ]);
    expect(groups.map((g) => g.name).sort()).toEqual(['fence', 'tree-large']);
    const trees = groups.find((g) => g.name === 'tree-large');
    expect(trees.placements).toHaveLength(2);
  });

  it('fills placement defaults for missing y, rotY and scale', () => {
    const [g] = groupForMerge([{ name: 'fence', x: 3, z: 4 }]);
    expect(g.placements[0]).toEqual({ x: 3, y: 0, z: 4, rotY: 0, scale: 1 });
  });

  it('keeps explicit transforms intact', () => {
    const [g] = groupForMerge([
      { name: 'roadStraight', x: 0, y: 0.05, z: 6, rotY: 0, scale: 12 },
    ]);
    expect(g.placements[0]).toEqual({ x: 0, y: 0.05, z: 6, rotY: 0, scale: 12 });
  });

  it('returns an empty array for no entries', () => {
    expect(groupForMerge([])).toEqual([]);
  });
});
