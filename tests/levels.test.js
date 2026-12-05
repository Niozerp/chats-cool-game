import { describe, it, expect } from 'vitest';
import {
  HAND_LEVELS,
  createWorldState,
  advanceWorld,
  generatedLevel,
  nextWorldLevelIndex,
  knownLevels,
  validateLevel,
  createProgress,
  recordLevelFinished,
  serializeProgress,
  deserializeProgress,
  respawnAfterFailure,
  respawnSpawn,
  applyGateReward,
} from '../src/levels.js';
import { validateAreaConfig } from '../src/puzzle.js';
import { areaConfig } from '../src/streetLayout.js';

describe('validateLevel', () => {
  it('accepts a valid level', () => {
    expect(validateLevel(HAND_LEVELS[0])).toEqual([]);
  });

  it('rejects a level missing its id', () => {
    const { id, ...rest } = HAND_LEVELS[0];
    expect(validateLevel(rest)).toContain('id: missing');
  });

  it('rejects a level whose config fails area validation', () => {
    const bad = { id: 'x', title: 'X', config: {} };
    const errors = validateLevel(bad);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.startsWith('config:'))).toBe(true);
  });
});

describe('progress', () => {
  it('starts with level 1 unlocked, nothing completed', () => {
    const p = createProgress(HAND_LEVELS);
    expect(p.unlocked).toEqual(['level-1']);
    expect(p.completed).toEqual([]);
  });

  it('finishing a level marks it complete and unlocks the next', () => {
    let p = createProgress(HAND_LEVELS);
    // The generated chain grows on demand: build level 2 to list it.
    const w1 = advanceWorld(createWorldState(), 1, generatedLevel(createWorldState(), 1));
    const levels = knownLevels(w1);
    p = recordLevelFinished(p, levels, 'level-1');
    expect(p.completed).toEqual(['level-1']);
    // Finishing level 1 unlocks level 2 (ticket #16).
    expect(p.unlocked).toEqual(['level-1', 'level-2']);
  });

  it('ignores finishing an unknown or already completed level', () => {
    const p = createProgress(HAND_LEVELS);
    expect(recordLevelFinished(p, HAND_LEVELS, 'nope')).toEqual(p);
    const once = recordLevelFinished(p, HAND_LEVELS, 'level-1');
    expect(recordLevelFinished(once, HAND_LEVELS, 'level-1')).toEqual(once);
  });

  it('record serialization round-trips', () => {
    let p = createProgress(HAND_LEVELS);
    p = recordLevelFinished(p, HAND_LEVELS, 'level-1');
    const back = deserializeProgress(serializeProgress(p));
    expect(back).toEqual(p);
  });

  it('deserializing garbage falls back to a fresh record', () => {
    expect(deserializeProgress('not json')).toEqual(createProgress(HAND_LEVELS));
    expect(deserializeProgress('{"unlocked":"x"}')).toEqual(createProgress(HAND_LEVELS));
  });
});

// ---- soft failure (spec #19) ----

describe('soft failure', () => {
  it('respawnAfterFailure keeps the world position and the solved Gates', () => {
    const world = createWorldState();
    const chainState = { current: 1, solved: [true, false] };
    const failed = respawnAfterFailure(world, chainState);
    expect(failed.world).toEqual(world);
    expect(failed.chainState).toEqual({ current: 1, solved: [true, false] });
    // Fresh copies: mutating the result cannot touch the persisted state.
    failed.chainState.solved[0] = false;
    expect(chainState.solved[0]).toBe(true);
  });

  it('respawnSpawn returns the current Area spawn of a chain Level', () => {
    const level = generatedLevel(createWorldState(), 2); // multi-Area Spine
    expect(level.spine.length).toBeGreaterThan(1);
    const first = level.spine[0].config.playerSpawn;
    const second = level.spine[1].config.playerSpawn;
    expect(respawnSpawn(level, 0)).toEqual(first);
    expect(respawnSpawn(level, 1)).toEqual(second);
    // Out-of-range indexes clamp to the nearest Area.
    expect(respawnSpawn(level, 99)).toEqual(level.spine[level.spine.length - 1].config.playerSpawn);
    expect(respawnSpawn(level, -3)).toEqual(first);
  });

  it('respawnSpawn works for a single-Area hand-authored Level', () => {
    expect(respawnSpawn(HAND_LEVELS[0], 0)).toEqual(HAND_LEVELS[0].config.playerSpawn);
  });
});

// ---- gate-reward earn step (ticket #23, review fix: logic in levels.js) ----

describe('applyGateReward', () => {
  it('earns the offered archetype when it is not the current Car', () => {
    expect(applyGateReward('fast', 0)).toBe(1);
    expect(applyGateReward('heavy', 1)).toBe(2);
    expect(applyGateReward('drifty', 2)).toBe(3);
  });

  it('is a no-op when the reward repeats the archetype already driven', () => {
    expect(applyGateReward('fast', 1)).toBe(1); // replayed level-2 reward
    expect(applyGateReward('fast', 0)).toBe(1);
    expect(applyGateReward('heavy', 2)).toBe(2);
  });

  it('never earns past the closed three-archetype set', () => {
    expect(applyGateReward('drifty', 3)).toBe(3);
    expect(applyGateReward('fast', 5)).toBe(5);
    expect(applyGateReward(null, 0)).toBe(0);
  });
});

describe('LEVELS', () => {
  it('the hand-authored list exposes the tutorial with id, title and config', () => {
    expect(HAND_LEVELS.length).toBeGreaterThanOrEqual(1);
    expect(HAND_LEVELS[0].id).toBe('level-1');
    expect(typeof HAND_LEVELS[0].title).toBe('string');
    expect(HAND_LEVELS[0].config).toBeDefined();
  });

  it('hand-authored level ids are unique', () => {
    const ids = HAND_LEVELS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('level 1 config passes area-config validation', () => {
    expect(validateAreaConfig(HAND_LEVELS[0].config)).toEqual([]);
  });

  it('every hand-authored level passes content validation', () => {
    for (const lvl of HAND_LEVELS) {
      expect(validateLevel(lvl)).toEqual([]);
    }
  });

  it('level 1 wraps the current street config', () => {
    expect(HAND_LEVELS[0].config).toEqual(areaConfig);
  });

  it('generated levels are not built eagerly - the chain grows on demand (ticket #25)', () => {
    // knownLevels only ever contains the tutorial plus solved levels.
    const world = createWorldState();
    expect(knownLevels(world)).toEqual(HAND_LEVELS);
    const advanced = advanceWorld(world, 1, generatedLevel(world, nextWorldLevelIndex(world)));
    expect(knownLevels(advanced).map((l) => l.id)).toEqual(['level-1', 'level-2']);
  });
});
