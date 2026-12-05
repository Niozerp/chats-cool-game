import { describe, it, expect } from 'vitest';
import { LEVELS } from '../src/levels.js';
import { PROCEDURAL_RULES } from '../src/proceduralRules.js';
import {
  checkEscalatingMovement,
  checkSolvableWithOwnedCars,
  checkGateVisibleFromSpawn,
  checkBudgetCompliant,
  validateLevelGuarantees,
} from '../src/guarantees.js';

// One self-consistent Spine Area: spawn near the near edge, Puzzle target and
// Gate near the far edge of a 20 x 40 m street chunk, nothing in between.
function block(overrides = {}) {
  return {
    bounds: { minX: -10, maxX: 10, minZ: 0, maxZ: 40 },
    playerSpawn: { x: 0, z: 2 },
    carSpawn: { x: 4, z: 8 },
    puzzleTarget: { x: 0, z: 34, hitsNeeded: 2 },
    gate: { x1: -10, z1: 40, x2: 10, z2: 40 },
    requirementType: 'standing-shot',
    ...overrides,
  };
}
const standing = (overrides) => block(overrides);
const timing = (overrides) => block({ requirementType: 'timing', ...overrides });
const drift = (overrides) => block({ requirementType: 'drift-precision', ...overrides });

const ON_FOOT = ['standing-shot'];
const ONE_CAR = ['standing-shot', 'timing'];
const ALL = ['standing-shot', 'timing', 'drift-precision'];

describe('CHECK_ESCALATING_MOVEMENT', () => {
  it('passes the hand-authored Two Blocks after The Street (1 -> 2 clears the 1.5 ramp; on foot, standing shots cannot repeat)', () => {
    expect(checkEscalatingMovement(LEVELS[1].config, { previousTotal: 1, tier: ON_FOOT })).toEqual([]);
  });

  it('demands no ramp from a Level with no predecessor', () => {
    expect(checkEscalatingMovement(LEVELS[0].config, { previousTotal: null })).toEqual([]);
    expect(checkEscalatingMovement(LEVELS[0].config)).toEqual([]);
  });

  it('names a Spine total below previous x LEVEL_RAMP', () => {
    // Two Blocks scores 2; after a Level scoring 2 the ramp demands 3.
    expect(checkEscalatingMovement(LEVELS[1].config, { previousTotal: 2, tier: ON_FOOT })).toEqual([
      'level: spine total 2 below required 3',
    ]);
  });

  it('accepts a total that lands exactly on the ramp, and reports the Area where a fractional demand is missed', () => {
    expect(checkEscalatingMovement({ spine: [standing(), timing()] }, { previousTotal: 2, tier: ONE_CAR })).toEqual([]);
    // 4 demands 6; standing + timing (3) falls short at Area 2.
    expect(checkEscalatingMovement({ spine: [standing(), timing()] }, { previousTotal: 4, tier: ONE_CAR })).toEqual([
      'level: spine total 3 below required 6',
    ]);
  });

  it('names a requirement type that repeats before every type in the tier is used', () => {
    expect(checkEscalatingMovement({ spine: [standing(), standing()] }, { tier: ONE_CAR })).toEqual([
      'level: requirement type repeats within tier',
    ]);
    expect(checkEscalatingMovement({ spine: [standing(), timing(), standing()] }, { tier: ALL })).toEqual([
      'level: requirement type repeats within tier',
    ]);
  });

  it('lets a type recur once every type in the tier has had its turn', () => {
    expect(checkEscalatingMovement({ spine: [standing(), timing(), standing(), timing()] }, { tier: ONE_CAR })).toEqual([]);
    expect(checkEscalatingMovement({ spine: [standing(), timing(), drift(), standing()] }, { tier: ALL })).toEqual([]);
  });

  it('never reads a repeat on an on-foot tier: standing shots are the only type, so each completes the cycle', () => {
    expect(checkEscalatingMovement({ spine: [standing(), standing(), standing(), standing()] }, { tier: ON_FOOT })).toEqual([]);
  });

  it('derives the tier from the owned Car archetypes when none is given', () => {
    expect(checkEscalatingMovement({ spine: [standing(), standing()] }, { ownedArchetypes: ['fast'] })).toEqual([
      'level: requirement type repeats within tier',
    ]);
    expect(checkEscalatingMovement({ spine: [standing(), standing()] }, { ownedArchetypes: ['heavy'] })).toEqual([]);
  });

  it('caps hitsNeeded at MAX_TARGETS_PER_PUZZLE, naming the Area', () => {
    expect(checkEscalatingMovement({ spine: [standing(), standing({ puzzleTarget: { x: 0, z: 34, hitsNeeded: 5 } })] })).toEqual([]);
    expect(checkEscalatingMovement({ spine: [standing(), standing({ puzzleTarget: { x: 0, z: 34, hitsNeeded: 6 } })] })).toEqual([
      'area 2: hitsNeeded 6 exceeds max 5',
    ]);
  });

  it('caps targetCount with the same hits-padding guard', () => {
    expect(checkEscalatingMovement({ spine: [standing({ targetCount: 6 })] })).toEqual([
      'area 1: targetCount 6 exceeds max 5',
    ]);
  });

  it('reads the constants from the rules, so adversarial constants surface as named errors', () => {
    const rules = { ...PROCEDURAL_RULES, MAX_TARGETS_PER_PUZZLE: 1, LEVEL_RAMP: 2 };
    expect(checkEscalatingMovement({ spine: [standing(), timing()] }, { previousTotal: 2, tier: ONE_CAR, rules })).toEqual([
      'area 1: hitsNeeded 2 exceeds max 1',
      'area 2: hitsNeeded 2 exceeds max 1',
      'level: spine total 3 below required 4',
    ]);
  });

  it('ignores the Side Area by construction: only the Spine is read', () => {
    const sideArea = { bounds: { minX: 10, maxX: 30, minZ: 0, maxZ: 20 }, puzzleTarget: { x: 20, z: 10, hitsNeeded: 99 }, requirementType: 'standing-shot', targetCount: 9 };
    expect(checkEscalatingMovement({ spine: [standing()], sideArea }, { tier: ON_FOOT })).toEqual([]);
  });
});

