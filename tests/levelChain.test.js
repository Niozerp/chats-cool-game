import { describe, it, expect } from 'vitest';
import {
  createChainState,
  reachableAreas,
  resolveChainMove,
  registerChainHit,
  chainFinished,
  chainObjectiveText,
  blockShots,
} from '../src/levelChain.js';

// Two Spine Areas joined along z at z = 20, plus a Side Area off the first.
const first = {
  bounds: { minX: -10, maxX: 10, minZ: -20, maxZ: 20 },
  playerSpawn: { x: 0, z: -14 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 10, hitsNeeded: 2 },
  gate: { x1: -10, z1: 20, x2: 10, z2: 20 },
};
const second = {
  bounds: { minX: -10, maxX: 10, minZ: 20, maxZ: 56 },
  playerSpawn: { x: 0, z: 24 },
  carSpawn: { x: -4, z: 30 },
  puzzleTarget: { x: 0, z: 46, hitsNeeded: 3 },
  gate: { x1: -10, z1: 56, x2: 10, z2: 56 },
};
const side = { bounds: { minX: 10, maxX: 30, minZ: -4, maxZ: 8 } };
const twoBlocks = { spine: [first, second], sideArea: side };
const oneBlock = { spine: [first] };

function solveGate(chain, config, areaIndex) {
  const target = config.spine[areaIndex].puzzleTarget;
  let last;
  for (let i = 0; i < target.hitsNeeded; i++) last = registerChainHit(chain, config, target);
  return last;
}

describe('createChainState', () => {
  it('starts in Area 1 with every Spine Gate closed', () => {
    expect(createChainState(twoBlocks)).toEqual({
      areaIndex: 0,
      puzzles: [
        { hits: 0, solved: false },
        { hits: 0, solved: false },
      ],
    });
  });
});

describe('reachableAreas', () => {
  it('offers only Area 1 and the Side Area while Area 1\'s Gate is closed', () => {
    const { spine, side: sideArea } = reachableAreas(createChainState(twoBlocks), twoBlocks);
    expect(spine).toEqual([first]);
    expect(sideArea).toBe(side);
  });

  it('opens Area 2 once Area 1\'s Gate is solved', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    expect(reachableAreas(chain, twoBlocks).spine).toEqual([first, second]);
  });

  it('walks the Spine in order: a solved Gate never opens the Area before it', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 1); // shot through the closed Gate, say
    expect(reachableAreas(chain, twoBlocks).spine).toEqual([first]);
    solveGate(chain, twoBlocks, 0);
    expect(reachableAreas(chain, twoBlocks).spine).toEqual([first, second]);
  });

  it('has no Side Area to offer when the Level has none', () => {
    expect(reachableAreas(createChainState(oneBlock), oneBlock).side).toBeNull();
  });
});

describe('resolveChainMove', () => {
  it('stops the body just short of a closed Gate and keeps it in its Area', () => {
    const chain = createChainState(twoBlocks);
    const r = resolveChainMove(chain, twoBlocks, 0, 19, 0, 21);
    expect(r.blocked).toBe(true);
    expect(r.z).toBeLessThan(20);
    expect(r.z).toBeGreaterThan(19.8);
    expect(chain.areaIndex).toBe(0);
  });

  it('hands the body through a solved Gate and advances to the next Area', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    const r = resolveChainMove(chain, twoBlocks, 0, 19, 0, 21);
    expect(r).toEqual({ x: 0, z: 21, blocked: false });
    expect(chain.areaIndex).toBe(1);
  });

  it('lets the player walk back through the open Gate into the earlier Area', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    resolveChainMove(chain, twoBlocks, 0, 19, 0, 21);
    const back = resolveChainMove(chain, twoBlocks, 0, 21, 0, 19);
    expect(back).toEqual({ x: 0, z: 19, blocked: false });
    expect(chain.areaIndex).toBe(0);
  });

  it('keeps the last reachable Area\'s far wall closed', () => {
    const chain = createChainState(twoBlocks);
    const far = resolveChainMove(chain, twoBlocks, 0, 19, 0, 24);
    expect(far.blocked).toBe(true);
    expect(far.z).toBeLessThan(20);
    expect(far.z).toBeGreaterThan(19.8);
    expect(resolveChainMove(chain, twoBlocks, 9, 12, 14, 12)).toMatchObject({ blocked: true, x: 10 });
    expect(resolveChainMove(chain, twoBlocks, 0, -19, 0, -25)).toMatchObject({ blocked: true, z: -20 });
  });

  it('lets the player step into the Side Area and back without leaving the Spine position', () => {
    const chain = createChainState(twoBlocks);
    const inSide = resolveChainMove(chain, twoBlocks, 9, 2, 14, 2);
    expect(inSide).toEqual({ x: 14, z: 2, blocked: false });
    expect(chain.areaIndex).toBe(0);
    const back = resolveChainMove(chain, twoBlocks, 14, 2, 8, 2);
    expect(back.blocked).toBe(false);
    expect(chain.areaIndex).toBe(0);
  });

  it('clamps into the nearest open Area when the Side Area\'s far wall is hit', () => {
    const chain = createChainState(twoBlocks);
    const r = resolveChainMove(chain, twoBlocks, 29, 2, 33, 2);
    expect(r).toEqual({ x: 30, z: 2, blocked: true });
  });

  it('a single-Area Level plays exactly like the old street: bounds clamp, gate blocks', () => {
    const chain = createChainState(oneBlock);
    const far = resolveChainMove(chain, oneBlock, 0, 19, 0, 21);
    expect(far.blocked).toBe(true);
    expect(far.z).toBeLessThan(20);
    expect(resolveChainMove(chain, oneBlock, 0, -19, 0, -25)).toMatchObject({ blocked: true, z: -20 });
  });
});

