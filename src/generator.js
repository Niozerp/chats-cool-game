// Logic layer: the seeded Generator (ticket #22). Pure, no three.js and no
// DOM. generateLevel(seed, levelIndex, ownedCars) -> a chain-shaped Level
// ({ id, title, spine, sideArea: null }) built only from kit vocabulary at
// the street bounds scale. Deterministic: every number comes from a seeded
// RNG derived from (seed, levelIndex, attempt) - the seeded source is the
// only source of randomness anywhere in the generation path.
// A candidate is checked against all four guarantees; a failing candidate is
// re-rolled from a seed-derived sub-seed with bounded retries, and exhausted
// retries raise a loud GenerationError (never a silent fallback).
//
// Layout: the world is a street strip along z; each Spine Area is one chunk
// (20 x 40 m, the street bounds scale) whose road runs along z per the
// existing convention. Spawns, puzzle target and Gate sit on the chunk's
// centerline; dressed props stay in the side lanes (|x| >= 5) so every
// spawn-to-gate/target sightline is clear by construction.
//
// Difficulty: requirement types are emitted in tier order
// (standing-shot -> timing -> drift-precision, then the tier repeats) so no
// type repeats before its tier completes, and the Spine total exactly meets
// requiredSpineScore(levelIndex) - extra difficulty never comes from
// hits-padding beyond the absorbing remainder. Every Area scores at most
// CEILING_ON_FOOT, so the Spine is solvable on foot; the final Gate grants
// a Car archetype exactly when the next Level's requirement exceeds the
// current Ceiling.

import {
  REQUIREMENT_SCORE,
  requiredSpineScore,
  ceilingForOwnedCars,
  checkLevel,
  spineDifficulty,
  MAX_HITS_PER_TYPE,
  ARCHETYPE_ORDER,
} from './generationRules.js';
import { storyForLevel } from './story.js';
import { PUZZLE_KINDS, TIMED_WINDOW_SECONDS } from './puzzleTypes.js';

/** Bounded retries before generation fails loudly (never a silent fallback). */
export const MAX_GENERATION_ATTEMPTS = 8;

/** The world seed the shipped game flow generates from (persistence and a
 * seed UI are later tickets; one deterministic world ships for now). */
export const DEFAULT_WORLD_SEED = 'blink-world-v1';

/** Named generation failure: exhausted retries surface as this, loud. */
export class GenerationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GenerationError';
  }
}

/**
 * @typedef {import('./generationRules.js').RequirementType} RequirementType
 * @typedef {import('./generationRules.js').CarArchetype} CarArchetype
 * @typedef {import('./generationRules.js').ScoredArea} ScoredArea
 * @typedef {import('./levels.js').Level & { spine: ScoredArea[], sideArea: ScoredArea|null }} GeneratedLevel
 */

// ---- seeded RNG (xmur3 string hash -> mulberry32 stream) ----

function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The RNG stream for one generation attempt: a sub-seed derived from the
 * world seed, the Level index and the retry attempt. */
function rngFor(seed, levelIndex, attempt) {
  const seedHash = xmur3(String(seed));
  return mulberry32((seedHash() ^ Math.imul(levelIndex + 1, 0x9e3779b9) ^ Math.imul(attempt + 1, 0x85ebca6b)) >>> 0);
}

/** Uniform integer in [0, n). */
function rngInt(rng, n) {
  return Math.floor(rng() * n);
}

// ---- layout vocabulary (kit names only, per generationRules.KIT_VOCABULARY) ----

const LANDMARK_NAMES = ['tree-pine', 'tree-large', 'lightPostModern', 'bench', 'planter', 'barrel'];
const DRESSING_NAMES = ['fence', 'tree-small', 'bench-short'];
const ROAD_TILE = 'roadStraight';
const TIER = ['standing-shot', 'timing', 'drift-precision'];

// Chunk geometry: 20 x 40 m street-scale chunks butted along z, road on the
// centerline, spawns/target/Gate on the centerline, props in the side lanes.
const CHUNK_WIDTH = 20;
const CHUNK_LENGTH = 40;
const LANE_INNER = 5; // props never closer to the centerline than this
const LANE_OUTER = 9;

/**
 * One Spine Area: a dressed street chunk with its own puzzle and Gate at
 * the far seam. `side` picks the lane, `rng` dresses it.
 * @returns {ScoredArea}
 */
