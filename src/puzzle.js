// Logic layer: gate puzzle and objective flow (ticket #5). Pure, no three.js.
// An Area config declares player/car spawns, the puzzle target (how many
// hits it needs) and the gate segment the puzzle opens. Validation returns
// named errors so bad configs fail loudly, and the render shell interprets
// the config rather than hand-coding the world.

import { REQUIREMENT_TYPES } from './proceduralRules.js';

/**
 * @typedef {{ x: number, z: number }} Spawn
 * @typedef {{ x: number, z: number, hitsNeeded: number }} PuzzleTarget
 * @typedef {{ x1: number, z1: number, x2: number, z2: number }} GateSegment
 * @typedef {{ minX: number, maxX: number, minZ: number, maxZ: number }} Bounds
 * @typedef {{ name: string, x: number, z: number, y?: number, rotY?: number, scale?: number }} Placement
 * @typedef {{
 *   playerSpawn: Spawn, carSpawn: Spawn, puzzleTarget: PuzzleTarget, gate: GateSegment,
 *   bounds: Bounds, road?: Placement[], props?: Placement[], targets?: Placement[],
 *   requirementType?: 'standing-shot' | 'timing' | 'drift-precision', targetCount?: number,
 * }} AreaConfig
 *   One Area of a Level: the Puzzle that opens its Gate, where the player and
 *   Car start, the box the shell clamps bodies to, and the static dressing
 *   (road tiles, props) plus optional shootable targets placed in that box.
 *   requirementType is the movement the Puzzle demands (Difficulty Score
 *   weight, docs/procedural-rules.md) and targetCount how many distinct
 *   targets it has; both default - standing shot, one target - so an Area
 *   that declares neither is the puzzle the game has always had.
 * @typedef {{ bounds: Bounds, road?: Placement[], props?: Placement[], targets?: Placement[] }} SideAreaConfig
 *   The optional bonus branch: dressing and targets only - no spawns, Puzzle
 *   or Gate, so it can never be required to finish the Spine.
 * @typedef {{ hits: number, solved: boolean }} PuzzleState
 */

/**
 * Validate an Area config. Returns an array of named error strings; an empty
 * array means the config is usable.
 * @param {AreaConfig} config
 * @returns {string[]}
 */
export function validateAreaConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object') return ['area config: config is not an object'];

  errors.push(...checkSpawn('playerSpawn', config.playerSpawn));
  errors.push(...checkSpawn('carSpawn', config.carSpawn));
  errors.push(...checkRequirement(config));

  const t = config.puzzleTarget;
  if (!t || typeof t !== 'object') {
    errors.push('puzzleTarget: missing');
  } else {
    if (typeof t.x !== 'number' || typeof t.z !== 'number') errors.push('puzzleTarget: x and z must be numbers');
    if (!Number.isInteger(t.hitsNeeded) || t.hitsNeeded < 1) errors.push('puzzleTarget: hitsNeeded must be a positive integer');
  }

  const g = config.gate;
  if (!g || typeof g !== 'object') {
    errors.push('gate: missing');
  } else {
    const coords = [g.x1, g.z1, g.x2, g.z2];
    if (coords.some((v) => typeof v !== 'number')) {
      errors.push('gate: x1, z1, x2 and z2 must be numbers');
    } else if (g.x1 === g.x2 && g.z1 === g.z2) {
      errors.push('gate: segment endpoints must differ');
    }
  }

  errors.push(...checkLayout(config));
  return errors;
}

/**
 * Validate a Side Area config: the Level's optional bonus branch. Same
 * layout rules as a Spine Area, but it has no spawns, Puzzle or Gate - a
 * Gate here would make an optional branch able to block progress.
 * @param {SideAreaConfig} config
 * @returns {string[]}
 */
export function validateSideAreaConfig(config) {
  if (!config || typeof config !== 'object') return ['side area: config is not an object'];
  const errors = [];
  if (config.gate !== undefined && config.gate !== null) errors.push('gate: a side area must not contain a gate');
  errors.push(...checkLayout(config));
  return errors;
}