describe('CHECK_SOLVABLE_WITH_OWNED_CARS', () => {
  const fourStanding = { spine: [standing(), standing(), standing(), standing()] };

  it('passes both hand-authored Levels on foot: no Car archetype is owned yet', () => {
    expect(checkSolvableWithOwnedCars(LEVELS[0].config, { ownedArchetypes: [] })).toEqual([]);
    expect(checkSolvableWithOwnedCars(LEVELS[1].config, { ownedArchetypes: [] })).toEqual([]);
    expect(checkSolvableWithOwnedCars(LEVELS[1].config)).toEqual([]);
  });

  it('walks the Spine cumulatively: the demand through Area N must fit the Ceiling of the Cars owned at that point', () => {
    // Four standing shots demand 4 in total; on foot the Ceiling is 3, so the Spine outruns the player at Area 4.
    expect(checkSolvableWithOwnedCars(fourStanding, { ownedArchetypes: [] })).toEqual([
      'spine area 4: requires score 4, owned cars reach 3',
    ]);
    // One Car archetype owned raises the Ceiling to 6.
    expect(checkSolvableWithOwnedCars(fourStanding, { ownedArchetypes: ['heavy'] })).toEqual([]);
  });

  it('names an Area whose requirement type the owned Cars cannot produce', () => {
    expect(checkSolvableWithOwnedCars({ spine: [timing()] }, { ownedArchetypes: [] })).toEqual([
      'spine area 1: requires timing, owned cars reach standing-shot',
    ]);
    expect(checkSolvableWithOwnedCars({ spine: [standing(), drift()] }, { ownedArchetypes: ['fast'] })).toEqual([
      'spine area 2: requires drift-precision, owned cars reach standing-shot/timing',
    ]);
    expect(checkSolvableWithOwnedCars({ spine: [standing(), drift()] }, { ownedArchetypes: ['drifty'] })).toEqual([]);
  });

  it('grows ownership as Spine Gates are solved: a Gate granting the fast Car unlocks the Areas after it', () => {
    expect(checkSolvableWithOwnedCars({ spine: [standing(), timing()] }, { ownedArchetypes: [], carRewards: ['fast'] })).toEqual([]);
    // The grant comes with Area 1's Gate, so Area 1 itself is still on foot.
    expect(checkSolvableWithOwnedCars({ spine: [timing(), standing()] }, { ownedArchetypes: [], carRewards: ['fast'] })).toEqual([
      'spine area 1: requires timing, owned cars reach standing-shot',
    ]);
    // The raised Ceiling applies from the next Area on.
    expect(checkSolvableWithOwnedCars(fourStanding, { ownedArchetypes: [], carRewards: [null, null, 'fast'] })).toEqual([]);
    expect(checkSolvableWithOwnedCars({ spine: [standing(), standing(), standing(), standing(), standing()] }, { ownedArchetypes: [], carRewards: [null, null, 'fast'] })).toEqual([]);
  });

  it('places no Ceiling on a player owning all three archetypes', () => {
    const long = { spine: Array.from({ length: 8 }, () => drift()) };
    expect(checkSolvableWithOwnedCars(long, { ownedArchetypes: ['fast', 'heavy', 'drifty'] })).toEqual([]);
  });

  it('ignores Side Areas by construction: only the Spine is walked', () => {
    const bonus = {
      bounds: { minX: 10, maxX: 30, minZ: 0, maxZ: 20 },
      requirementType: 'drift-precision',
      targetCount: 5,
      puzzleTarget: { x: 20, z: 10, hitsNeeded: 5 },
    };
    expect(checkSolvableWithOwnedCars({ spine: [standing()], sideArea: bonus }, { ownedArchetypes: [] })).toEqual([]);
    expect(checkSolvableWithOwnedCars({ spine: [standing()], sideArea: bonus }, { ownedArchetypes: [] })).toEqual(
      checkSolvableWithOwnedCars({ spine: [standing()] }, { ownedArchetypes: [] })
    );
  });

  it('reads the constants from the rules, so adversarial Ceilings surface as named errors', () => {
    const rules = { ...PROCEDURAL_RULES, CEILING_ON_FOOT: 1 };
    expect(checkSolvableWithOwnedCars(LEVELS[1].config, { ownedArchetypes: [], rules })).toEqual([
      'spine area 2: requires score 2, owned cars reach 1',
    ]);
  });
});

