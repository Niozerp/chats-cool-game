// Logic-layer tests for Level chains (ticket #20). A Level may be a Spine of
// Areas joined by Gates plus at most one optional Side Area. Tests cover the
// chain schema validation (named errors, validateAreaConfig style) and the
// Gate handoff state machine (solve advances, solved Gates stay open,
// backtracking is free, completion when every Spine Gate is solved).
import { describe, it, expect } from 'vitest';
import {
  validateChain,
  createChainState,
  solveGate,
  isGateOpen,
  nextGateIndex,
} from '../src/levelChains.js';
import { LEVELS, validateLevel, levelAreas } from '../src/levels.js';
import { validateLayout } from '../src/levelLayouts.js';
import { streetLayout, parkLayout, chainStreetLayout, chainParkLayout, chainSideLayout } from '../src/levelLayouts.js';

const area = (overrides = {}) => ({
  playerSpawn: { x: 0, z: 0 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 14, hitsNeeded: 3 },
  gate: { x1: -8, z1: 17, x2: 8, z2: 17 },
  ...overrides,
});

const chainArea = (configOverrides = {}, layoutOverrides = {}) => ({
  config: area(configOverrides),
  layout: {
    bounds: { minX: -14, maxX: 14, minZ: -16, maxZ: 24 },
    roadTile: 'roadStraight',
    props: [],
    targets: [],
    areaConfig: area(configOverrides),
    ...layoutOverrides,
  },
});

const goodChain = {
  spine: [chainArea(), chainArea()],
  sideArea: null,
};

describe('validateChain', () => {
  it('accepts a chain of valid areas with no side area', () => {
    expect(validateChain(goodChain)).toEqual([]);
  });

  it('accepts a chain with a valid side area', () => {
    expect(validateChain({ ...goodChain, sideArea: chainArea() })).toEqual([]);
  });

  it('rejects a non-object with a named error', () => {
    expect(validateChain(null)).toEqual(['chain: not an object']);
  });

  it('names a missing spine', () => {
    expect(validateChain({ sideArea: null })).toContain('spine: missing');
  });

  it('rejects an empty spine', () => {
    expect(validateChain({ spine: [], sideArea: null })).toContain('spine: must have at least one area');
  });

  it('indexes area config errors into the spine', () => {
    const chain = {
      spine: [chainArea(), chainArea({ puzzleTarget: undefined })],
      sideArea: null,
    };
    const errors = validateChain(chain);
    expect(errors).toContain('spine[1]: puzzleTarget: missing');
  });

  it('indexes layout errors into the spine', () => {
    const chain = {
      spine: [chainArea({}, { bounds: undefined })],
      sideArea: null,
    };
    const errors = validateChain(chain);
    expect(errors.some((e) => e.startsWith('spine[0]: layout: bounds:'))).toBe(true);
  });

  it('names errors in a bad side area', () => {
    const errors = validateChain({ ...goodChain, sideArea: chainArea({ gate: undefined }) });
    expect(errors).toContain('sideArea: gate: missing');
  });
});

describe('chain gate handoff', () => {
  it('starts at the first area with every gate closed', () => {
    const state = createChainState(3);
    expect(state.current).toBe(0);
    expect(state.solved).toEqual([false, false, false]);
    expect(isGateOpen(state, 0)).toBe(false);
    expect(nextGateIndex(state)).toBe(0);
  });

  it('solving a gate opens it and only it', () => {
    const state = createChainState(3);
    expect(solveGate(state, 1)).toBe(true);
    expect(isGateOpen(state, 1)).toBe(true);
    expect(isGateOpen(state, 0)).toBe(false);
    expect(nextGateIndex(state)).toBe(0);
  });

  it('solved gates stay open (no re-lock)', () => {
    const state = createChainState(2);
    solveGate(state, 0);
    solveGate(state, 0);
    expect(isGateOpen(state, 0)).toBe(true);
    expect(solveGate(state, 0)).toBe(false); // already solved: not a new event
  });

  it('ignores out-of-range gate solves', () => {
    const state = createChainState(1);
    expect(solveGate(state, 5)).toBe(false);
    expect(solveGate(state, -1)).toBe(false);
    expect(state.solved).toEqual([false]);
  });

  it('walks the spine to completion in order', () => {
    const state = createChainState(3);
    solveGate(state, 0);
    expect(nextGateIndex(state)).toBe(1);
    solveGate(state, 1);
    expect(nextGateIndex(state)).toBe(2);
    expect(solveGate(state, 2)).toBe(true);
    expect(nextGateIndex(state)).toBe(-1); // every Spine Gate solved
  });
});

describe('multi-Area Level data and validation', () => {
  it('the hand-authored chain level passes Level validation', () => {
    const chainLevel = LEVELS.find((l) => Array.isArray(l.spine));
    expect(chainLevel).toBeDefined();
    expect(validateLevel(chainLevel)).toEqual([]);
  });

  it('the chain level\u2019s areas pass layout validation', () => {
    const chainLevel = LEVELS.find((l) => Array.isArray(l.spine));
    for (const a of chainLevel.spine) {
      expect(validateLayout(a.layout)).toEqual([]);
    }
    if (chainLevel.sideArea) expect(validateLayout(chainLevel.sideArea.layout)).toEqual([]);
  });

  it('rejects a chain level whose spine area fails validation', () => {
    const bad = { id: 'x', title: 'X', spine: [{ config: {}, layout: {} }] };
    const errors = validateLevel(bad);
    expect(errors.some((e) => e.startsWith('chain:'))).toBe(true);
  });

  it('levelAreas normalizes single-Area and chain levels to the same shape', () => {
    const single = levelAreas(LEVELS[0]);
    expect(single).toHaveLength(1);
    expect(single[0].config).toBe(LEVELS[0].config);
    expect(single[0].layout).toBe(LEVELS[0].layout);

    const chainLevel = LEVELS.find((l) => Array.isArray(l.spine));
    const areas = levelAreas(chainLevel);
    expect(areas).toHaveLength(chainLevel.spine.length + (chainLevel.sideArea ? 1 : 0));
    expect(areas.map((a) => a.layout)).toContain(chainLevel.spine[0].layout);
    if (chainLevel.sideArea) {
      expect(areas[areas.length - 1].layout).toBe(chainLevel.sideArea.layout);
    }
  });
});

describe('the hand-authored chain layout data', () => {
  it('exports spine and side layouts for the chain level', () => {
    expect(chainStreetLayout).toBeDefined();
    expect(chainParkLayout).toBeDefined();
    expect(chainSideLayout).toBeDefined();
    // The side area branches perpendicular on x: it extends in x, not z.
    expect(chainSideLayout.bounds.minX).toBeGreaterThan(chainParkLayout.bounds.maxX - 1);
  });
});