describe('registerChainHit', () => {
  it('records a hit on the Area that owns the target and reports the solve', () => {
    const chain = createChainState(twoBlocks);
    expect(registerChainHit(chain, twoBlocks, first.puzzleTarget)).toEqual({ areaIndex: 0, solved: false, finished: false });
    expect(chain.puzzles[0].hits).toBe(1);
    expect(registerChainHit(chain, twoBlocks, first.puzzleTarget)).toEqual({ areaIndex: 0, solved: true, finished: false });
  });

  it('finishes the Level only when the final Spine Gate is solved', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    expect(chainFinished(chain)).toBe(false);
    const last = solveGate(chain, twoBlocks, 1);
    expect(last).toEqual({ areaIndex: 1, solved: true, finished: true });
    expect(chainFinished(chain)).toBe(true);
  });

  it('finishes a single-Area Level on its only Gate, as Level 1 always has', () => {
    const chain = createChainState(oneBlock);
    expect(solveGate(chain, oneBlock, 0).finished).toBe(true);
  });

  it('ignores a target that is not a Spine puzzle target', () => {
    const chain = createChainState(twoBlocks);
    expect(registerChainHit(chain, twoBlocks, { x: 8, z: 17 })).toBeNull();
    expect(chain.puzzles[0].hits).toBe(0);
  });
});

describe('chainObjectiveText', () => {
  it('keeps a single-Area Level\'s objective text exactly as before', () => {
    const chain = createChainState(oneBlock);
    expect(chainObjectiveText(chain, oneBlock, true)).toBe('Hit the red target');
    expect(chainObjectiveText(chain, oneBlock, false)).toBe('Find a car');
    solveGate(chain, oneBlock, 0);
    expect(chainObjectiveText(chain, oneBlock)).toBe('Reach the gate');
  });

  it('names the current Area in a chain, so advancing is visible on the HUD', () => {
    const chain = createChainState(twoBlocks);
    expect(chainObjectiveText(chain, twoBlocks, true)).toBe('Area 1/2: Hit the red target');
    registerChainHit(chain, twoBlocks, first.puzzleTarget);
    expect(chainObjectiveText(chain, twoBlocks, true)).toBe('Area 1/2: Hit the red target 1/2');
    solveGate(chain, twoBlocks, 0);
    resolveChainMove(chain, twoBlocks, 0, 15, 0, 21);
    expect(chainObjectiveText(chain, twoBlocks, true)).toBe('Area 2/2: Hit the red target');
  });

  it('points back at the earlier Area after backtracking through the open Gate', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    resolveChainMove(chain, twoBlocks, 0, 15, 0, 21);
    resolveChainMove(chain, twoBlocks, 0, 21, 0, 15);
    expect(chainObjectiveText(chain, twoBlocks, true)).toBe('Area 1/2: Reach the gate');
  });
});

describe('blockShots', () => {
  const shot = (x, z) => ({ x, z, dx: 0, dz: 1, ttl: 2 });

  it('kills a shot that crosses a closed Gate', () => {
    const chain = createChainState(twoBlocks);
    const survivors = blockShots(chain, twoBlocks, [shot(0, 21)], [{ x: 0, z: 19 }]);
    expect(survivors).toEqual([]);
  });

  it('lets a shot through an open Gate', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    expect(blockShots(chain, twoBlocks, [shot(0, 21)], [{ x: 0, z: 19 }])).toHaveLength(1);
  });

  it('kills a shot that leaves the reachable Areas', () => {
    const chain = createChainState(twoBlocks);
    expect(blockShots(chain, twoBlocks, [shot(0, 30)], [{ x: 0, z: 19.9 }])).toEqual([]);
    expect(blockShots(chain, twoBlocks, [shot(13, 12)], [{ x: 9, z: 12 }])).toEqual([]);
    // The Side Area is open: the same x works inside its z range.
    expect(blockShots(chain, twoBlocks, [shot(13, 2)], [{ x: 9, z: 2 }])).toHaveLength(1);
  });

  it('never blocks shots once every Gate is open', () => {
    const chain = createChainState(twoBlocks);
    solveGate(chain, twoBlocks, 0);
    solveGate(chain, twoBlocks, 1);
    expect(blockShots(chain, twoBlocks, [shot(0, 30)], [{ x: 0, z: 19 }])).toHaveLength(1);
  });
});