describe('CHECK_GATE_VISIBLE_FROM_SPAWN', () => {
  const BLOCKED = ['area 1: gate not visible from spawn', 'area 1: puzzle target not visible from spawn'];
  const treeAt = (x, z) => ({ name: 'tree-large', x, z });

  it('passes both hand-authored Levels: a street-long sightline from each spawn to its Gate and Puzzle target', () => {
    expect(checkGateVisibleFromSpawn(LEVELS[0].config)).toEqual([]);
    expect(checkGateVisibleFromSpawn(LEVELS[1].config)).toEqual([]);
  });

  it('names a Gate and a Puzzle target hidden behind a prop: a tree on the centreline blocks both sightlines', () => {
    expect(checkGateVisibleFromSpawn({ spine: [standing({ props: [treeAt(0, 20)] })] })).toEqual(BLOCKED);
  });

  it('blocks only the sightline a prop sits on: the target line runs to the target, the gate line to the gate midpoint', () => {
    // Between the target (z 34) and the gate (z 40): the gate alone is hidden.
    expect(checkGateVisibleFromSpawn({ spine: [standing({ props: [treeAt(0, 37)] })] })).toEqual([
      'area 1: gate not visible from spawn',
    ]);
    // An off-centre target draws its sightline off the gate's: a tree on it hides the target alone.
    const offCentre = standing({ puzzleTarget: { x: 4, z: 34, hitsNeeded: 2 }, props: [treeAt(2.25, 20)] });
    expect(checkGateVisibleFromSpawn({ spine: [offCentre] })).toEqual(['area 1: puzzle target not visible from spawn']);
  });

  it('lets a prop beside, behind or beyond the sightlines pass, and counts one sitting on the spawn or the target', () => {
    expect(checkGateVisibleFromSpawn({ spine: [standing({ props: [treeAt(3, 20), treeAt(0, -5), treeAt(0, 45)] })] })).toEqual([]);
    expect(checkGateVisibleFromSpawn({ spine: [standing({ props: [treeAt(0, 2)] })] })).toEqual(BLOCKED);
  });

  it('sizes props from the injected footprints, falling back to the nominal footprint for names the table lacks', () => {
    const beside = { spine: [standing({ props: [treeAt(2, 20)] })] };
    // Nominal 2 m: the tree spans x 1..3 and the centreline is clear.
    expect(checkGateVisibleFromSpawn(beside)).toEqual([]);
    expect(checkGateVisibleFromSpawn(beside, { footprints: { 'tree-large': 6 } })).toEqual(BLOCKED);
    // A manifest reference size is a footprint too: a 12 m road tile placed as a prop.
    const wide = { spine: [standing({ props: [{ name: 'roadStraight', x: 4, z: 20 }] })] };
    expect(checkGateVisibleFromSpawn(wide)).toEqual(BLOCKED);
    expect(checkGateVisibleFromSpawn(wide, { footprints: {} })).toEqual([]);
  });

  it('reads the nominal footprint from the rules', () => {
    const beside = { spine: [standing({ props: [treeAt(2, 20)] })] };
    expect(checkGateVisibleFromSpawn(beside, { rules: { ...PROCEDURAL_RULES, NOMINAL_PROP_FOOTPRINT_M: 6 } })).toEqual(BLOCKED);
  });

  it('never lets flat road tiles occlude, but counts optional targets as solids', () => {
    expect(checkGateVisibleFromSpawn({ spine: [standing({ road: [{ name: 'roadStraight', x: 0, y: 0.05, z: 20 }] })] })).toEqual([]);
    expect(checkGateVisibleFromSpawn({ spine: [standing({ targets: [{ name: 'fence', x: 0, z: 20 }] })] })).toEqual(BLOCKED);
  });

  it('treats a sightline that starts or ends outside the Area bounds as not visible', () => {
    expect(checkGateVisibleFromSpawn({ spine: [standing({ playerSpawn: { x: 0, z: -5 } })] })).toEqual(BLOCKED);
    expect(checkGateVisibleFromSpawn({ spine: [standing({ puzzleTarget: { x: 0, z: 45, hitsNeeded: 2 } })] })).toEqual([
      'area 1: puzzle target not visible from spawn',
    ]);
    // The gate lies on the far edge itself: on the bounds is inside.
    expect(checkGateVisibleFromSpawn(LEVELS[1].config)).toEqual([]);
  });

  it('numbers the offending Spine Area and skips the Side Area, which has no spawn', () => {
    const second = standing({ bounds: { minX: -10, maxX: 10, minZ: 40, maxZ: 80 }, playerSpawn: { x: 0, z: 42 }, puzzleTarget: { x: 0, z: 74, hitsNeeded: 2 }, gate: { x1: -10, z1: 80, x2: 10, z2: 80 }, props: [treeAt(0, 60)] });
    const sideArea = { bounds: { minX: 10, maxX: 30, minZ: 0, maxZ: 20 }, props: [treeAt(20, 10)] };
    expect(checkGateVisibleFromSpawn({ spine: [standing(), second], sideArea })).toEqual([
      'area 2: gate not visible from spawn',
      'area 2: puzzle target not visible from spawn',
    ]);
  });
});