function buildPuzzleSpec(rng, chunkIndex, z0, zFar, biome) {
  const kind = PUZZLE_KINDS[(chunkIndex + rngInt(rng, PUZZLE_KINDS.length)) % PUZZLE_KINDS.length];
  if (kind === 'sequence') {
    return {
      kind,
      nodes: [
        { x: -4, z: z0 + 16, label: '1', color: 0xff4455 },
        { x: 4, z: z0 + 23, label: '2', color: 0xffcc22 },
        { x: 0, z: zFar, label: '3', color: 0x33ddff },
      ],
    };
  }
  if (kind === 'timed-switches') {
    return {
      kind,
      timeLimit: TIMED_WINDOW_SECONDS,
      nodes: [
        { x: -4.5, z: z0 + 16, label: 'A', color: 0xff9922 },
        { x: 4.5, z: zFar, label: 'B', color: 0x33ff88 },
      ],
    };
  }
  if (kind === 'ramp-jump') {
    const ramp = { x: 0, z: z0 + 17, width: 5, length: 8, height: 2.2, dirZ: 1, asset: 'roadRamp' };
    return {
      kind,
      ramp,
      jumpRing: { x: 0, y: 2.6, z: z0 + 24 },
      nodes: [{ x: 0, z: zFar + 2, label: '★', color: 0xffdd33 }],
    };
  }
  if (kind === 'breakable-barrier') {
    return {
      kind,
      crates: [
        { x: -2.2, z: zFar - 3.5 },
        { x: 0, z: zFar - 3.5 },
        { x: 2.2, z: zFar - 3.5 },
      ],
      nodes: [{ x: 0, z: zFar + 1, label: '!', color: 0xff44aa }],
    };
  }
  // food-delivery
  const foodLabels = { burger: 'Burger', pizza: 'Pizza', 'donut-sprinkles': 'Donut', 'cake-birthday': 'Birthday Cake' };
  const asset = biome.foodPickup ?? 'burger';
  return {
    kind: 'food-delivery',
    pickup: { x: -3.5, z: z0 + 15, asset, label: foodLabels[asset] ?? 'Snack' },
    dropZone: { x: 3.5, z: zFar },
    nodes: [],
  };
}

