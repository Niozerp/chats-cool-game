// Logic layer: reticle math (ticket #33). Pure and headless. The reticle
// sits at a fixed distance along the fire direction; the highlight preview
// checks whether that whole ray segment would connect with a target using
// the same circular hit rule as gun.js detectHits.

import { HIT_RADIUS } from './gun.js';

/** How far ahead of the muzzle the reticle is projected, in meters. */
export const RETICLE_DISTANCE = 18;

/**
 * World point on the aim ray, dist meters from the origin.
 * @param {{ x: number, z: number }} origin
 * @param {number} yaw world-space yaw (rad); direction = (sin, cos)
 * @param {number} [dist]
 * @returns {{ x: number, z: number }}
 */
export function reticleWorldPoint(origin, yaw, dist = RETICLE_DISTANCE) {
  return { x: origin.x + Math.sin(yaw) * dist, z: origin.z + Math.cos(yaw) * dist };
}

/**
 * Whether any target sits within radius of the ray segment
 * origin -> origin + direction * dist (perpendicular distance check along
 * the whole segment, not just at its end).
 * @param {{ x: number, z: number }} origin
 * @param {number} yaw
 * @param {{ x: number, z: number }[]} targets
 * @param {number} [dist]
 * @param {number} [radius]
 * @returns {boolean}
 */
export function rayTargetHit(origin, yaw, targets, dist = RETICLE_DISTANCE, radius = HIT_RADIUS) {
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  for (const t of targets) {
    const rx = t.x - origin.x;
    const rz = t.z - origin.z;
    const along = rx * dx + rz * dz;
    if (along < 0 || along > dist) continue;
    const perp = Math.hypot(rx - dx * along, rz - dz * along);
    if (perp <= radius) return true;
  }
  return false;
}
