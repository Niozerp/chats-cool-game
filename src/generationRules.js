// Logic layer: Difficulty Score + the four generation guarantees (ticket #21).
// Pure, no three.js and no DOM. Named tuning constants per
// docs/procedural-rules.md live here and nowhere else, and the four checks
// run over a Level chain ({ spine: ChainArea[], sideArea: ChainArea|null })
// returning named error strings in the validateAreaConfig style: an empty
// array means the Level passes the check; a failing Level fails loudly with
// specific named errors and is never emitted (no silent fallbacks).
//
// A ChainArea may carry an optional `requirements` array - the movement
// requirement types it demands, one entry per requirement. Types come from
// the closed vocabulary: 'standing-shot', 'timing', 'drift-precision'. A
// Spine Area may carry `gateReward` - the archetype granted by solving its
// Gate ('fast' | 'heavy' | 'drifty'), so car ownership grows as Spine Gates
// are solved.

export const SCORE_STANDING_SHOT = 1; // difficulty weight per standing-shot requirement
export const SCORE_TIMING = 2; // per timing-window requirement
export const SCORE_DRIFT_PRECISION = 3; // per mid-drift angle requirement
export const SCORE_PER_TARGET = 0.5; // per additional target beyond the first

export const START_DIFFICULTY = 2; // total Spine score of the first generated Level (Level 2)
export const LEVEL_RAMP = 1.5; // each next Level demands this much more Spine score than the last

export const CEILING_ON_FOOT = 3; // max Spine score completable with no Car
export const CEILING_ONE_CAR = 6; // with one Car archetype owned
export const CEILING_TWO_CARS = 9; // with two
// with all three archetypes owned there is no ceiling; difficulty ramps freely

export const MAX_TARGETS_PER_PUZZLE = 5; // hits-padding guard; hitsNeeded above this is invalid

/** Hits-padding caps per requirement type (generator tuning): the ramp
 * remainder is absorbed as extra hits on non-drift Areas up to these caps -
 * drift is never hits-padded, and standing-shot stays at the puzzle max. */
export const MAX_HITS_PER_TYPE = {
  'standing-shot': MAX_TARGETS_PER_PUZZLE,
  timing: 3,
  'drift-precision': 1,
};

/** The closed Car archetype set in earn order: the Generator's reward pick
 * and carModel's variant order share this one constant. */
export const ARCHETYPE_ORDER = ['fast', 'heavy', 'drifty'];

/**
 * @typedef {'standing-shot'|'timing'|'drift-precision'} RequirementType
 * @typedef {'fast'|'heavy'|'drifty'} CarArchetype
 * @typedef {{ config: import('./puzzle.js').AreaConfig, layout?: import('./levelLayouts.js').LevelLayout,
 *   requirements?: RequirementType[], gateReward?: CarArchetype }} ScoredArea
 * @typedef {{ spine: ScoredArea[], sideArea?: ScoredArea|null }} ScoredChain
 */

/** Movement requirement type -> the Car archetype that satisfies it (a
 * standing shot needs no Car). */
export const REQUIREMENT_CAR = {
  'standing-shot': null,
  timing: 'fast',
  'drift-precision': 'drifty',
};

/** Weight per requirement type, from the constants above. */
export const REQUIREMENT_SCORE = {
  'standing-shot': SCORE_STANDING_SHOT,
  timing: SCORE_TIMING,
  'drift-precision': SCORE_DRIFT_PRECISION,
};

/** The closed Kenney-kit prop vocabulary the hand-authored Levels use.
 * The Generator may not emit a prop name outside it. */
