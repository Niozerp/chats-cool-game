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
import { KIT_FOOTPRINTS, KIT_VOCABULARY } from './kitVocabulary.js';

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

/**
 * CHECK_GATE_VISIBLE_FROM_SPAWN: from each Spine Area's playerSpawn, the
 * Area's Gate (read at its midpoint) and its Puzzle target must be within a
 * clear sightline - both ends inside the Area bounds, no prop between. The
 * solution is visible before it is understood.
 *
 * Pure top-down geometry: a sightline is the segment spawn -> point, a prop
 * is the axis-aligned square footprint of its size centred on its placement
 * (squares are rotation-invariant, so rotY needs no handling). Sizes come
 * from context.footprints - by default the manifest's reference sizes
 * (KIT_FOOTPRINTS) - with NOMINAL_PROP_FOOTPRINT_M for names it lacks.
 * Every placed solid occludes: props and the optional targets; road tiles
 * lie flat and never do. A sightline that merely grazes a footprint's edge
 * counts as clear.
 *
 * Named errors: `area N: gate not visible from spawn`,
 * `area N: puzzle target not visible from spawn`.
 *
 * @param {import('./levels.js').LevelConfig} config
 * @param {GuaranteeContext} [context]
 * @returns {string[]}
 */
export function checkGateVisibleFromSpawn(config, context = {}) {
  const rules = rulesFor(context);
  const footprints = context.footprints ?? KIT_FOOTPRINTS;
  const sizeOf = (name) => footprints[name] ?? rules.NOMINAL_PROP_FOOTPRINT_M;
  const errors = [];
  (config?.spine ?? []).forEach((area, i) => {
    const b = area?.bounds;
    const spawn = area?.playerSpawn;
    if (!b || !spawn || typeof spawn.x !== 'number' || typeof spawn.z !== 'number') return;
    const clear = (x, z) => inside(b, spawn.x, spawn.z) && inside(b, x, z) && !occluded(area, spawn, x, z, sizeOf);
    const g = area.gate;
    if (g && !clear((g.x1 + g.x2) / 2, (g.z1 + g.z2) / 2)) {
      errors.push(`area ${i + 1}: gate not visible from spawn`);
    }
    const t = area.puzzleTarget;
    if (t && !clear(t.x, t.z)) {
      errors.push(`area ${i + 1}: puzzle target not visible from spawn`);
    }
  });
  return errors;
}

function inside(b, x, z) {
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

function occluded(area, spawn, x, z, sizeOf) {
  for (const list of ['props', 'targets']) {
    for (const p of area[list] ?? []) {
      if (!p || typeof p.x !== 'number' || typeof p.z !== 'number') continue;
      const half = sizeOf(p.name) / 2;
      if (segmentCrossesBox(spawn.x, spawn.z, x, z, p.x - half, p.x + half, p.z - half, p.z + half)) return true;
    }
  }
  return false;
}

// Liang-Barsky: does the segment cross the axis-aligned box with more than
// an edge-graze? A segment that starts inside the box (a prop on the spawn
// or the target) crosses it.
function segmentCrossesBox(ax, az, bx, bz, minX, maxX, minZ, maxZ) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const edges = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dz, az - minZ],
    [dz, maxZ - az],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t1 - t0 > EPS;
}

/**
 * CHECK_BUDGET_COMPLIANT: every placement name (road, props, optional
 * targets) is in the Kenney kit vocabulary (context.vocabulary, by default
 * the manifest's names); each Area's bounds stay roughly at the street
 * scale (STREET_SCALE_*_M x AREA_SCALE_TOLERANCE per axis); and each Area's
 * props respect the draw-call budget - at most PROP_BUDGET props and
 * PROP_NAME_BUDGET distinct GLB names (static props merge per name, so
 * distinct names are what draw calls follow). Road tiles are structural and
 * are not counted. The Side Area dresses the same world, so it is held to
 * the same rules under a "side area" prefix.
 *
 * Named errors: `area N: prop P not in kit vocabulary` (once per name),
 * `area N: bounds exceed scale`, `area N: prop budget exceeded`.
 *
 * @param {import('./levels.js').LevelConfig} config
 * @param {GuaranteeContext} [context]
 * @returns {string[]}
 */
export function checkBudgetCompliant(config, context = {}) {
  const rules = rulesFor(context);
  const vocabulary = new Set(context.vocabulary ?? KIT_VOCABULARY);
  const errors = [];
  const areas = (config?.spine ?? []).map((area, i) => ({ where: `area ${i + 1}`, area }));
  if (config?.sideArea) areas.push({ where: 'side area', area: config.sideArea });
  for (const { where, area } of areas) {
    if (!area || typeof area !== 'object') continue;
    const seen = new Set();
    for (const list of ['road', 'props', 'targets']) {
      for (const p of area[list] ?? []) {
        const name = p?.name;
        if (typeof name !== 'string' || seen.has(name)) continue;
        seen.add(name);
        if (!vocabulary.has(name)) errors.push(`${where}: prop ${name} not in kit vocabulary`);
      }
    }
    const b = area.bounds;
    if (b && [b.minX, b.maxX, b.minZ, b.maxZ].every((v) => typeof v === 'number')) {
      const maxX = rules.STREET_SCALE_X_M * rules.AREA_SCALE_TOLERANCE;
      const maxZ = rules.STREET_SCALE_Z_M * rules.AREA_SCALE_TOLERANCE;
      if (b.maxX - b.minX > maxX + EPS || b.maxZ - b.minZ > maxZ + EPS) {
        errors.push(`${where}: bounds exceed scale`);
      }
    }
    const props = area.props ?? [];
    if (props.length > rules.PROP_BUDGET || new Set(props.map((p) => p?.name)).size > rules.PROP_NAME_BUDGET) {
      errors.push(`${where}: prop budget exceeded`);
    }
  }
  return errors;
}

/**
 * All four guarantees against one Level, in the rule set's order; the
 * named errors of every failing check are concatenated. An empty array
 * means the Level may be shown - the Generator re-rolls until it gets one
 * (#22), and the shell refuses to boot a shipped Level that fails.
 * context is handed to each check unchanged; each reads what it needs.
 * @param {import('./levels.js').LevelConfig} config
 * @param {GuaranteeContext} [context]
 * @returns {string[]}
 */
export function validateLevelGuarantees(config, context = {}) {
  return [
    ...checkSolvableWithOwnedCars(config, context),
    ...checkGateVisibleFromSpawn(config, context),
    ...checkBudgetCompliant(config, context),
    ...checkEscalatingMovement(config, context),
  ];
}