// Shared layout checks: the bounds box is mandatory (the shell clamps bodies
// to it) and the three placement lists are optional arrays.
function checkLayout(config) {
  const errors = [];
  const b = config.bounds;
  let validBounds = false;
  if (b === undefined || b === null) {
    errors.push('bounds: missing');
  } else if (typeof b.minX !== 'number' || typeof b.maxX !== 'number' || typeof b.minZ !== 'number' || typeof b.maxZ !== 'number') {
    errors.push('bounds: minX, maxX, minZ and maxZ must be numbers');
  } else if (b.minX >= b.maxX || b.minZ >= b.maxZ) {
    errors.push('bounds: minX must be below maxX and minZ below maxZ');
  } else {
    validBounds = true;
  }
  // Props may dress the walls from outside (houses line the street beyond
  // the clamp); shootable targets must be reachable inside the box.
  for (const list of ['road', 'props', 'targets']) {
    const entries = config[list];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      errors.push(`${list}: must be an array`);
      continue;
    }
    entries.forEach((p, i) => {
      const where = `${list}[${i}]`;
      if (!p || typeof p !== 'object') { errors.push(`${where}: must be an object`); return; }
      if (typeof p.name !== 'string' || p.name === '') errors.push(`${where}: name must be a non-empty string`);
      if (typeof p.x !== 'number' || typeof p.z !== 'number') errors.push(`${where}: x and z must be numbers`);
      else if (list === 'targets' && validBounds && !inside(b, p.x, p.z)) errors.push(`${where}: must lie inside bounds`);
    });
  }
  return errors;
}

function inside(b, x, z) {
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

/** Do the two boxes share at least an edge? (the Side Area must touch the Spine) */
export function boundsTouch(a, b) {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minZ <= b.maxZ && b.minZ <= a.maxZ;
}

// Difficulty Score inputs (docs/procedural-rules.md). Both fields are
// optional; when present they must be well-formed or the score math would
// be reading garbage.
function checkRequirement(config) {
  const errors = [];
  if (config.requirementType !== undefined && config.requirementType !== null && !REQUIREMENT_TYPES.includes(config.requirementType)) {
    errors.push(`requirementType: must be one of ${REQUIREMENT_TYPES.join(', ')}`);
  }
  if (config.targetCount !== undefined && config.targetCount !== null && (!Number.isInteger(config.targetCount) || config.targetCount < 1)) {
    errors.push('targetCount: must be a positive integer');
  }
  return errors;
}

function checkSpawn(name, spawn) {
  if (!spawn || typeof spawn !== 'object') return [`${name}: missing`];
  if (typeof spawn.x !== 'number' || typeof spawn.z !== 'number') return [`${name}: x and z must be numbers`];
  return [];
}

/**
 * @returns {PuzzleState}
 */
export function createPuzzleState() {
  return { hits: 0, solved: false };
}

/**
 * Record one hit on the puzzle target. Hits accumulate; the puzzle solves
 * exactly when the count reaches the target's hitsNeeded.
 * @param {PuzzleState} state
 * @param {PuzzleTarget} target
 * @returns {boolean} true on the tick the puzzle becomes solved
 */
export function registerHit(state, target) {
  if (state.solved) return false;
  state.hits += 1;
  if (state.hits >= target.hitsNeeded) {
    state.solved = true;
    return true;
  }
  return false;
}

/**
 * Short objective text for the HUD, updated through the loop. foundCar is
 * true once the player is in or next to the car.
 * @param {PuzzleState} state
 * @param {PuzzleTarget} target
 * @param {boolean} [foundCar]
 * @returns {string}
 */
export function objectiveText(state, target, foundCar = true) {
  if (!state.solved) {
    if (!foundCar) return 'Find a car';
    if (state.hits === 0) return 'Hit the red target';
    return `Hit the red target ${state.hits}/${target.hitsNeeded}`;
  }
  return 'Reach the gate';
}

/**
 * A closed gate blocks movement: if the segment from (fromX, fromZ) to
 * (toX, toZ) crosses the gate segment, the mover is stopped just short of
 * the crossing point. An open gate (solved) never blocks.
 * @param {GateSegment} gate
 * @param {boolean} solved
 * @param {number} fromX
 * @param {number} fromZ
 * @param {number} toX
 * @param {number} toZ
 * @returns {{ x: number, z: number, blocked: boolean }}
 */
export function applyGate(gate, solved, fromX, fromZ, toX, toZ) {
  if (solved) return { x: toX, z: toZ, blocked: false };
  const hit = segmentIntersection(
    fromX, fromZ, toX, toZ,
    gate.x1, gate.z1, gate.x2, gate.z2
  );
  if (!hit) return { x: toX, z: toZ, blocked: false };
  // Stop 0.05m back along the movement so the body stays visibly outside.
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const t = Math.max(0, hit.t - 0.05 / Math.max(Math.hypot(dx, dz), 1e-6));
  return { x: fromX + dx * t, z: fromZ + dz * t, blocked: true };
}

function segmentIntersection(ax, az, bx, bz, cx, cz, dx, dz) {
  const rX = bx - ax;
  const rZ = bz - az;
  const sX = dx - cx;
  const sZ = dz - cz;
  const denom = rX * sZ - rZ * sX;
  if (denom === 0) return null; // parallel
  const t = ((cx - ax) * sZ - (cz - az) * sX) / denom;
  const u = ((cx - ax) * rZ - (cz - az) * rX) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u };
}
