import { describe, it, expect } from 'vitest';
import { validateLevelConfig } from '../src/levels.js';

// A complete Spine Area (the Level 1 street) - the smallest valid Area.
const block = {
  bounds: { minX: -10, maxX: 10, minZ: -20, maxZ: 20 },
  playerSpawn: { x: 0, z: 0 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 14, hitsNeeded: 3 },
  gate: { x1: -10, z1: 20, x2: 10, z2: 20 },
};
// The next chunk along z, joined at the first one's maxZ.
const nextBlock = {
  bounds: { minX: -10, maxX: 10, minZ: 20, maxZ: 56 },
  playerSpawn: { x: 0, z: 24 },
  carSpawn: { x: -4, z: 30 },
  puzzleTarget: { x: 0, z: 46, hitsNeeded: 3 },
  gate: { x1: -10, z1: 56, x2: 10, z2: 56 },
};
const sideStreet = {
  bounds: { minX: 10, maxX: 30, minZ: -4, maxZ: 8 },
  targets: [{ name: 'fence', x: 26, z: 2 }],
};

describe('validateLevelConfig', () => {
  it('accepts a Spine of one Area with no Side Area', () => {
    expect(validateLevelConfig({ spine: [block] })).toEqual([]);
  });

  it('accepts a Spine of joined Areas plus one Side Area', () => {
    expect(validateLevelConfig({ spine: [block, nextBlock], sideArea: sideStreet })).toEqual([]);
  });

  it('accepts an explicit null Side Area', () => {
    expect(validateLevelConfig({ spine: [block], sideArea: null })).toEqual([]);
  });

  it('rejects a non-object with a named error', () => {
    expect(validateLevelConfig(null)).toEqual(['level config: config is not an object']);
    expect(validateLevelConfig({ spine: [block], sideArea: 'east' })).toEqual(['side area: config is not an object']);
  });

  it('rejects a missing or empty Spine', () => {
    expect(validateLevelConfig({})).toEqual(['spine: must be a non-empty array']);
    expect(validateLevelConfig({ spine: [] })).toEqual(['spine: must be a non-empty array']);
  });

  it('prefixes each Area error with its 1-based Spine position', () => {
    const broken = { ...nextBlock, gate: undefined };
    const errors = validateLevelConfig({ spine: [block, broken] });
    expect(errors).toEqual(['spine area 2: gate: missing']);
  });

  it('requires each Spine Area to start where the previous one ends along z', () => {
    const gappy = { ...nextBlock, bounds: { ...nextBlock.bounds, minZ: 24 } };
    expect(validateLevelConfig({ spine: [block, gappy] })).toEqual([
      'spine area 2: bounds minZ must equal area 1 maxZ',
    ]);
  });

  it('requires neighbouring Spine Areas to overlap along x so the player can pass', () => {
    const offset = { ...nextBlock, bounds: { minX: 12, maxX: 32, minZ: 20, maxZ: 56 } };
    expect(validateLevelConfig({ spine: [block, offset] })).toEqual([
      'spine area 2: bounds must overlap area 1 along x',
    ]);
  });

  it('names Side Area errors with a "side area" prefix', () => {
    expect(validateLevelConfig({ spine: [block], sideArea: { targets: [] } })).toEqual([
      'side area: bounds: missing',
    ]);
  });

  it('requires the Side Area to connect to the Spine', () => {
    const detached = { ...sideStreet, bounds: { minX: 40, maxX: 60, minZ: -4, maxZ: 8 }, targets: [{ name: 'fence', x: 56, z: 2 }] };
    expect(validateLevelConfig({ spine: [block], sideArea: detached })).toEqual([
      'side area: bounds must connect to a spine area',
    ]);
  });
});
