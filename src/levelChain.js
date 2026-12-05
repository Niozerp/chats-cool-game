// Logic layer: Spine traversal - the Gate handoff between Areas (ticket
// #20). Pure, no three.js. A Level's Spine is a linear chain of Areas joined
// by Gates; the chain state holds one PuzzleState per Spine Area and which
// Area the player is in. This module decides which Areas are reachable,
// resolves one body movement against closed Gates and the reachable region,
// and reports puzzle hits back to the shell. Solved Gates never re-lock, so
// every Area behind the player stays open for backtracking.

import { createPuzzleState, registerHit, applyGate, objectiveText } from './puzzle.js';

/**
 * @typedef {{ areaIndex: number, puzzles: import('./puzzle.js').PuzzleState[] }} ChainState
 *   areaIndex is the Spine Area the player is in (0-based). Stepping into
 *   the Side Area does not change it: the Spine position is what the HUD,
 *   the Car search and respawns key off.
 */

/**
 * A fresh run of a Level: in the first Spine Area, every Gate closed.
 * @param {import('./levels.js').LevelConfig} config
 * @returns {ChainState}
 */
export function createChainState(config) {
  return { areaIndex: 0, puzzles: config.spine.map(() => createPuzzleState()) };
}

/**
 * The Areas the player may currently stand in: the Spine up to the first
 * closed Gate (walked in order - a Gate solved ahead of its predecessor
 * opens nothing), plus the Side Area, which is always open and never
 * required.
 * @param {ChainState} chain
 * @param {import('./levels.js').LevelConfig} config
 * @returns {{ spine: import('./puzzle.js').AreaConfig[], side: import('./puzzle.js').SideAreaConfig | null }}
 */
export function reachableAreas(chain, config) {
  let count = 1;
  while (count < config.spine.length && chain.puzzles[count - 1].solved) count += 1;
  return { spine: config.spine.slice(0, count), side: config.sideArea ?? null };
}

/**
 * Resolve one movement of a body through the chain. Every closed Gate on a
 * reachable Area stops the body just short of the crossing (applyGate); the
 * body is then kept inside the reachable Areas, pulled to the nearest one's
 * edge if it stepped outside them. A body that ends up in a Spine Area
 * makes that the current one (chain.areaIndex), which is how solving a Gate
 * hands the player into the next Area and how walking back returns them.
 * @param {ChainState} chain mutated: areaIndex follows the body
 * @param {import('./levels.js').LevelConfig} config
 * @returns {{ x: number, z: number, blocked: boolean }}
 */
export function resolveChainMove(chain, config, fromX, fromZ, toX, toZ) {
  const { spine, side } = reachableAreas(chain, config);
  let x = toX;
  let z = toZ;
  let blocked = false;
  spine.forEach((area, i) => {
    if (chain.puzzles[i].solved) return;
    const r = applyGate(area.gate, false, fromX, fromZ, x, z);
    if (r.blocked) {
      x = r.x;
      z = r.z;
      blocked = true;
    }
  });
  const clamped = clampToRegion(x, z, side ? [...spine, side] : spine);
  if (clamped.clamped) {
    x = clamped.x;
    z = clamped.z;
    blocked = true;
  }
  const index = spine.findIndex((a) => inside(a.bounds, x, z));
  if (index !== -1) chain.areaIndex = index;
  return { x, z, blocked };
}

/**
 * Record a projectile hit against whichever Spine Area's puzzle target it
 * landed on, or null when the target is not a Spine puzzle target (an
 * optional fence, say). `finished` is true on the tick the Level completes:
 * every Spine Gate is now solved.
 * @param {ChainState} chain
 * @param {import('./levels.js').LevelConfig} config
 * @param {{ x: number, z: number }} target
 * @returns {{ areaIndex: number, solved: boolean, finished: boolean } | null}
 */
export function registerChainHit(chain, config, target) {
  const areaIndex = config.spine.findIndex((a) => a.puzzleTarget === target);
  if (areaIndex === -1) return null;
  const solved = registerHit(chain.puzzles[areaIndex], target);
  return { areaIndex, solved, finished: solved && chainFinished(chain) };
}

/**
 * True once every Spine Gate is solved - the Level is complete. Side Areas
 * hold no Gate, so the Spine alone finishes the Level.
 * @param {ChainState} chain
 */
export function chainFinished(chain) {
  return chain.puzzles.every((p) => p.solved);
}

/**
 * The HUD objective for the current Spine Area. A single-Area Level reads
 * exactly as it always has; a chain prefixes which Area the player is in,
 * so handing through a Gate (or walking back) is visible on the HUD.
 * @param {ChainState} chain
 * @param {import('./levels.js').LevelConfig} config
 * @param {boolean} [foundCar]
 * @returns {string}
 */
export function chainObjectiveText(chain, config, foundCar = true) {
  const area = config.spine[chain.areaIndex];
  const text = objectiveText(chain.puzzles[chain.areaIndex], area.puzzleTarget, foundCar);
  return config.spine.length > 1 ? `Area ${chain.areaIndex + 1}/${config.spine.length}: ${text}` : text;
}

/**
 * A closed Gate is a barrier to shots as well as bodies: shots that cross
 * one, or that leave the reachable Areas, die this tick. prev holds each
 * shot's position before this tick's step (same order); a missing entry
 * means the shot was fired this tick, so only its endpoint is checked.
 * @param {ChainState} chain
 * @param {import('./levels.js').LevelConfig} config
 * @param {{ x: number, z: number }[]} shots
 * @param {{ x: number, z: number }[]} prev
 * @returns {{ x: number, z: number }[]} the survivors, in order
 */
export function blockShots(chain, config, shots, prev) {
  const { spine, side } = reachableAreas(chain, config);
  const region = side ? [...spine, side] : spine;
  return shots.filter((s, i) => {
    const p = prev[i] ?? s;
    for (let k = 0; k < spine.length; k += 1) {
      if (!chain.puzzles[k].solved && applyGate(spine[k].gate, false, p.x, p.z, s.x, s.z).blocked) return false;
    }
    return region.some((a) => inside(a.bounds, s.x, s.z));
  });
}

// Keep a point inside the union of the given Areas: untouched when it is
// already in one, otherwise pulled to the nearest edge of the nearest one.
function clampToRegion(x, z, areas) {
  if (areas.some((a) => inside(a.bounds, x, z))) return { x, z, clamped: false };
  let best = null;
  for (const a of areas) {
    const b = a.bounds;
    const cx = Math.min(Math.max(x, b.minX), b.maxX);
    const cz = Math.min(Math.max(z, b.minZ), b.maxZ);
    const d = (cx - x) ** 2 + (cz - z) ** 2;
    if (!best || d < best.d) best = { x: cx, z: cz, d };
  }
  return best ? { x: best.x, z: best.z, clamped: true } : { x, z, clamped: false };
}

function inside(b, x, z) {
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}
