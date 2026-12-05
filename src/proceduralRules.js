// Logic layer: the Generator's tuning constants and Difficulty Score math
// (ticket #21). Pure, no three.js and no DOM. The numbers are the Constants
// block of docs/procedural-rules.md - named, single-source, changed by
// playtesting here (and there), never hardcoded at call sites. The four
// guarantee checks that consume them live in src/guarantees.js.

import { BOUNDS } from './streetLayout.js';

// --- Requirement vocabulary -------------------------------------------------
// The three movement requirement types, in the Constants order. Standing
// shots need no Car; timing needs the fast Car, drift-precision the drifty
// one (docs/procedural-rules.md "Match requirement to archetype"). The heavy
// archetype raises the Ceiling but has no scored requirement type of its own.
export const REQUIREMENT_TYPES = Object.freeze(['standing-shot', 'timing', 'drift-precision']);
export const REQUIREMENT_ARCHETYPE = Object.freeze({
  'standing-shot': null,
  timing: 'fast',
  'drift-precision': 'drifty',
});
export const CAR_ARCHETYPES = Object.freeze(['fast', 'heavy', 'drifty']);

// --- Difficulty Score weights (docs/procedural-rules.md) -------------------
export const SCORE_STANDING_SHOT = 1; // difficulty weight per standing-shot requirement
export const SCORE_TIMING = 2; // per timing-window requirement
export const SCORE_DRIFT_PRECISION = 3; // per mid-drift angle requirement
export const SCORE_PER_TARGET = 0.5; // per additional target beyond the first

// --- Level ramp -------------------------------------------------------------
export const START_DIFFICULTY = 2; // total Spine score of the first generated Level (Level 2)
export const LEVEL_RAMP = 1.5; // each next Level demands this much more Spine score than the last
// Level 1 is the hand-authored tutorial; the Generator serves Level 2 on
// (docs/procedural-rules.md "Model"). Not a playtest number, but a rule the
// score math keys off, so it is named rather than inline.
export const FIRST_GENERATED_LEVEL = 2;

// --- Ceilings per owned-Car set ---------------------------------------------
export const CEILING_ON_FOOT = 3; // max Spine score completable with no Car
export const CEILING_ONE_CAR = 6; // with one Car archetype owned
export const CEILING_TWO_CARS = 9; // with two
// With all three archetypes owned there is no ceiling; difficulty ramps freely.
export const NO_CEILING = Infinity;

// --- Hits-padding guard -----------------------------------------------------
export const MAX_TARGETS_PER_PUZZLE = 5; // hitsNeeded above this is invalid

// --- Budget (CHECK_BUDGET_COMPLIANT) ----------------------------------------
// The manifest carries a size for only a few names (KIT_FOOTPRINTS); every
// other prop is assumed to be this many meters across - a fence section, a
// planter - for the sightline check. Injected as data, never measured with
// three.js.
export const NOMINAL_PROP_FOOTPRINT_M = 2;

// One Area is roughly the Slice street: BOUNDS in src/streetLayout.js
// (20 x 40 m, docs/level-design.md "Numbers that matter"). "Roughly" is
// this factor per axis before an Area is off-scale for a phone screen.
export const AREA_SCALE_TOLERANCE = 1.5;
export const STREET_SCALE_X_M = BOUNDS.maxX - BOUNDS.minX;
export const STREET_SCALE_Z_M = BOUNDS.maxZ - BOUNDS.minZ;
// Draw-call budget per Area. Static props merge per GLB name and material,
// so draw calls follow the distinct names and the vertex count follows the
// props: both are capped. Road tiles are structural (a chunk at the street
// scale holds a handful) and are not counted.
export const PROP_BUDGET = 20; // props per Area
export const PROP_NAME_BUDGET = 6; // distinct GLB names among an Area's props

/**
 * Every tuning constant in one frozen object, so a validator can take an
 * override (`{ ...PROCEDURAL_RULES, MAX_TARGETS_PER_PUZZLE: 1 }`) for
 * adversarial-constant tests without reaching into the module.
 * @type {Readonly<Record<string, number>>}
 */
export const PROCEDURAL_RULES = Object.freeze({
  SCORE_STANDING_SHOT,
  SCORE_TIMING,
  SCORE_DRIFT_PRECISION,
  SCORE_PER_TARGET,
  START_DIFFICULTY,
  LEVEL_RAMP,
  FIRST_GENERATED_LEVEL,
  CEILING_ON_FOOT,
  CEILING_ONE_CAR,
  CEILING_TWO_CARS,
  NO_CEILING,
  MAX_TARGETS_PER_PUZZLE,
  NOMINAL_PROP_FOOTPRINT_M,
  AREA_SCALE_TOLERANCE,
  STREET_SCALE_X_M,
  STREET_SCALE_Z_M,
  PROP_BUDGET,
  PROP_NAME_BUDGET,
});