function buildSpineArea(rng, chunkIndex, requirementType, hitsNeeded, biome, spineLength = 1, sideBranch = null) {
  const z0 = chunkIndex * CHUNK_LENGTH;
  const zFar = z0 + 30;
  const landmarkPool = biome?.landmarks ?? LANDMARK_NAMES;
  const dressingPool = biome?.dressing ?? DRESSING_NAMES;
  const borderAsset = biome?.borderAsset ?? 'fence';
  const borderAlt = biome?.borderAlt ?? borderAsset;
  const borderStep = biome?.borderStep ?? 4;
  const borderScale = biome?.borderScale ?? 1;
  const skylineX = biome?.skylineOffset ?? 16.8;
  const props = [];

  const isBranchOpening = (lane, z) =>
    sideBranch && sideBranch.chunkIndex === chunkIndex && sideBranch.side === lane && z >= z0 + 1 && z <= z0 + 19;

  // 1. Outer skyline row on both sides (natural corridor walls facing the road)
  for (const lane of [-1, 1]) {
    const rotY = lane === -1 ? Math.PI / 2 : -Math.PI / 2;
    for (const dz of [5, 15, 25, 35]) {
      const z = z0 + dz;
      if (isBranchOpening(lane, z)) continue;
      const name = landmarkPool[rngInt(rng, landmarkPool.length)];
      props.push({ name, x: lane * skylineX, z, rotY });
    }
  }

  // 2. Continuous zero-gap perimeter border right along both playable edges (|x| = 10.2)
  for (const lane of [-1, 1]) {
    let idx = 0;
    for (let dz = 2; dz <= CHUNK_LENGTH - 1; dz += borderStep, idx++) {
      const z = z0 + dz;
      if (isBranchOpening(lane, z)) continue;
      const name = idx % 2 === 0 ? borderAsset : borderAlt;
      props.push({ name, x: lane * 10.2, z, rotY: Math.PI / 2, ...(borderScale !== 1 ? { scale: borderScale } : {}) });
    }
  }

  // 3. Curbside dressing cleanly outside the 12m road (|x| = 8.4) and clear of carSpawn (x=4, z=z0+6)
  for (const lane of [-1, 1]) {
    for (const dz of [6, 14, 22, 30, 36]) {
      const z = z0 + dz;
      if (isBranchOpening(lane, z)) continue;
      const name = dressingPool[rngInt(rng, dressingPool.length)];
      props.push({ name, x: lane * 8.4, z, rotY: lane === -1 ? Math.PI / 2 : -Math.PI / 2 });
    }
  }

  // 4. Solid natural cul-de-sac cap behind spawn on the first chunk
  if (chunkIndex === 0) {
    let idx = 0;
    for (let x = -10; x <= 10; x += borderStep, idx++) {
      const name = idx % 2 === 0 ? borderAsset : borderAlt;
      props.push({ name, x, z: z0 - 1.5, ...(borderScale !== 1 ? { scale: borderScale } : {}) });
    }
    for (const x of [-11, -5.5, 5.5, 11]) {
      props.push({ name: dressingPool[rngInt(rng, dressingPool.length)], x, z: z0 - 4.5 });
    }
    props.push({ name: landmarkPool[0], x: -13, z: z0 - 11, rotY: 0 });
    props.push({ name: landmarkPool[Math.min(1, landmarkPool.length - 1)], x: 0, z: z0 - 11, rotY: 0 });
    props.push({ name: landmarkPool[landmarkPool.length - 1], x: 13, z: z0 - 11, rotY: 0 });
  }

  // 5. Solid destination backdrop beyond the final gate (seals the far horizon)
  if (chunkIndex === spineLength - 1) {
    for (const x of [-12, -7.5, -3.5, 3.5, 7.5, 12]) {
      props.push({ name: dressingPool[rngInt(rng, dressingPool.length)], x, z: z0 + CHUNK_LENGTH + 4 });
    }
    props.push({ name: landmarkPool[0], x: -13, z: z0 + CHUNK_LENGTH + 11, rotY: Math.PI });
    props.push({ name: landmarkPool[Math.min(1, landmarkPool.length - 1)], x: 0, z: z0 + CHUNK_LENGTH + 11, rotY: Math.PI });
    props.push({ name: landmarkPool[landmarkPool.length - 1], x: 13, z: z0 + CHUNK_LENGTH + 11, rotY: Math.PI });
  }

  const targets = [
    { name: 'target-large', x: -6, z: z0 + 10 + rngInt(rng, 20) },
    { name: 'target-large', x: 6, z: z0 + 10 + rngInt(rng, 20) },
  ];
  const areaConfig = {
    playerSpawn: { x: 0, z: z0 + 4 },
    carSpawn: { x: 4, z: z0 + 6 },
    puzzleTarget: { x: 0, z: zFar, hitsNeeded },
    gate: { x1: -CHUNK_WIDTH / 2, z1: z0 + CHUNK_LENGTH, x2: CHUNK_WIDTH / 2, z2: z0 + CHUNK_LENGTH },
  };
  const puzzleSpec = buildPuzzleSpec(rng, chunkIndex, z0, zFar, biome ?? { foodPickup: 'burger' });
  const ramps = puzzleSpec.ramp ? [puzzleSpec.ramp] : [];
  return {
    config: areaConfig,
    puzzleSpec,
    ramps,
    layout: {
      bounds: { minX: -CHUNK_WIDTH / 2, maxX: CHUNK_WIDTH / 2, minZ: z0, maxZ: z0 + CHUNK_LENGTH },
      roadTile: biome?.roadTile ?? ROAD_TILE,
      props,
      targets,
      areaConfig,
    },
    requirements: [requirementType],
  };
}

/**
 * Distribute the ramp remainder (a multiple of 0.5 score) as extra hits on
 * the non-drift Areas - one hit is half a point, capped so no Area's score
 * passes CEILING_ON_FOOT (standing-shot caps at 5 hits, timing at 3).
 * @param {RequirementType[]} types the Spine's requirement types in order
 * @param {number} remainder leftover score after the tier weights
 * @returns {number[]} hitsNeeded per Area, same order as `types`
 */
function hitsPerArea(types, remainder) {
  const hits = types.map(() => 1);
  let halfPoints = Math.round(remainder * 2);
  for (let i = 0; i < types.length && halfPoints > 0; i++) {
    const cap = MAX_HITS_PER_TYPE[types[i]];
    const add = Math.min(cap - hits[i], halfPoints);
    if (add > 0) {
      hits[i] += add;
      halfPoints -= add;
    }
  }
  return hits;
}

