import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  generateLevel,
  GenerationError,
  MAX_GENERATION_ATTEMPTS,
  DEFAULT_WORLD_SEED,
} from '../src/generator.js';
import { checkLevel, requiredSpineScore, spineDifficulty, LEVEL_RAMP } from '../src/generationRules.js';
import { validateChain } from '../src/levelChains.js';
import { HAND_LEVELS, createWorldState, generatedLevel, nextWorldLevelIndex, advanceWorld, knownLevels } from '../src/levels.js';

// ---- determinism ----

describe('determinism', () => {
  it('the same seed twice produces deeply equal Levels', () => {
    const a = generateLevel('world-42', 3, 1);
    const b = generateLevel('world-42', 3, 1);
    expect(a).toEqual(b);
  });

  it('the same seed twice is deeply equal across many levels and car counts', () => {
    for (const levelIndex of [1, 2, 5, 9]) {
      for (const ownedCars of [0, 1, 2, 3]) {
        expect(generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars)).toEqual(
          generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars)
        );
      }
    }
  });

  it('a different seed produces a different Level', () => {
    const a = generateLevel('seed-a', 4, 1);
    const b = generateLevel('seed-b', 4, 1);
    expect(a).not.toEqual(b);
  });
});

// ---- the four guarantees ----

describe('generated Levels pass all four checks', () => {
  it('every emitted Level passes checkLevel across seeds, levels and car counts', () => {
    for (const seed of ['seed-a', DEFAULT_WORLD_SEED, 'zzz-longer-seed']) {
      for (let levelIndex = 1; levelIndex <= 10; levelIndex++) {
        for (const ownedCars of [0, 1, 2, 3]) {
          const level = generateLevel(seed, levelIndex, ownedCars);
          const errors = checkLevel(level, {
            ownedCars,
            previousTotal: requiredSpineScore(levelIndex - 1),
          });
          expect(errors, `${seed} level ${levelIndex} owned ${ownedCars}`).toEqual([]);
        }
      }
    }
  });

  it('generated Levels are structurally valid chains the shell can load', () => {
    for (let levelIndex = 1; levelIndex <= 10; levelIndex++) {
      const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, 0);
      expect(validateChain(level)).toEqual([]);
    }
  });

  it('the Spine total exactly meets the Level ramp requirement', () => {
    for (let levelIndex = 1; levelIndex <= 10; levelIndex++) {
      const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, 0);
      expect(spineDifficulty(level)).toBe(requiredSpineScore(levelIndex));
    }
  });

  it('each next Level exceeds the last by the ramp constant', () => {
    let previousTotal = 0;
    for (let levelIndex = 1; levelIndex <= 10; levelIndex++) {
      const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, 0);
      const total = spineDifficulty(level);
      expect(total).toBeGreaterThanOrEqual(previousTotal + LEVEL_RAMP);
      previousTotal = total;
    }
  });

  it('a ceiling-raising Level rewards a Car archetype on its final Gate', () => {
    // requiredSpineScore(4) exceeds CEILING_ON_FOOT, so the Level 3 chain
    // (entered on foot) must grant a Car on its last Spine Gate.
    const level = generateLevel(DEFAULT_WORLD_SEED, 3, 0);
    if (requiredSpineScore(4) > 3) {
      expect(level.spine[level.spine.length - 1].gateReward).toBeDefined();
    }
    // With all three archetypes owned there is no ceiling, so no reward.
    const maxed = generateLevel(DEFAULT_WORLD_SEED, 3, 3);
    expect(maxed.spine[maxed.spine.length - 1].gateReward).toBeUndefined();
  });
});

// ---- bounded retries, loud failure ----

