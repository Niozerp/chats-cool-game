import { describe, it, expect } from 'vitest';
import { LEVELS, validateLevel, validateLevelConfig, createProgress, recordLevelFinished, serializeProgress, deserializeProgress } from '../src/levels.js';
import { BOUNDS, props, targets, ROAD_TILE, areaConfig } from '../src/streetLayout.js';
import { validateLevelGuarantees } from '../src/guarantees.js';
import { spineTotalScore } from '../src/proceduralRules.js';

describe('validateLevel', () => {
  it('accepts a valid level', () => {
    expect(validateLevel(LEVELS[0])).toEqual([]);
  });

  it('rejects a level missing its id', () => {
    const { id, ...rest } = LEVELS[0];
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
    const p = createProgress(LEVELS);
    expect(p.unlocked).toEqual(['level-1']);
    expect(p.completed).toEqual([]);
  });

  it('finishing a level marks it complete and unlocks the next', () => {
    let p = createProgress(LEVELS);
    p = recordLevelFinished(p, LEVELS, 'level-1');
    expect(p.completed).toEqual(['level-1']);
    // Finishing level 1 unlocks the next Level in the list.
    expect(p.unlocked).toEqual(['level-1', 'level-2']);
  });

  it('finishing the last level does not invent unlocks', () => {
    const levels = [
      { id: 'a', title: 'A', config: { spine: [areaConfig] } },
      { id: 'b', title: 'B', config: { spine: [areaConfig] } },
    ];
    let p = createProgress(levels);
    p = recordLevelFinished(p, levels, 'a');
    expect(p.unlocked).toEqual(['a', 'b']);
    p = recordLevelFinished(p, levels, 'b');
    expect(p.completed).toEqual(['a', 'b']);
    expect(p.unlocked).toEqual(['a', 'b']);
  });

  it('ignores finishing an unknown or already completed level', () => {
    const p = createProgress(LEVELS);
    expect(recordLevelFinished(p, LEVELS, 'nope')).toEqual(p);
    const once = recordLevelFinished(p, LEVELS, 'level-1');
    expect(recordLevelFinished(once, LEVELS, 'level-1')).toEqual(once);
  });

  it('a locked level stays locked until its predecessor is finished', () => {
    const levels = [
      { id: 'a', title: 'A', config: { spine: [areaConfig] } },
      { id: 'b', title: 'B', config: { spine: [areaConfig] } },
    ];
    const p = createProgress(levels);
    // Finishing b without a finished does not unlock anything new nor mark b.
    const next = recordLevelFinished(p, levels, 'b');
    expect(next.unlocked).toEqual(['a']);
    expect(next.completed).toEqual([]);
  });

  it('record serialization round-trips', () => {
    let p = createProgress(LEVELS);
    p = recordLevelFinished(p, LEVELS, 'level-1');
    const back = deserializeProgress(serializeProgress(p));
    expect(back).toEqual(p);
  });

  it('deserializing garbage falls back to a fresh record', () => {
    expect(deserializeProgress('not json')).toEqual(createProgress(LEVELS));
    expect(deserializeProgress('{"unlocked":"x"}')).toEqual(createProgress(LEVELS));
  });
});

describe('LEVELS', () => {
  it('exposes at least one level, in order, with id, title and config', () => {
    expect(LEVELS.length).toBeGreaterThanOrEqual(1);
    expect(LEVELS[0].id).toBe('level-1');
    expect(typeof LEVELS[0].title).toBe('string');
    expect(LEVELS[0].config).toBeDefined();
  });

  it('level ids are unique', () => {
    const ids = LEVELS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('level 1 config passes level-config validation as a one-Area Spine', () => {
    expect(validateLevelConfig(LEVELS[0].config)).toEqual([]);
    expect(validateLevelConfig(LEVELS[1].config)).toEqual([]);
  });

  it('every level in the list passes content validation', () => {
    for (const lvl of LEVELS) {
      expect(validateLevel(lvl)).toEqual([]);
    }
  });

  it('every hand-authored Level passes all four guarantees, chained on foot: each after the previous Level\'s Spine total', () => {
    // docs/procedural-rules.md: Level 1 obeys the same four checks, it just
    // isn't generated. No Car archetype is owned yet at any shipped Level.
    let previousTotal = null;
    for (const lvl of LEVELS) {
      expect(validateLevelGuarantees(lvl.config, { ownedArchetypes: [], previousTotal })).toEqual([]);
      previousTotal = spineTotalScore(lvl.config);
    }
    // Level 1 is one standing shot; Two Blocks doubles it and clears the 1.5 ramp.
    expect(spineTotalScore(LEVELS[0].config)).toBe(1);
    expect(spineTotalScore(LEVELS[1].config)).toBe(2);
  });

  it('level 1 keeps its street content unchanged, played as a one-Area Spine', () => {
    expect(LEVELS[0].config).toEqual({ spine: [areaConfig] });
    const [area] = LEVELS[0].config.spine;
    expect(area.playerSpawn).toEqual({ x: 0, z: 0 });
    expect(area.carSpawn).toEqual({ x: 4, z: -8 });
    expect(area.puzzleTarget).toEqual({ x: 0, z: 14, hitsNeeded: 3 });
    expect(area.gate).toEqual({ x1: -8, z1: 17, x2: 8, z2: 17 });
    // What the shell used to hard-code now rides on the Area as data.
    expect(area.bounds).toEqual(BOUNDS);
    expect(area.props).toEqual(props);
    expect(area.targets).toEqual(targets);
    expect(area.road.every((t) => t.name === ROAD_TILE)).toBe(true);
  });

  it('level 2 is the hand-authored chain proof: two joined Spine Areas and one Side Area', () => {
    const { spine, sideArea } = LEVELS[1].config;
    expect(spine).toHaveLength(2);
    expect(spine[1].bounds.minZ).toBe(spine[0].bounds.maxZ);
    // Each Area is a full chunk: its own bounds, road, props and spawns.
    for (const area of spine) {
      expect(area.road.length).toBeGreaterThan(0);
      expect(area.props.length).toBeGreaterThan(0);
      expect(area.bounds.maxZ - area.bounds.minZ).toBeGreaterThan(20);
    }
    expect(sideArea.bounds).toBeDefined();
    expect(sideArea.gate).toBeUndefined();
    expect(sideArea.targets.length).toBeGreaterThan(0);
  });

  it('every level plays through the same schema: id, title, Spine config', () => {
    for (const lvl of LEVELS) {
      expect(Array.isArray(lvl.config.spine)).toBe(true);
    }
  });
});
