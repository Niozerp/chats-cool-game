import { describe, it, expect } from 'vitest';
import { LEVELS, validateLevel, createProgress, recordLevelFinished, serializeProgress, deserializeProgress } from '../src/levels.js';
import { validateAreaConfig } from '../src/puzzle.js';
import { areaConfig } from '../src/streetLayout.js';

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
    // With only one level there is no next to unlock; unlocked stays.
    expect(p.unlocked).toEqual(['level-1']);
  });

  it('finishing the last level does not invent unlocks', () => {
    const levels = [
      { id: 'a', title: 'A', config: areaConfig },
      { id: 'b', title: 'B', config: areaConfig },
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
      { id: 'a', title: 'A', config: areaConfig },
      { id: 'b', title: 'B', config: areaConfig },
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

  it('level 1 config passes area-config validation', () => {
    expect(validateAreaConfig(LEVELS[0].config)).toEqual([]);
  });

  it('every level in the list passes content validation', () => {
    for (const lvl of LEVELS) {
      expect(validateLevel(lvl)).toEqual([]);
    }
  });

  it('level 1 wraps the current street config', () => {
    expect(LEVELS[0].config).toEqual(areaConfig);
  });
});
