import { describe, it, expect } from 'vitest';
import {
  HAND_LEVELS,
  createWorldState,
  advanceWorld,
  nextWorldLevelIndex,
  generatedLevel,
  knownLevels,
  levelById,
  continuationLevelId,
  respawnAfterFailure,
  serializeWorld,
  deserializeWorld,
  createProgress,
  recordLevelFinished,
} from '../src/levels.js';
import {
  createChainState,
  solveGate,
  isGateOpen,
  nextGateIndex,
} from '../src/levelChains.js';

describe('world state (ticket #25)', () => {
  it('a fresh world holds the default seed, no cars, no generated levels solved', () => {
    const w = createWorldState();
    expect(typeof w.seed).toBe('string');
    expect(w.seed.length).toBeGreaterThan(0);
    expect(w.ownedCars).toBe(0);
    expect(w.completedGenerated).toBe(0);
  });

  it('createWorldState accepts an explicit seed', () => {
    const w = createWorldState('my-seed');
    expect(w.seed).toBe('my-seed');
  });

  it('save/load round-trips exactly', () => {
    let w = createWorldState('round-trip-seed');
    const lvl = generatedLevel(w, nextWorldLevelIndex(w));
    w = advanceWorld(w, nextWorldLevelIndex(w), lvl);
    const back = deserializeWorld(serializeWorld(w));
    expect(back).toEqual(w);
  });

  it('deserializing garbage falls back to a fresh world', () => {
    expect(deserializeWorld('not json')).toEqual(createWorldState());
    expect(deserializeWorld('{"seed":42}')).toEqual(createWorldState());
    expect(deserializeWorld('{"seed":"s","ownedCars":-1,"completedGenerated":0}')).toEqual(
      createWorldState()
    );
  });

  it('solving a generated level advances the continuation position', () => {
    const w0 = createWorldState();
    expect(nextWorldLevelIndex(w0)).toBe(1);
    const w1 = advanceWorld(w0, 1, generatedLevel(w0, 1));
    expect(w1.completedGenerated).toBe(1);
    expect(nextWorldLevelIndex(w1)).toBe(2);
  });

  it('advancing grants the gate-reward cars of the solved level', () => {
    const w0 = createWorldState();
    const lvl = generatedLevel(w0, 1);
    const rewards = lvl.spine.filter((a) => a.gateReward).length;
    const w1 = advanceWorld(w0, 1, lvl);
    expect(w1.ownedCars).toBe(w0.ownedCars + rewards);
    expect(w1.ownedCars).toBeGreaterThanOrEqual(w0.ownedCars);
  });

  it('advancing is pure - the input world is untouched', () => {
    const w0 = createWorldState();
    advanceWorld(w0, 1, generatedLevel(w0, 1));
    expect(w0.completedGenerated).toBe(0);
    expect(w0.ownedCars).toBe(0);
  });

  it('the chain is playable forward: each next level generates from the persisted seed and grown car set', () => {
    let w = createWorldState('chain-seed');
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const idx = nextWorldLevelIndex(w);
      const lvl = generatedLevel(w, idx);
      ids.push(lvl.id);
      w = advanceWorld(w, idx, lvl);
    }
    expect(ids).toEqual(['level-2', 'level-3', 'level-4']);
    expect(w.completedGenerated).toBe(3);
  });

  it('a restored world replays generation deterministically', () => {
    let w = createWorldState('restore-seed');
    w = advanceWorld(w, 1, generatedLevel(w, 1));
    const back = deserializeWorld(serializeWorld(w));
    const idx = nextWorldLevelIndex(back);
    expect(generatedLevel(back, idx)).toEqual(generatedLevel(w, idx));
    expect(knownLevels(back)).toEqual(knownLevels(w));
  });

  it('knownLevels lists the hand tutorial plus previously generated levels', () => {
    const w0 = createWorldState();
    expect(knownLevels(w0)).toEqual(HAND_LEVELS);
    const w1 = advanceWorld(w0, 1, generatedLevel(w0, 1));
    const levels = knownLevels(w1);
    expect(levels.map((l) => l.id)).toEqual(['level-1', 'level-2']);
    expect(levels[1].spine).toBeDefined();
  });

  it('levelById resolves hand levels and generated levels (including the next one, on demand)', () => {
    const w = createWorldState();
    expect(levelById(w, 'level-1').id).toBe('level-1');
    expect(levelById(w, 'level-2').spine).toBeDefined(); // not yet completed - generated on demand
    expect(levelById(w, 'level-9')).toBeNull();
    const w1 = advanceWorld(w, 1, generatedLevel(w, 1));
    expect(levelById(w1, 'level-2')).toEqual(generatedLevel(w, 1));
  });

  it('continuation starts at the hand tutorial, then follows the chain', () => {
    const w0 = createWorldState();
    const p0 = createProgress(HAND_LEVELS);
    expect(continuationLevelId(w0, p0)).toBe('level-1');

    const p1 = recordLevelFinished(p0, HAND_LEVELS, 'level-1');
    expect(continuationLevelId(w0, p1)).toBe('level-2');

    const w1 = advanceWorld(w0, 1, generatedLevel(w0, 1));
    const levels2 = knownLevels(w1);
    const p2 = recordLevelFinished(p1, levels2, 'level-2');
    expect(continuationLevelId(w1, p2)).toBe('level-3');
  });

  it('soft failure respawns with all owned cars kept and solved gates still open', () => {
    const w0 = createWorldState();
    const w1 = advanceWorld(w0, 1, generatedLevel(w0, 1));
    const chain = createChainState(generatedLevel(w1, 2).spine.length);
    solveGate(chain, 0);

    const { world, chainState } = respawnAfterFailure(w1, chain);
    expect(world).toEqual(w1); // seed, cars, position all kept
    expect(isGateOpen(chainState, 0)).toBe(true); // never re-locks
    expect(chainState.solved).toEqual(chain.solved);
    expect(nextGateIndex(chainState)).toBe(nextGateIndex(chain));
  });

  it('every known level passes content validation', async () => {
    const { validateLevel } = await import('../src/levels.js');
    let w = createWorldState('validation-seed');
    for (let i = 0; i < 2; i++) {
      const idx = nextWorldLevelIndex(w);
      w = advanceWorld(w, idx, generatedLevel(w, idx));
    }
    for (const lvl of knownLevels(w)) {
      expect(validateLevel(lvl)).toEqual([]);
    }
  });
});
