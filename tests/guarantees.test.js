import { describe, it, expect } from 'vitest';
import { LEVELS } from '../src/levels.js';
import { PROCEDURAL_RULES } from '../src/proceduralRules.js';
import { checkEscalatingMovement, checkSolvableWithOwnedCars } from '../src/guarantees.js';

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