export const KIT_VOCABULARY = new Set([
  // City Kit (Suburban)
  'tree-large',
  'tree-small',
  'building-type-a',
  'building-type-c',
  'building-type-f',
  'building-type-h',
  'fence',
  'fence-low',
  'planter',
  // Holiday Kit
  'tree-pine',
  'bench',
  'bench-short',
  'cabin-corner',
  'cabin-roof-snow',
  'cabin-fence',
  // Food Kit
  'barrel',
  'burger',
  'pizza',
  'donut-sprinkles',
  'cake-birthday',
  // Racing Kit
  'lightPostModern',
  'grandStand',
  'pitsGarage',
  'billboard',
  'flagCheckers',
  'flagGreen',
  'overheadLights',
  'barrierRed',
  'barrierWhite',
  'roadRamp',
  // Toy Car Kit
  'item-cone',
  'item-coin-gold',
  'gate-finish',
  // Blaster Kit
  'target-large',
  'target-small',
  'crate-small',
  'crate-medium',
  'crate-wide',
]);

/** Budget-check tuning: one Area stays at roughly the street bounds scale
 * (~20 x 40 m); headroom keeps landmark-dressed strips valid. Draw-call
 * budget: reuse few GLB names rather than many. */
export const MAX_BOUNDS_SPAN = 60;
export const MAX_UNIQUE_PROPS = 12;
export const MAX_TOTAL_PROPS = 64;

/** Occluder radius for the sightline check: a prop within this many meters
 * of the spawn-to-target segment blocks the view. */
export const PROP_OCCLUDER_RADIUS = 1;

/**
 * The max Spine score completable with the given number of Car archetypes
 * owned. Three or more: no ceiling, difficulty ramps freely.
 * @param {number} ownedCount
 * @returns {number} Infinity when every archetype is owned
 */
export function ceilingForOwnedCars(ownedCount) {
  if (!Number.isInteger(ownedCount) || ownedCount < 0) return CEILING_ON_FOOT;
  if (ownedCount === 0) return CEILING_ON_FOOT;
  if (ownedCount === 1) return CEILING_ONE_CAR;
  if (ownedCount === 2) return CEILING_TWO_CARS;
  return Infinity;
}

/** Movement requirements an Area demands, from the wrapper or its layout. */
function getRequirements(area) {
  if (Array.isArray(area?.requirements)) return area.requirements;
  return Array.isArray(area?.layout?.requirements) ? area.layout.requirements : [];
}

/**
 * Every Area of a chain in order: the Spine Areas, then the Side Area (if
 * any). The one collection point the per-Area checks share.
 * @param {ScoredChain} chain
 * @returns {ScoredArea[]}
 */
export function chainAreas(chain) {
  if (!chain || typeof chain !== 'object') return [];
  const areas = Array.isArray(chain.spine) ? [...chain.spine] : [];
  if (chain.sideArea) areas.push(chain.sideArea);
  return areas;
}

/**
 * Difficulty Score of one Area: the movement requirements' weights plus
 * half a point per additional target beyond the first (hits-padding never
 * drives difficulty - escalation comes from movement).
 * @param {ScoredArea} area
 * @returns {number}
 */
export function areaDifficulty(area) {
  if (!area || typeof area !== 'object') return 0;
  let score = 0;
  for (const type of getRequirements(area)) score += REQUIREMENT_SCORE[type] ?? 0;
  const hits = area.config?.puzzleTarget?.hitsNeeded;
  if (typeof hits === 'number' && hits > 1) score += SCORE_PER_TARGET * (hits - 1);
  return score;
}

/**
 * Total Difficulty Score of a chain's Spine.
 * @param {ScoredChain} chain
 * @returns {number}
 */
export function spineDifficulty(chain) {
  if (!chain || !Array.isArray(chain.spine)) return 0;
  return chain.spine.reduce((sum, area) => sum + areaDifficulty(area), 0);
}

/**
 * The Spine score a Level must reach: the first generated Level (Level 2)
 * starts at START_DIFFICULTY and each next Level demands LEVEL_RAMP more.
 * @param {number} levelIndex zero-based index into the Level list
 * @returns {number}
 */