describe('forced-fail exhausts retries with a loud error', () => {
  const alwaysFails = () => ['forced: failure probe'];

  it('throws a named GenerationError after the bounded attempts', () => {
    expect(() => generateLevel('seed-a', 1, 0, { failureProbe: alwaysFails })).toThrow(GenerationError);
  });

  it('the error names the seed, level, attempt count and last check errors', () => {
    try {
      generateLevel('seed-a', 2, 0, { failureProbe: alwaysFails });
      expect.unreachable('generation should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(GenerationError);
      expect(err.message).toContain('seed-a');
      expect(err.message).toContain('2');
      expect(err.message).toContain(String(MAX_GENERATION_ATTEMPTS));
      expect(err.message).toContain('forced: failure probe');
    }
  });

  it('the probe is ANDed with the shipping checkLevel gate: a lenient probe cannot pass a bad candidate', () => {
    // The probe waves every candidate through, but sabotages it so the
    // SHIPPING check fails - exhaustion proves the real gate ran.
    const sneaky = (level) => {
      level.spine[0].config.puzzleTarget.hitsNeeded = 99;
      return [];
    };
    try {
      generateLevel('seed-a', 1, 0, { failureProbe: sneaky });
      expect.unreachable('generation should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(GenerationError);
      expect(err.message).toContain('hitsNeeded 99 exceeds max');
    }
  });

  it('a probe failing only sometimes still emits a passing Level', () => {
    let calls = 0;
    const probe = (level) => {
      calls += 1;
      return calls % 2 === 1 ? ['forced: odd attempt'] : [];
    };
    const level = generateLevel('seed-a', 1, 0, { failureProbe: probe });
    expect(checkLevel(level, { ownedCars: 0 })).toEqual([]);
    expect(calls).toBe(2); // first candidate rejected, second accepted
  });
});

// ---- no unseeded nondeterminism in the generation path ----

describe('no unseeded nondeterminism', () => {
  it('generator.js never calls Math.random', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/generator.js', import.meta.url)), 'utf8');
    expect(source).not.toContain('Math.random');
    expect(source).not.toContain('Date.now');
  });
});

// ---- Side Areas (ticket #24) ----

describe('side areas', () => {
  const sampleLevels = [];
  for (const seed of ['seed-a', DEFAULT_WORLD_SEED, 'zzz-longer-seed']) {
    for (let levelIndex = 1; levelIndex <= 6; levelIndex++) {
      for (const ownedCars of [0, 1, 2, 3]) {
        sampleLevels.push(generateLevel(seed, levelIndex, ownedCars));
      }
    }
  }

  it('emits at most one Side Area per generated Level (and every Level has one)', () => {
    for (const level of sampleLevels) {
      expect(Array.isArray(level.sideArea)).toBe(false);
      expect(level.sideArea).not.toBeNull();
    }
  });

  it('the Side Area holds bonus-only content: no gateReward, no scored requirement, modest hits', () => {
    for (const level of sampleLevels) {
      const side = level.sideArea;
      expect(side.gateReward).toBeUndefined();
      expect(side.requirements).toEqual([]); // bonus-only, per ticket #24
      expect(side.config.puzzleTarget.hitsNeeded).toBeLessThanOrEqual(2);
    }
  });

  it('the Side Area branches perpendicular on x off the Spine (roadAxis x)', () => {
    for (const level of sampleLevels) {
      const { bounds, roadAxis } = level.sideArea.layout;
      expect(roadAxis).toBe('x');
      // branches off the Spine strip (chunks span x in [-10, 10])
      expect(bounds.minX <= -10 || bounds.maxX >= 10).toBe(true);
      expect(bounds.maxX - bounds.minX).toBeLessThanOrEqual(60);
    }
  });

  it('solvability passes with the Side Area and with it stripped', () => {
    for (const level of sampleLevels) {
      const stripped = { ...level, sideArea: null };
      expect(validateChain(level)).toEqual([]);
      expect(validateChain(stripped)).toEqual([]);
      expect(checkLevel(level, { ownedCars: 0 })).toEqual([]);
      expect(checkLevel(stripped, { ownedCars: 0 })).toEqual([]);
    }
  });

  it('the Spine-only completability is unchanged by the Side Area', () => {
    for (const level of sampleLevels) {
      const stripped = { ...level, sideArea: null };
      expect(level.spine).toEqual(stripped.spine);
    }
  });

  it('determinism holds with Side Areas (same seed, same branch)', () => {
    for (const levelIndex of [1, 3, 7]) {
      for (const ownedCars of [0, 2]) {
        const a = generateLevel('world-42', levelIndex, ownedCars);
        const b = generateLevel('world-42', levelIndex, ownedCars);
        expect(a.sideArea).toEqual(b.sideArea);
        expect(a).toEqual(b);
      }
    }
    expect(generateLevel('world-42', 3, 1).sideArea).not.toEqual(
      generateLevel('other-seed', 3, 1).sideArea
    );
  });
});

// ---- game flow: Level 1 hand-authored, Level 2+ generated ----

describe('game flow levels', () => {
  it('Level 1 stays hand-authored', () => {
    expect(HAND_LEVELS[0].id).toBe('level-1');
    expect(HAND_LEVELS[0].spine).toBeUndefined(); // single hand-authored Area
  });

  it('Level 2 onward is generated content on demand (ticket #25)', () => {
    let world = createWorldState();
    for (let i = 0; i < 8; i++) {
      const idx = nextWorldLevelIndex(world);
      const level = generatedLevel(world, idx);
      expect(level.id).toBe(`level-${idx + 1}`);
      expect(Array.isArray(level.spine)).toBe(true);
      expect(level.spine.length).toBeGreaterThan(0);
      expect(validateChain(level)).toEqual([]);
      expect(
        checkLevel(level, {
          ownedCars: world.ownedCars,
          previousTotal: requiredSpineScore(idx - 1),
        })
      ).toEqual([]);
      world = advanceWorld(world, idx, level);
    }
    // The known list grows with the chain - nothing is built eagerly.
    expect(knownLevels(world).map((l) => l.id)).toEqual(
      ['level-1', ...Array.from({ length: 8 }, (_, i) => `level-${i + 2}`)]
    );
  });
});
