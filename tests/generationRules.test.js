import { describe, it, expect } from 'vitest';
import {
  SCORE_STANDING_SHOT,
  SCORE_TIMING,
  SCORE_DRIFT_PRECISION,
  SCORE_PER_TARGET,
  START_DIFFICULTY,
  LEVEL_RAMP,
  CEILING_ON_FOOT,
  CEILING_ONE_CAR,
  CEILING_TWO_CARS,
  MAX_TARGETS_PER_PUZZLE,
  ceilingForOwnedCars,
  areaDifficulty,
  spineDifficulty,
  requiredSpineScore,
  checkSolvableWithOwnedCars,
  checkGateVisibleFromSpawn,
  checkBudgetCompliant,
  checkEscalatingMovement,
  checkLevel,
} from '../src/generationRules.js';
import { HAND_LEVELS, createWorldState, generatedLevel, nextWorldLevelIndex, advanceWorld, levelAreas } from '../src/levels.js';

// ---- constant sanity per docs/procedural-rules.md ----

describe('tuning constants', () => {
  it('matches the rules doc values', () => {
    expect(SCORE_STANDING_SHOT).toBe(1);
    expect(SCORE_TIMING).toBe(2);
    expect(SCORE_DRIFT_PRECISION).toBe(3);
    expect(SCORE_PER_TARGET).toBe(0.5);
    expect(START_DIFFICULTY).toBe(2);
    expect(LEVEL_RAMP).toBe(1.5);
    expect(CEILING_ON_FOOT).toBe(3);
    expect(CEILING_ONE_CAR).toBe(6);
    expect(CEILING_TWO_CARS).toBe(9);
    expect(MAX_TARGETS_PER_PUZZLE).toBe(5);
  });

  it('ceilings step by archetype count and open up with all three', () => {
    expect(ceilingForOwnedCars(0)).toBe(3);
    expect(ceilingForOwnedCars(1)).toBe(6);
    expect(ceilingForOwnedCars(2)).toBe(9);
    expect(ceilingForOwnedCars(3)).toBe(Infinity);
    expect(ceilingForOwnedCars(-1)).toBe(3);
  });

  it('ramps from START_DIFFICULTY at the first generated Level (Level 2)', () => {
    expect(requiredSpineScore(1)).toBe(START_DIFFICULTY);
    expect(requiredSpineScore(2)).toBe(START_DIFFICULTY + LEVEL_RAMP);
    expect(requiredSpineScore(3)).toBe(START_DIFFICULTY + 2 * LEVEL_RAMP);
  });
});

// ---- Difficulty Score ----

describe('difficulty score', () => {
  const config = (hits) => ({ puzzleTarget: { x: 0, z: 0, hitsNeeded: hits } });

  it('sums requirement weights plus per-extra-target', () => {
    expect(areaDifficulty({ config: config(1), requirements: [] })).toBe(0);
    expect(areaDifficulty({ config: config(1), requirements: ['standing-shot'] })).toBe(1);
    expect(areaDifficulty({ config: config(1), requirements: ['timing'] })).toBe(2);
    expect(areaDifficulty({ config: config(1), requirements: ['drift-precision'] })).toBe(3);
    expect(areaDifficulty({ config: config(4), requirements: ['standing-shot'] })).toBe(2.5);
    expect(areaDifficulty({ config: config(6), requirements: [] })).toBe(2.5);
    expect(areaDifficulty(null)).toBe(0);
  });

  it('totals the Spine, ignoring the Side Area', () => {
    const chain = {
      spine: [
        { config: config(3), requirements: ['standing-shot'] },
        { config: config(2), requirements: ['timing'] },
      ],
      sideArea: { config: config(5), requirements: ['drift-precision'] },
    };
    // (1 + 0.5*2) + (2 + 0.5*1) = 4.5
    expect(spineDifficulty(chain)).toBe(4.5);
  });
});

// ---- CHECK_SOLVABLE_WITH_OWNED_CARS ----

