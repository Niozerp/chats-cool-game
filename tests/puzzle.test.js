import { describe, it, expect } from 'vitest';
import {
  validateAreaConfig,
  createPuzzleState,
  registerHit,
  objectiveText,
  applyGate,
  validateSideAreaConfig,
} from '../src/puzzle.js';

const goodConfig = {
  playerSpawn: { x: 0, z: 0 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 14, hitsNeeded: 3 },
  gate: { x1: -8, z1: 17, x2: 8, z2: 17 },
  bounds: { minX: -10, maxX: 10, minZ: -20, maxZ: 20 },
  road: [{ name: 'roadStraight', x: 0, y: 0.05, z: 0, rotY: 0 }],
  props: [{ name: 'tree-large', x: -8, z: -14 }],
  targets: [{ name: 'fence', x: 8, z: 17 }],
};

describe('validateAreaConfig', () => {
  it('accepts a complete config', () => {
    expect(validateAreaConfig(goodConfig)).toEqual([]);
  });

  it('rejects a non-object with a named error', () => {
    expect(validateAreaConfig(null)).toEqual(['area config: config is not an object']);
  });

  it('names each missing spawn', () => {
    const errors = validateAreaConfig({ ...goodConfig, playerSpawn: undefined, carSpawn: undefined });
    expect(errors).toContain('playerSpawn: missing');
    expect(errors).toContain('carSpawn: missing');
  });

  it('rejects a spawn with non-numeric coordinates', () => {
    const errors = validateAreaConfig({ ...goodConfig, playerSpawn: { x: 'a', z: 0 } });
    expect(errors).toContain('playerSpawn: x and z must be numbers');
  });

  it('names a missing puzzleTarget', () => {
    const errors = validateAreaConfig({ ...goodConfig, puzzleTarget: undefined });
    expect(errors).toContain('puzzleTarget: missing');
  });

  it('rejects a hitsNeeded that is not a positive integer', () => {
    for (const hitsNeeded of [0, -1, 1.5, 'three']) {
      const errors = validateAreaConfig({ ...goodConfig, puzzleTarget: { ...goodConfig.puzzleTarget, hitsNeeded } });
      expect(errors).toContain('puzzleTarget: hitsNeeded must be a positive integer');
    }
  });

  it('names a missing gate', () => {
    const errors = validateAreaConfig({ ...goodConfig, gate: undefined });
    expect(errors).toContain('gate: missing');
  });

  it('rejects a degenerate gate with identical endpoints', () => {
    const errors = validateAreaConfig({ ...goodConfig, gate: { x1: 1, z1: 1, x2: 1, z2: 1 } });
    expect(errors).toContain('gate: segment endpoints must differ');
  });

  it('rejects a gate with non-numeric coordinates', () => {
    const errors = validateAreaConfig({ ...goodConfig, gate: { x1: 0, z1: 0, x2: 8, z2: 'e' } });
    expect(errors).toContain('gate: x1, z1, x2 and z2 must be numbers');
  });
});

describe('validateAreaConfig layout fields', () => {
  it('requires bounds', () => {
    const { bounds, ...noBounds } = goodConfig;
    expect(validateAreaConfig(noBounds)).toEqual(['bounds: missing']);
  });

  it('rejects bounds that are not four numbers or that are inverted', () => {
    const partial = { ...goodConfig, bounds: { minX: -10, maxX: 10, minZ: -20 } };
    expect(validateAreaConfig(partial)).toEqual(['bounds: minX, maxX, minZ and maxZ must be numbers']);
    const inverted = { ...goodConfig, bounds: { minX: 10, maxX: -10, minZ: -20, maxZ: 20 } };
    expect(validateAreaConfig(inverted)).toEqual(['bounds: minX must be below maxX and minZ below maxZ']);
  });

  it('accepts an Area without optional props, targets or road', () => {
    const { road, props, targets, ...bare } = goodConfig;
    expect(validateAreaConfig(bare)).toEqual([]);
  });

  it('rejects a placement list that is not an array', () => {
    expect(validateAreaConfig({ ...goodConfig, props: 'tree' })).toEqual(['props: must be an array']);
    expect(validateAreaConfig({ ...goodConfig, targets: null })).toEqual(['targets: must be an array']);
    expect(validateAreaConfig({ ...goodConfig, road: 3 })).toEqual(['road: must be an array']);
  });

  it('names a bad placement by list and index', () => {
    const errors = validateAreaConfig({ ...goodConfig, targets: [{ name: 'fence', x: 8 }, { name: 7, x: 1, z: 1 }] });
    expect(errors).toEqual(['targets[0]: x and z must be numbers', 'targets[1]: name must be a non-empty string']);
  });

  it('rejects a placement outside the Area bounds', () => {
    const errors = validateAreaConfig({ ...goodConfig, targets: [{ name: 'fence', x: 8, z: 25 }] });
    expect(errors).toEqual(['targets[0]: must lie inside bounds']);
  });
});

