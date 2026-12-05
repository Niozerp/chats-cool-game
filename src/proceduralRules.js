// Logic layer: the Generator's tuning constants and Difficulty Score math
// (ticket #21). Pure, no three.js and no DOM. The numbers are the Constants
// block of docs/procedural-rules.md - named, single-source, changed by
// playtesting here (and there), never hardcoded at call sites. The four
// guarantee checks that consume them live in src/guarantees.js.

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
});