describe('CHECK_SOLVABLE_WITH_OWNED_CARS', () => {
  // score N via N standing-shot requirements (weight 1 each)
  const area = (score) => ({
    config: { playerSpawn: { x: 0, z: 0 }, carSpawn: { x: 1, z: 0 }, puzzleTarget: { x: 0, z: 1, hitsNeeded: 1 }, gate: { x1: 0, z1: 1, x2: 1, z2: 1 } },
    requirements: Array(score).fill('standing-shot'),
  });

  it('passes when every Spine Area fits the owned-car ceiling', () => {
    expect(checkSolvableWithOwnedCars({ spine: [area(2)] }, 0)).toEqual([]);
    expect(checkSolvableWithOwnedCars({ spine: [area(3), area(2)] }, 1)).toEqual([]);
    expect(checkSolvableWithOwnedCars({ spine: [area(3), area(3), area(2)] }, 2)).toEqual([]);
  });

  it('names the failing Spine Area with required and reachable scores', () => {
    const errors = checkSolvableWithOwnedCars({ spine: [area(4)] }, 0);
    expect(errors).toEqual(['spine area 0: requires score 4, owned cars reach 3']);
  });

  it('grows ownership as Spine Gates with rewards are solved', () => {
    // A Gate reward is granted when that Area's Gate is solved, so it
    // raises the ceiling for every later Spine Area.
    const chain = { spine: [{ ...area(2), gateReward: 'fast' }, area(5)] };
    // Entering with one car: ceiling 6 covers area 0 (2); solving its Gate
    // grants a second archetype, ceiling 9 covers area 1 (5).
    expect(checkSolvableWithOwnedCars(chain, 1)).toEqual([]);
    // On foot the same chain still passes: the Gate reward raises the
    // ceiling from 3 to 6 before the harder Area is entered.
    expect(checkSolvableWithOwnedCars(chain, 0)).toEqual([]);
    // But a reward cannot outrun the math: 7 exceeds the raised ceiling of 6.
    const tooHard = { spine: [{ ...area(2), gateReward: 'fast' }, area(7)] };
    expect(checkSolvableWithOwnedCars(tooHard, 0)).toEqual([
      'spine area 1: requires score 7, owned cars reach 6',
    ]);
  });

  it('ignores Side Areas by construction', () => {
    const chain = { spine: [area(1)], sideArea: area(9) };
    expect(checkSolvableWithOwnedCars(chain, 0)).toEqual([]);
  });
});

// ---- CHECK_GATE_VISIBLE_FROM_SPAWN ----

describe('CHECK_GATE_VISIBLE_FROM_SPAWN', () => {
  const layout = (props) => ({ bounds: { minX: -10, maxX: 10, minZ: -20, maxZ: 20 }, props });
  const config = (spawn) => ({
    playerSpawn: spawn,
    carSpawn: { x: 4, z: -8 },
    puzzleTarget: { x: 4, z: 14, hitsNeeded: 1 },
    gate: { x1: -8, z1: 17, x2: 8, z2: 17 },
  });
  const chain = (props) => ({ spine: [{ config: config({ x: 0, z: 0 }), layout: layout(props) }] });

  it('passes with a clear sightline to gate and puzzle target', () => {
    expect(checkGateVisibleFromSpawn(chain([]))).toEqual([]);
  });

  it('names a prop-blocking occluded gate and target', () => {
    const errors = checkGateVisibleFromSpawn(chain([{ name: 'tree-large', x: 0, z: 15.5 }]));
    expect(errors).toEqual(['area 0: gate not visible from spawn']);
  });

  it('names an occluder that blocks both gate and target sightlines once per target', () => {
    const errors = checkGateVisibleFromSpawn(chain([{ name: 'barrel', x: 0.2, z: 0.5 }]));
    expect(errors).toEqual([
      'area 0: gate not visible from spawn',
      'area 0: puzzle target not visible from spawn',
    ]);
  });

  it('names an occluder on the gate line only', () => {
    const errors = checkGateVisibleFromSpawn(chain([{ name: 'barrel', x: 0, z: 8 }]));
    expect(errors).toEqual(['area 0: gate not visible from spawn']);
  });

  it('names an occluded puzzle target', () => {
    const errors = checkGateVisibleFromSpawn(chain([{ name: 'tree-large', x: 2, z: 7 }]));
    expect(errors).toEqual(['area 0: puzzle target not visible from spawn']);
  });

  it('does not treat props at the spawn or target endpoints as occluders', () => {
    expect(checkGateVisibleFromSpawn(chain([{ name: 'tree-large', x: 0, z: 0 }, { name: 'target-large', x: 4, z: 14 }]))).toEqual([]);
  });

  it('passes a clear Side Area and fails a blocked one', () => {
    const ok = { config: config({ x: 0, z: 0 }), layout: layout([]) };
    const blocked = { config: config({ x: 0, z: 0 }), layout: layout([{ name: 'barrel', x: 0, z: 8 }]) };
    expect(checkGateVisibleFromSpawn({ spine: [], sideArea: ok })).toEqual([]);
    expect(checkGateVisibleFromSpawn({ spine: [], sideArea: blocked })).toEqual(['area 0: gate not visible from spawn']);
  });
});

// ---- CHECK_BUDGET_COMPLIANT ----

describe('CHECK_BUDGET_COMPLIANT', () => {
  const area = (props, bounds) => ({
    config: { puzzleTarget: { x: 0, z: 0, hitsNeeded: 1 } },
    layout: { bounds: bounds ?? { minX: -10, maxX: 10, minZ: -20, maxZ: 20 }, props },
  });
  const chain = (areas) => ({ spine: areas, sideArea: null });

  it('passes kit vocabulary within street-scale bounds', () => {
    const good = area([
      { name: 'tree-pine', x: 0, z: 0 },
      { name: 'bench', x: 2, z: 2 },
    ]);
    expect(checkBudgetCompliant(chain([good]))).toEqual([]);
  });

  it('names props outside the Kenney kit vocabulary', () => {
    const bad = area([{ name: 'golden-statue', x: 0, z: 0 }]);
    expect(checkBudgetCompliant(chain([bad]))).toEqual(['area 0: prop golden-statue not in kit vocabulary']);
  });

  it('names oversized bounds', () => {
    const big = area([], { minX: -10, maxX: 10, minZ: -20, maxZ: 90 });
    expect(checkBudgetCompliant(chain([big]))).toEqual(['area 0: bounds exceed scale']);
  });

  it('names the prop budget when too many GLB names are used', () => {
    const names = Array.from({ length: 13 }, (_, i) => `prop-${i}`);
    const bad = area(names.map((name, i) => ({ name, x: i, z: 0 })));
    const errors = checkBudgetCompliant(chain([bad]));
    expect(errors).toContain('area 0: prop budget exceeded');
    // The off-vocabulary names are reported by their own check, not the budget.
    expect(errors.filter((e) => e.includes('not in kit vocabulary'))).toHaveLength(13);
  });
});