// --- Difficulty Score -------------------------------------------------------
// Defaults for the two optional AreaConfig fields: an Area that declares
// neither is the standing shot at one target the game has always had.
export const DEFAULT_REQUIREMENT_TYPE = 'standing-shot';
export const DEFAULT_TARGET_COUNT = 1;

// Scores are sums of 0.5 fractions and powers of 1.5, but a retuned
// constant may not be dyadic; rounding here keeps printed totals and
// comparisons free of float noise.
function roundScore(n) {
  return Math.round(n * 1e6) / 1e6;
}

/** @returns {string} the movement requirement an Area's Puzzle demands */
export function requirementTypeOf(area) {
  return area?.requirementType ?? DEFAULT_REQUIREMENT_TYPE;
}

/** @returns {number} how many distinct targets an Area's Puzzle has */
export function targetCountOf(area) {
  return area?.targetCount ?? DEFAULT_TARGET_COUNT;
}

function scoreWeightFor(type, rules) {
  if (type === 'timing') return rules.SCORE_TIMING;
  if (type === 'drift-precision') return rules.SCORE_DRIFT_PRECISION;
  return rules.SCORE_STANDING_SHOT;
}

/**
 * The Difficulty Score of one Area: the weight of its requirement type
 * (standing shot 1, timing 2, drift-precision 3) plus SCORE_PER_TARGET for
 * every target beyond the first.
 * @param {import('./puzzle.js').AreaConfig} area
 * @param {Readonly<Record<string, number>>} [rules]
 * @returns {number}
 */
export function areaDifficultyScore(area, rules = PROCEDURAL_RULES) {
  const weight = scoreWeightFor(requirementTypeOf(area), rules);
  return roundScore(weight + rules.SCORE_PER_TARGET * (targetCountOf(area) - 1));
}

/**
 * The Level's Spine total: the Difficulty Scores of its Spine Areas summed.
 * Only config.spine is read, so a Side Area contributes nothing by
 * construction.
 * @param {import('./levels.js').LevelConfig} config
 * @param {Readonly<Record<string, number>>} [rules]
 * @returns {number}
 */
export function spineTotalScore(config, rules = PROCEDURAL_RULES) {
  const total = (config?.spine ?? []).reduce((sum, area) => sum + areaDifficultyScore(area, rules), 0);
  return roundScore(total);
}

/**
 * The Spine total a Level index demands: START_DIFFICULTY for the first
 * generated Level, each next one LEVEL_RAMP times the last. The hand-authored
 * Level 1 is not generated, so nothing is demanded of it (null).
 * @param {number} levelIndex 1-based Level index
 * @param {Readonly<Record<string, number>>} [rules]
 * @returns {number | null}
 */
export function requiredScoreForLevel(levelIndex, rules = PROCEDURAL_RULES) {
  if (levelIndex < rules.FIRST_GENERATED_LEVEL) return null;
  return roundScore(rules.START_DIFFICULTY * rules.LEVEL_RAMP ** (levelIndex - rules.FIRST_GENERATED_LEVEL));
}

/**
 * The Ceiling for a set of owned Car archetypes: the maximum Spine score
 * completable with them. On foot CEILING_ON_FOOT, one archetype owned
 * CEILING_ONE_CAR, two CEILING_TWO_CARS, all three no ceiling. A stat
 * variant of an owned archetype is still that archetype, so the count is of
 * distinct names.
 * @param {Iterable<string>} ownedArchetypes
 * @param {Readonly<Record<string, number>>} [rules]
 * @returns {number}
 */
export function ceilingForOwned(ownedArchetypes, rules = PROCEDURAL_RULES) {
  const count = new Set(ownedArchetypes ?? []).size;
  if (count >= CAR_ARCHETYPES.length) return rules.NO_CEILING;
  if (count === 2) return rules.CEILING_TWO_CARS;
  if (count === 1) return rules.CEILING_ONE_CAR;
  return rules.CEILING_ON_FOOT;
}

/**
 * The player's current tier: the requirement types usable with the owned
 * Car archetypes, in REQUIREMENT_TYPES order. Standing shots are always
 * usable; timing needs the fast Car, drift-precision the drifty one.
 * @param {Iterable<string>} ownedArchetypes
 * @returns {string[]}
 */
export function tierForOwned(ownedArchetypes) {
  const owned = new Set(ownedArchetypes ?? []);
  return REQUIREMENT_TYPES.filter((type) => {
    const archetype = REQUIREMENT_ARCHETYPE[type];
    return archetype === null || owned.has(archetype);
  });
}