/**
 * One bonus Side Area: a dressed street chunk branching perpendicular on x
 * off a Spine chunk (its road runs along x, `roadAxis: 'x'`, mirroring the
 * hand-authored chainSideLayout pattern in levelLayouts.js). Bonus content
 * only, per ticket #24: a couple of bonus targets and a small optional
 * puzzle at the far end. Never a required Gate and never a
 * progression-critical Car: no `gateReward`, tiny hitsNeeded, no scored
 * movement requirement (the `gate` segment stays only because the shared
 * AreaConfig schema requires one - the shell never renders or blocks it,
 * so the Area plays gate-free), and CHECK_SOLVABLE_WITH_OWNED_CARS walks
 * the Spine only, so the Spine alone stays completable.
 * @param {() => number} rng
 * @param {number} spineLength
 * @returns {ScoredArea}
 */
function buildSideArea(rng, chunkIndex, side, biome) {
  const z0 = chunkIndex * CHUNK_LENGTH;
  const zMid = z0 + 10;
  const xInner = 10; // the Spine strip spans x in [-10, 10]; the branch starts at its edge
  const xOuter = 34;
  const landmarkPool = biome?.landmarks ?? LANDMARK_NAMES;
  const dressingPool = biome?.dressing ?? DRESSING_NAMES;
  const borderAsset = biome?.borderAsset ?? 'fence';
  const borderAlt = biome?.borderAlt ?? borderAsset;
  const borderStep = biome?.borderStep ?? 4;
  const borderScale = biome?.borderScale ?? 1;
  const skylineOffset = biome?.skylineOffset ?? 16.8;
  const props = [];

  // Outer skyline walls along north & south edges of the side branch
  for (const lane of [-1, 1]) {
    const rotY = lane === -1 ? 0 : Math.PI;
    for (const dx of [5, 14, 23]) {
      props.push({ name: landmarkPool[rngInt(rng, landmarkPool.length)], x: side * (xInner + dx), z: zMid + lane * skylineOffset, rotY });
    }
    // Zero-gap continuous border along the playable edges
    let idx = 0;
    for (let dx = 2; dx <= 24; dx += borderStep, idx++) {
      const name = idx % 2 === 0 ? borderAsset : borderAlt;
      props.push({ name, x: side * (xInner + dx), z: zMid + lane * 10.2, ...(borderScale !== 1 ? { scale: borderScale } : {}) });
    }
    // Curbside dressing cleanly outside the 12m road
    for (const dx of [6, 15, 22]) {
      props.push({ name: dressingPool[rngInt(rng, dressingPool.length)], x: side * (xInner + dx), z: zMid + lane * 8.4 });
    }
  }
  // Solid dead-end cap at the far end of the branch
  let idx = 0;
  for (let dz = -10; dz <= 10; dz += borderStep, idx++) {
    const name = idx % 2 === 0 ? borderAsset : borderAlt;
    props.push({ name, x: side * (xOuter + 1.5), z: zMid + dz, rotY: Math.PI / 2, ...(borderScale !== 1 ? { scale: borderScale } : {}) });
  }
  props.push({ name: landmarkPool[0], x: side * (xOuter + 9), z: zMid - 10, rotY: side === 1 ? -Math.PI / 2 : Math.PI / 2 });
  props.push({ name: landmarkPool[Math.min(1, landmarkPool.length - 1)], x: side * (xOuter + 9), z: zMid, rotY: side === 1 ? -Math.PI / 2 : Math.PI / 2 });
  props.push({ name: landmarkPool[landmarkPool.length - 1], x: side * (xOuter + 9), z: zMid + 10, rotY: side === 1 ? -Math.PI / 2 : Math.PI / 2 });

  const areaConfig = {
    playerSpawn: { x: side * (xInner + 4), z: zMid },
    carSpawn: { x: side * (xInner + 6), z: zMid - 4 },
    puzzleTarget: { x: side * (xOuter - 4), z: zMid, hitsNeeded: 1 + rngInt(rng, 2) },
    gate: { x1: side * (xOuter - 4), z1: zMid - 4, x2: side * (xOuter - 4), z2: zMid + 4 },
  };
  return {
    config: areaConfig,
    layout: {
      bounds: {
        minX: side === 1 ? xInner : -xOuter,
        maxX: side === 1 ? xOuter : -xInner,
        minZ: z0,
        maxZ: z0 + 20,
      },
      roadTile: biome?.roadTile ?? ROAD_TILE,
      roadAxis: 'x',
      props,
      targets: [
        { name: 'target-large', x: side * (xInner + 10), z: zMid + 4 },
        { name: 'target-large', x: side * (xOuter - 8), z: zMid - 4 },
      ],
      areaConfig,
    },
    // Bonus content only (ticket #24): no scored movement requirement -
    // difficulty annotations are for progression Areas, the Side Area is
    // an unscored optional detour.
    requirements: [],
  };
}

