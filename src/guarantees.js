// Logic layer: the four guarantee checks every Level must pass (ticket #21;
// docs/procedural-rules.md "Guarantees"). Pure, no three.js. Each check takes
// a LevelConfig plus the context the Level alone does not carry (the Cars
// owned, the previous Level's total, prop footprints) and returns named
// error strings in the validateAreaConfig style: an empty array means the
// Level passes that guarantee. Spine Areas are numbered from 1 in error
// text, as in validateLevelConfig.

import {
  PROCEDURAL_RULES,
  areaDifficultyScore,
  ceilingForOwned,
  requirementTypeOf,
  spineTotalScore,
  targetCountOf,
  tierForOwned,
} from './proceduralRules.js';

/**
 * @typedef {Readonly<Record<string, number>>} Rules
 * @typedef {{
 *   ownedArchetypes?: string[],
 *   carRewards?: (string | null | undefined)[],
 *   previousTotal?: number | null,
 *   tier?: string[],
 *   footprints?: Record<string, number>,
 *   vocabulary?: Iterable<string>,
 *   rules?: Partial<Rules>,
 * }} GuaranteeContext
 *   What the Level config cannot know: the Cars the player owns when entering
 *   it (archetype names) and which Spine Gates grant one more (aligned to the
 *   Spine: carRewards[i] opens with Area i+1's Gate); the previous Level's
 *   Spine total (null for Level 1); the tier of usable requirement types
 *   (defaults to the one the owned Cars give); and overrides for adversarial
 *   testing of the tuning constants.
 */

const EPS = 1e-9;

function rulesFor(context) {
  return { ...PROCEDURAL_RULES, ...(context?.rules ?? {}) };
}

function fmt(n) {
  return Number(n.toFixed(6));
}

/**
 * CHECK_ESCALATING_MOVEMENT: the Spine total must exceed the previous
 * Level's by LEVEL_RAMP; no requirement type repeats until every type in the
 * player's tier has been used; no puzzle exceeds MAX_TARGETS_PER_PUZZLE.
 * Escalation comes from movement requirements, never hits-padding.
 *
 * The tier is read cyclically: a type may recur once every type in the tier
 * has appeared since its last turn. An on-foot tier holds standing shots
 * only, so every Area completes the cycle and the rule never fires - the
 * Ceiling (CHECK_SOLVABLE_WITH_OWNED_CARS) is what bounds an on-foot Spine,
 * not this rule. Types outside the tier still count as used; whether they
 * are completable at all is CHECK_SOLVABLE's question, not this one's.
 *
 * @param {import('./levels.js').LevelConfig} config
 * @param {GuaranteeContext} [context]
 * @returns {string[]}
 */
export function checkEscalatingMovement(config, context = {}) {
  const rules = rulesFor(context);
  const spine = config?.spine ?? [];
  const errors = [];

  spine.forEach((area, i) => {
    const hits = area?.puzzleTarget?.hitsNeeded;
    if (Number.isInteger(hits) && hits > rules.MAX_TARGETS_PER_PUZZLE) {
      errors.push(`area ${i + 1}: hitsNeeded ${hits} exceeds max ${rules.MAX_TARGETS_PER_PUZZLE}`);
    }
    const targets = targetCountOf(area);
    if (targets > rules.MAX_TARGETS_PER_PUZZLE) {
      errors.push(`area ${i + 1}: targetCount ${targets} exceeds max ${rules.MAX_TARGETS_PER_PUZZLE}`);
    }
  });

  const total = spineTotalScore(config, rules);
  const previous = context.previousTotal ?? null;
  if (previous !== null && total < previous * rules.LEVEL_RAMP - EPS) {
    errors.push(`level: spine total ${fmt(total)} below required ${fmt(previous * rules.LEVEL_RAMP)}`);
  }

  const tier = context.tier ?? tierForOwned(context.ownedArchetypes ?? []);
  let used = new Set();
  for (const area of spine) {
    const type = requirementTypeOf(area);
    if (used.has(type)) {
      errors.push('level: requirement type repeats within tier');
      break;
    }
    used.add(type);
    if (tier.every((t) => used.has(t))) used = new Set();
  }

  return errors;
}

/**
 * CHECK_SOLVABLE_WITH_OWNED_CARS: walks the Spine, and only the Spine, in
 * order (config.sideArea is never read, so Side Areas are ignored by
 * construction - they hold nothing the Spine needs). Through each Area the
 * Spine's cumulative demand must fit the Ceiling of the Cars owned at that
 * point, and the Area's requirement type must be one those Cars can produce;
 * ownership grows as Spine Gates are solved (context.carRewards).
 *
 * The score is read cumulatively - the demand through Area N, not Area N's
 * own score - because the Ceiling is the maximum Spine score completable
 * with the owned Cars (GLOSSARY.md); a chain of easy Areas outruns an
 * on-foot player exactly when its total does.
 *
 * Named errors: `spine area N: requires score S, owned cars reach C` and
 * `spine area N: requires T, owned cars reach T1/T2` for a type no owned
 * Car can produce (the doc's score error alone would pass a timing puzzle
 * to a player on foot).
 *
 * @param {import('./levels.js').LevelConfig} config
 * @param {GuaranteeContext} [context]
 * @returns {string[]}
 */
export function checkSolvableWithOwnedCars(config, context = {}) {
  const rules = rulesFor(context);
  const spine = config?.spine ?? [];
  const rewards = context.carRewards ?? [];
  const owned = new Set(context.ownedArchetypes ?? []);
  const errors = [];
  let demanded = 0;
  spine.forEach((area, i) => {
    demanded = fmt(demanded + areaDifficultyScore(area, rules));
    const ceiling = ceilingForOwned(owned, rules);
    if (demanded > ceiling + EPS) {
      errors.push(`spine area ${i + 1}: requires score ${fmt(demanded)}, owned cars reach ${fmt(ceiling)}`);
    }
    const tier = tierForOwned(owned);
    const type = requirementTypeOf(area);
    if (!tier.includes(type)) {
      errors.push(`spine area ${i + 1}: requires ${type}, owned cars reach ${tier.join('/')}`);
    }
    const reward = rewards[i];
    if (reward) owned.add(reward);
  });
  return errors;
}