describe('CHECK_BUDGET_COMPLIANT', () => {
  const trees = (n) => Array.from({ length: n }, (_, i) => ({ name: 'tree-large', x: -8, z: i }));
  const sideWith = (extra) => ({ bounds: { minX: 10, maxX: 30, minZ: 0, maxZ: 20 }, ...extra });

  it('passes both hand-authored Levels, Side Area included', () => {
    expect(checkBudgetCompliant(LEVELS[0].config)).toEqual([]);
    expect(checkBudgetCompliant(LEVELS[1].config)).toEqual([]);
  });

  it('names a placement outside the kit vocabulary, wherever it is placed, once per name', () => {
    expect(checkBudgetCompliant({ spine: [standing({ props: [{ name: 'invented-prop-21', x: 3, z: 20 }] })] })).toEqual([
      'area 1: prop invented-prop-21 not in kit vocabulary',
    ]);
    // Road tiles and optional targets are placements too: the shell resolves every name.
    const mixed = standing({
      road: [{ name: 'invented-road', x: 0, z: 12 }],
      targets: [{ name: 'invented-prop-21', x: 8, z: 20 }, { name: 'invented-prop-21', x: -8, z: 20 }],
    });
    expect(checkBudgetCompliant({ spine: [mixed] })).toEqual([
      'area 1: prop invented-road not in kit vocabulary',
      'area 1: prop invented-prop-21 not in kit vocabulary',
    ]);
    // The Side Area dresses from the same vocabulary.
    const sideArea = sideWith({ props: [{ name: 'invented-prop-21', x: 20, z: 10 }] });
    expect(checkBudgetCompliant({ spine: [standing()], sideArea })).toEqual(['side area: prop invented-prop-21 not in kit vocabulary']);
  });

  it('reads the vocabulary from the context, so an adversarial vocabulary names kit props too', () => {
    expect(checkBudgetCompliant(LEVELS[0].config, { vocabulary: new Set(['roadStraight']) })).toEqual([
      'area 1: prop tree-large not in kit vocabulary',
      'area 1: prop tree-small not in kit vocabulary',
      'area 1: prop building-type-a not in kit vocabulary',
      'area 1: prop building-type-c not in kit vocabulary',
      'area 1: prop fence not in kit vocabulary',
    ]);
  });

  it('names an Area whose bounds exceed the street scale, Side Area included', () => {
    // The street is 20 x 40 m; "roughly" that scale allows up to 1.5x per axis.
    expect(checkBudgetCompliant({ spine: [standing({ bounds: { minX: -15, maxX: 15, minZ: 0, maxZ: 60 } })] })).toEqual([]);
    expect(checkBudgetCompliant({ spine: [standing({ bounds: { minX: -15, maxX: 15, minZ: 0, maxZ: 61 } })] })).toEqual([
      'area 1: bounds exceed scale',
    ]);
    expect(checkBudgetCompliant({ spine: [standing({ bounds: { minX: -16, maxX: 16, minZ: 0, maxZ: 40 } })] })).toEqual([
      'area 1: bounds exceed scale',
    ]);
    expect(checkBudgetCompliant({ spine: [standing()], sideArea: sideWith({ bounds: { minX: 10, maxX: 50, minZ: 0, maxZ: 20 } }) })).toEqual([
      'side area: bounds exceed scale',
    ]);
  });

  it('names an Area over the prop budget, whether by prop count or by distinct GLB names', () => {
    expect(checkBudgetCompliant({ spine: [standing({ props: trees(20) })] })).toEqual([]);
    expect(checkBudgetCompliant({ spine: [standing({ props: trees(21) })] })).toEqual(['area 1: prop budget exceeded']);
    const names = ['tree-large', 'tree-small', 'building-type-a', 'building-type-c', 'fence', 'building-type-b', 'planter'];
    const placed = names.map((name, i) => ({ name, x: -8, z: i }));
    expect(checkBudgetCompliant({ spine: [standing({ props: placed.slice(0, 6) })] })).toEqual([]);
    expect(checkBudgetCompliant({ spine: [standing({ props: placed })] })).toEqual(['area 1: prop budget exceeded']);
  });

  it('holds every Spine Area and the Side Area to the same prop budget', () => {
    const second = standing({ bounds: { minX: -10, maxX: 10, minZ: 40, maxZ: 80 }, props: trees(21) });
    const sideArea = sideWith({ props: trees(21) });
    expect(checkBudgetCompliant({ spine: [standing(), second], sideArea })).toEqual([
      'area 2: prop budget exceeded',
      'side area: prop budget exceeded',
    ]);
  });

  it('reads the budgets from the rules', () => {
    expect(checkBudgetCompliant(LEVELS[1].config, { rules: { ...PROCEDURAL_RULES, PROP_BUDGET: 10 } })).toEqual([
      'area 2: prop budget exceeded',
    ]);
    expect(checkBudgetCompliant(LEVELS[0].config, { rules: { ...PROCEDURAL_RULES, AREA_SCALE_TOLERANCE: 1 } })).toEqual([]);
    expect(checkBudgetCompliant(LEVELS[1].config, { rules: { ...PROCEDURAL_RULES, AREA_SCALE_TOLERANCE: 0.9 } })).toEqual([
      'area 1: bounds exceed scale',
      'area 2: bounds exceed scale',
      'side area: bounds exceed scale',
    ]);
  });
});