/**
 * Build one candidate Level for (seed, levelIndex, ownedCars) from the
 * attempt's RNG stream. The Spine total exactly meets the Level's required
 * score: tier-order requirement weights first, the 0.5-step remainder
 * absorbed as extra hits on standing/timing Areas.
 * @returns {GeneratedLevel}
 */
function buildCandidate(rng, levelIndex, ownedCars, seed) {
  const story = storyForLevel(levelIndex, seed);
  const required = requiredSpineScore(levelIndex);
  const types = [];
  let weightSum = 0;
  for (let i = 0; weightSum + REQUIREMENT_SCORE[TIER[i % 3]] <= required; i++) {
    const type = TIER[i % 3];
    types.push(type);
    weightSum += REQUIREMENT_SCORE[type];
  }
  const hits = hitsPerArea(types, required - weightSum);
  const sideBranch = types.length > 0 ? { chunkIndex: rngInt(rng, types.length), side: rngInt(rng, 2) === 0 ? 1 : -1 } : null;
  const spine = types.map((type, i) => buildSpineArea(rng, i, type, hits[i], story.biome, types.length, sideBranch));

  // Gate-driven unlocks: when the next Level's requirement exceeds the
  // Ceiling the player can currently complete, this Spine's final Gate
  // rewards the next Car archetype in the closed three-archetype set.
  const needsCar = requiredSpineScore(levelIndex + 1) > ceilingForOwnedCars(ownedCars);
  if (needsCar && spine.length > 0) {
    spine[spine.length - 1].gateReward = ARCHETYPE_ORDER[ownedCars % ARCHETYPE_ORDER.length];
  }
  return {
    id: `level-${levelIndex + 1}`,
    title: story.title,
    story,
    spine,
    sideArea: sideBranch ? buildSideArea(rng, sideBranch.chunkIndex, sideBranch.side, story.biome) : null,
  };
}

/**
 * Generate a Spine-only Level: pure function of seed, levelIndex and
 * ownedCars. Deterministic; a failing candidate re-rolls from a seed-derived
 * sub-seed with bounded retries; exhausted retries raise a loud
 * GenerationError carrying the last check errors.
 * @param {string|number} seed the world seed
 * @param {number} levelIndex zero-based index into the Level list (>= 1: Level 1 stays hand-authored)
 * @param {number} ownedCars how many Car archetypes the player owns entering the Level
 * @param {{ failureProbe?: (level: GeneratedLevel) => string[] }} [options]
 *   failureProbe: test hook - it is ANDed with the shipping checkLevel gate
 *   (its errors reject the candidate on top of the real checks), so
 *   forced-fail scenarios still exercise the shipping validation path.
 * @returns {GeneratedLevel}
 */
export function generateLevel(seed, levelIndex, ownedCars, options = {}) {
  // The ramp compares against the ACTUAL previous Level's Spine total
  // (deterministically regenerated), not the required one - Level 1 has no
  // previous Spine, so its baseline is 0.
  const previousTotal =
    levelIndex > 1 ? spineDifficulty(generateLevel(seed, levelIndex - 1, ownedCars)) : 0;
  const shippingGate = (level) => checkLevel(level, { ownedCars, previousTotal });
  const gate = options.failureProbe
    ? (level) => [...options.failureProbe(level), ...shippingGate(level)]
    : shippingGate;
  let lastErrors = ['generation: no candidate was built'];
  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
    const rng = rngFor(seed, levelIndex, attempt);
    const candidate = buildCandidate(rng, levelIndex, ownedCars, seed);
    lastErrors = gate(candidate);
    if (Array.isArray(lastErrors) && lastErrors.length === 0) return candidate;
  }
  throw new GenerationError(
    `generation failed for seed "${seed}" level ${levelIndex} after ${MAX_GENERATION_ATTEMPTS} attempts: ${lastErrors.join('; ')}`
  );
}