describe('validateAreaConfig requirement fields', () => {
  // The Difficulty Score (docs/procedural-rules.md) is driven by the Area's
  // movement requirement type and its target count, so both ride on the Area
  // as data. They are optional: an Area that declares neither is the
  // standing-shot puzzle the game has always had (one target).
  it('accepts each requirement type and a positive integer target count', () => {
    for (const requirementType of ['standing-shot', 'timing', 'drift-precision']) {
      expect(validateAreaConfig({ ...goodConfig, requirementType, targetCount: 3 })).toEqual([]);
    }
    expect(validateAreaConfig({ ...goodConfig, requirementType: undefined, targetCount: undefined })).toEqual([]);
  });

  it('rejects a requirement type outside the vocabulary with a named error', () => {
    expect(validateAreaConfig({ ...goodConfig, requirementType: 'breakables' })).toEqual([
      'requirementType: must be one of standing-shot, timing, drift-precision',
    ]);
    expect(validateAreaConfig({ ...goodConfig, requirementType: 3 })).toEqual([
      'requirementType: must be one of standing-shot, timing, drift-precision',
    ]);
  });

  it('rejects a target count that is not a positive integer', () => {
    for (const targetCount of [0, -1, 1.5, 'two']) {
      expect(validateAreaConfig({ ...goodConfig, targetCount })).toEqual(['targetCount: must be a positive integer']);
    }
  });
});

describe('validateSideAreaConfig', () => {
  const side = {
    bounds: { minX: 10, maxX: 30, minZ: -4, maxZ: 8 },
    road: [{ name: 'roadStraight', x: 20, y: 0.05, z: 2, rotY: Math.PI / 2 }],
    props: [{ name: 'tree-small', x: 12, z: -2 }],
    targets: [{ name: 'fence', x: 26, z: 2 }],
  };

  it('accepts a bonus-only Side Area: bounds plus optional dressing and targets', () => {
    expect(validateSideAreaConfig(side)).toEqual([]);
    expect(validateSideAreaConfig({ bounds: side.bounds })).toEqual([]);
  });

  it('requires bounds', () => {
    expect(validateSideAreaConfig({ targets: [] })).toEqual(['bounds: missing']);
  });

  it('never accepts a Gate: a Side Area is optional, so it cannot gate progress', () => {
    expect(validateSideAreaConfig({ ...side, gate: { x1: 10, z1: -4, x2: 10, z2: 8 } })).toEqual([
      'gate: a side area must not contain a gate',
    ]);
  });

  it('checks its placement lists like a Spine Area', () => {
    expect(validateSideAreaConfig({ ...side, props: [{ name: 'tree', x: 'a', z: 1 }] })).toEqual([
      'props[0]: x and z must be numbers',
    ]);
  });
});

describe('puzzle state', () => {
  const target = goodConfig.puzzleTarget;

  it('starts unsolved with zero hits', () => {
    const state = createPuzzleState();
    expect(state.hits).toBe(0);
    expect(state.solved).toBe(false);
  });

  it('accumulates hits without solving early', () => {
    const state = createPuzzleState();
    expect(registerHit(state, target)).toBe(false);
    expect(registerHit(state, target)).toBe(false);
    expect(state.hits).toBe(2);
    expect(state.solved).toBe(false);
  });

  it('solves exactly when hits reach hitsNeeded', () => {
    const state = createPuzzleState();
    registerHit(state, target);
    registerHit(state, target);
    expect(registerHit(state, target)).toBe(true);
    expect(state.solved).toBe(true);
  });

  it('ignores hits after solving', () => {
    const state = createPuzzleState();
    for (let i = 0; i < 5; i++) registerHit(state, target);
    expect(state.hits).toBe(target.hitsNeeded);
  });

  it('handles a one-hit target', () => {
    const state = createPuzzleState();
    expect(registerHit(state, { x: 0, z: 0, hitsNeeded: 1 })).toBe(true);
  });
});

describe('objectiveText', () => {
  const target = goodConfig.puzzleTarget;

  it('points at the car before it is found', () => {
    expect(objectiveText(createPuzzleState(), target, false)).toBe('Find a car');
  });

  it('points at the red target once the car is found', () => {
    expect(objectiveText(createPuzzleState(), target, true)).toBe('Hit the red target');
  });

  it('shows progress once hits have landed', () => {
    const state = createPuzzleState();
    registerHit(state, target);
    expect(objectiveText(state, target, true)).toBe('Hit the red target 1/3');
  });

  it('points at the gate once solved', () => {
    const state = createPuzzleState();
    for (let i = 0; i < target.hitsNeeded; i++) registerHit(state, target);
    expect(objectiveText(state, target)).toBe('Reach the gate');
  });
});

describe('applyGate', () => {
  const gate = goodConfig.gate; // a wall across the road at z = 17

  it('lets the mover through once solved', () => {
    const r = applyGate(gate, true, 0, 16, 0, 18);
    expect(r.blocked).toBe(false);
    expect(r.z).toBe(18);
  });

  it('lets movement that does not cross the gate pass', () => {
    const r = applyGate(gate, false, 0, 15, 0, 16);
    expect(r.blocked).toBe(false);
    expect(r.z).toBe(16);
  });

  it('stops a crossing just short of the gate while closed', () => {
    const r = applyGate(gate, false, 0, 16, 0, 18);
    expect(r.blocked).toBe(true);
    expect(r.z).toBeLessThan(17);
    expect(r.z).toBeGreaterThan(16.8);
  });

  it('stops a crossing that clips the gate off its midpoint', () => {
    const r = applyGate(gate, false, -6, 16, -6, 18);
    expect(r.blocked).toBe(true);
    expect(r.z).toBeLessThan(17);
  });

  it('does not block when the path passes beside the gate', () => {
    const r = applyGate(gate, false, -9, 16, -9, 18);
    expect(r.blocked).toBe(false);
    expect(r.z).toBe(18);
  });

  it('supports an end-to-end gate along x', () => {
    const alongZ = { x1: 5, z1: -4, x2: 5, z2: 4 };
    const r = applyGate(alongZ, false, 4, 0, 6, 0);
    expect(r.blocked).toBe(true);
    expect(r.x).toBeLessThan(5);
  });
});