export function requiredSpineScore(levelIndex) {
  return START_DIFFICULTY + LEVEL_RAMP * (levelIndex - 1);
}

/**
 * CHECK_SOLVABLE_WITH_OWNED_CARS. The Spine, and only the Spine, is
 * checked; Side Areas are ignored by construction - they never gate
 * progression. Walking the Spine Areas in order, each Area's required score
 * must be <= the score completable with the Cars owned *at that point*
 * (ownership grows as Spine Gates with a `gateReward` are solved).
 * @param {ScoredChain} chain
 * @param {number} ownedCars how many Car archetypes the player owns entering the Level
 * @returns {string[]}
 */
export function checkSolvableWithOwnedCars(chain, ownedCars) {
  if (!chain || !Array.isArray(chain.spine)) return ['chain: not a spine'];
  const errors = [];
  let owned = typeof ownedCars === 'number' && ownedCars >= 0 ? Math.floor(ownedCars) : 0;
  chain.spine.forEach((area, i) => {
    const required = areaDifficulty(area);
    const reachable = ceilingForOwnedCars(owned);
    if (required > reachable) {
      errors.push(`spine area ${i}: requires score ${required}, owned cars reach ${reachable}`);
    }
    if (area && typeof area.gateReward === 'string' && owned < 3) owned += 1;
  });
  return errors;
}

/**
 * CHECK_GATE_VISIBLE_FROM_SPAWN. From each Area's playerSpawn, the Area's
 * Gate and Puzzle target must be within a clear sightline: no prop closer
 * than PROP_OCCLUDER_RADIUS to the segment between spawn and target. Checks
 * every Area (Spine and Side); solvability is Spine-only, visibility is
 * per-Area.
 * @param {ScoredChain} chain
 * @returns {string[]}
 */
export function checkGateVisibleFromSpawn(chain) {
  const errors = [];
  if (!chain || typeof chain !== 'object') return ['chain: not an object'];
  chainAreas(chain).forEach((area, i) => {
    const config = area?.config;
    const spawn = config?.playerSpawn;
    const gate = config?.gate;
    const target = config?.puzzleTarget;
    if (!spawn || typeof spawn.x !== 'number' || typeof spawn.z !== 'number') return;
    if (gate && Number.isFinite(gate.x1)) {
      const mid = { x: (gate.x1 + gate.x2) / 2, z: (gate.z1 + gate.z2) / 2 };
      if (!sightlineClear(spawn, mid, area)) errors.push(`area ${i}: gate not visible from spawn`);
    }
    if (target && typeof target.x === 'number') {
      if (!sightlineClear(spawn, target, area)) errors.push(`area ${i}: puzzle target not visible from spawn`);
    }
  });
  return errors;
}

function sightlineClear(from, to, area) {
  const props = area?.layout?.props;
  if (!Array.isArray(props)) return true;
  for (const prop of props) {
    if (typeof prop?.x !== 'number' || typeof prop?.z !== 'number') continue;
    if (near(prop, from) || near(prop, to)) continue; // endpoints themselves never occlude
    if (segmentCircleDistance(from, to, prop) < PROP_OCCLUDER_RADIUS) return false;
  }
  return true;
}

function near(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z) < 0.5;
}

/** Shortest distance from the segment a-b to point p. */
function segmentCircleDistance(a, b, p) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq));
  return Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z);
}

/**
 * CHECK_BUDGET_COMPLIANT. Props come only from the Kenney kit vocabulary;
 * each Area stays at roughly the street bounds scale; the draw-call budget
 * (few reused GLB names, modest count) is respected.
 * @param {ScoredChain} chain
 * @returns {string[]}
 */