describe('validateLevelGuarantees', () => {
  it('runs all four checks in the rule set\'s order and concatenates their named errors', () => {
    const bad = {
      spine: [
        standing({ puzzleTarget: { x: 0, z: 34, hitsNeeded: 6 }, props: [{ name: 'invented-prop-21', x: 0, z: 20 }] }),
      ],
    };
    expect(validateLevelGuarantees(bad, { ownedArchetypes: [], previousTotal: 3 })).toEqual([
      'area 1: gate not visible from spawn',
      'area 1: puzzle target not visible from spawn',
      'area 1: prop invented-prop-21 not in kit vocabulary',
      'area 1: hitsNeeded 6 exceeds max 5',
      'level: spine total 1 below required 4.5',
    ]);
  });

  it('passes a Level that satisfies every guarantee, handing the context to each check', () => {
    expect(validateLevelGuarantees(LEVELS[0].config, { ownedArchetypes: [], previousTotal: null })).toEqual([]);
    expect(validateLevelGuarantees(LEVELS[1].config, { ownedArchetypes: [], previousTotal: 1 })).toEqual([]);
    expect(validateLevelGuarantees({ spine: [standing(), timing()] }, { ownedArchetypes: ['fast'], previousTotal: 2 })).toEqual([]);
  });

  it('catches a timing Area on foot through the solvable check, with the tier derived from the owned Cars', () => {
    expect(validateLevelGuarantees({ spine: [timing()] }, { ownedArchetypes: [] })).toEqual([
      'spine area 1: requires timing, owned cars reach standing-shot',
    ]);
  });
});