// ---- CHECK_ESCALATING_MOVEMENT ----

describe('CHECK_ESCALATING_MOVEMENT', () => {
  const area = (hits, requirements) => ({
    config: { puzzleTarget: { x: 0, z: 0, hitsNeeded: hits } },
    requirements,
  });

  it('passes when the total clears the previous total plus LEVEL_RAMP', () => {
    const chain = { spine: [area(3, ['standing-shot'])] }; // score 2
    expect(checkEscalatingMovement(chain, { previousTotal: 0 })).toEqual([]);
  });

  it('names a spine total below the ramp requirement', () => {
    const chain = { spine: [area(1, [])] }; // score 0
    expect(checkEscalatingMovement(chain, { previousTotal: 0 })).toEqual([
      'level: spine total 0 below required 1.5',
    ]);
  });

  it('names a requirement type repeating within the tier', () => {
    const chain = { spine: [area(1, ['timing']), area(1, ['timing'])] };
    expect(checkEscalatingMovement(chain)).toEqual(['level: requirement type repeats within tier']);
  });

  it('names a mid-tier repeat even when every type is eventually present', () => {
    // timing, standing-shot, timing: the second timing repeats BEFORE the
    // tier completes (drift-precision never appeared) - this must error
    // even though the cycle would otherwise look complete.
    const chain = { spine: [area(1, ['timing']), area(1, ['standing-shot']), area(1, ['timing'])] };
    expect(checkEscalatingMovement(chain)).toEqual(['level: requirement type repeats within tier']);
  });

  it('allows repeats once every tier type has been used', () => {
    const chain = {
      spine: [
        area(1, ['standing-shot']),
        area(1, ['timing']),
        area(1, ['drift-precision']),
        area(1, ['standing-shot']),
      ],
    };
    expect(checkEscalatingMovement(chain)).toEqual([]);
  });

  it('names hits-padding above the max, Spine and Side', () => {
    const chain = { spine: [area(6, [])], sideArea: area(7, []) };
    expect(checkEscalatingMovement(chain)).toEqual([
      'area 0: hitsNeeded 6 exceeds max 5',
      'area 1: hitsNeeded 7 exceeds max 5',
    ]);
  });
});

// ---- the hand-authored Levels pass all four checks ----

describe('hand-authored Levels', () => {
  const toChain = (level) => {
    const [first, ...rest] = levelAreas(level);
    return { spine: [first], sideArea: rest.length > 0 ? rest[rest.length - 1] : null };
  };

  it('every hand-authored Level passes all four checks', () => {
    for (const level of HAND_LEVELS) {
      const errors = checkLevel(toChain(level), { ownedCars: 2, previousTotal: 0 });
      expect(errors, `${level.id}`).toEqual([]);
    }
  });

  it('the first generated Levels of the default world pass all four checks', () => {
    let world = createWorldState();
    for (let i = 0; i < 3; i++) {
      const idx = nextWorldLevelIndex(world);
      const level = generatedLevel(world, idx);
      const errors = checkLevel(toChain(level), { ownedCars: world.ownedCars, previousTotal: 0 });
      expect(errors, `${level.id}`).toEqual([]);
      world = advanceWorld(world, idx, level);
    }
  });
});

// ---- checkLevel aggregates the four named checks ----

describe('checkLevel', () => {
  it('prefixes errors with the check that failed', () => {
    const chain = {
      spine: [
        {
          config: {
            playerSpawn: { x: 0, z: 0 },
            carSpawn: { x: 1, z: 0 },
            puzzleTarget: { x: 0, z: 1, hitsNeeded: 8 },
            gate: { x1: 0, z1: 1, x2: 1, z2: 1 },
          },
          requirements: ['drift-precision', 'drift-precision'],
        },
      ],
      sideArea: null,
    };
    const errors = checkLevel(chain, { ownedCars: 0 });
    expect(errors.some((e) => e.startsWith('CHECK_SOLVABLE_WITH_OWNED_CARS:'))).toBe(true);
    expect(errors.some((e) => e.startsWith('CHECK_ESCALATING_MOVEMENT:'))).toBe(true);
    expect(errors.some((e) => e.includes('requirement type repeats within tier'))).toBe(true);
    expect(errors.some((e) => e.includes('hitsNeeded 8 exceeds max 5'))).toBe(true);
  });
});