export function checkBudgetCompliant(chain) {
  const errors = [];
  if (!chain || typeof chain !== 'object') return ['chain: not an object'];
  chainAreas(chain).forEach((area, i) => {
    const layout = area?.layout;
    if (!layout || typeof layout !== 'object') return;
    const b = layout.bounds;
    if (b && typeof b === 'object' && Number.isFinite(b.minX)) {
      if (b.maxX - b.minX > MAX_BOUNDS_SPAN || b.maxZ - b.minZ > MAX_BOUNDS_SPAN) {
        errors.push(`area ${i}: bounds exceed scale`);
      }
    }
    const props = Array.isArray(layout.props) ? layout.props : [];
    const unknown = props.filter((p) => typeof p?.name !== 'string' || !KIT_VOCABULARY.has(p.name));
    for (const p of unknown) errors.push(`area ${i}: prop ${p?.name} not in kit vocabulary`);
    const uniqueNames = new Set(props.map((p) => p?.name).filter((n) => typeof n === 'string'));
    if (uniqueNames.size > MAX_UNIQUE_PROPS || props.length > MAX_TOTAL_PROPS) {
      errors.push(`area ${i}: prop budget exceeded`);
    }
  });
  return errors;
}

/**
 * CHECK_ESCALATING_MOVEMENT. The Spine total score must exceed the previous
 * Level's Spine total by LEVEL_RAMP; no requirement type repeats until
 * every type in the tier has been used; no puzzle exceeds
 * MAX_TARGETS_PER_PUZZLE hits.
 * @param {ScoredChain} chain
 * @param {{ previousTotal?: number }} [options] previous Level's Spine total (default 0)
 * @returns {string[]}
 */
export function checkEscalatingMovement(chain, options = {}) {
  const errors = [];
  if (!chain || !Array.isArray(chain.spine)) return ['chain: not a spine'];
  const previousTotal = typeof options.previousTotal === 'number' ? options.previousTotal : 0;
  const total = spineDifficulty(chain);
  const required = previousTotal + LEVEL_RAMP;
  if (total < required) {
    errors.push(`level: spine total ${total} below required ${required}`);
  }
  // A type may only repeat once every type in the current tier has been
  // used: track the tier's distinct types; when the tier completes (all
  // types seen), the tracker resets and the cycle may begin again.
  const TIER_TYPES = Object.keys(REQUIREMENT_SCORE);
  const seen = new Set();
  for (const area of chain.spine) {
    for (const type of getRequirements(area)) {
      if (!TIER_TYPES.includes(type)) continue;
      if (seen.has(type)) {
        errors.push('level: requirement type repeats within tier');
        continue;
      }
      seen.add(type);
      if (seen.size === TIER_TYPES.length) seen.clear();
    }
  }
  chainAreas(chain).forEach((area, i) => {
    const hits = area?.config?.puzzleTarget?.hitsNeeded;
    if (typeof hits === 'number' && hits > MAX_TARGETS_PER_PUZZLE) {
      errors.push(`area ${i}: hitsNeeded ${hits} exceeds max ${MAX_TARGETS_PER_PUZZLE}`);
    }
  });
  return errors;
}

/**
 * All four guarantees at once, named so a failing Level says which check
 * failed. CHECK_SOLVABLE_WITH_OWNED_CARS walks the Spine only.
 * @param {ScoredChain} chain
 * @param {{ ownedCars?: number, previousTotal?: number }} [options]
 * @returns {string[]}
 */
export function checkLevel(chain, options = {}) {
  return [
    ...checkSolvableWithOwnedCars(chain, options.ownedCars ?? 0).map((e) => `CHECK_SOLVABLE_WITH_OWNED_CARS: ${e}`),
    ...checkGateVisibleFromSpawn(chain).map((e) => `CHECK_GATE_VISIBLE_FROM_SPAWN: ${e}`),
    ...checkBudgetCompliant(chain).map((e) => `CHECK_BUDGET_COMPLIANT: ${e}`),
    ...checkEscalatingMovement(chain, { previousTotal: options.previousTotal }).map(
      (e) => `CHECK_ESCALATING_MOVEMENT: ${e}`
    ),
  ];
}
