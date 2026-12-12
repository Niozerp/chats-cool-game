// Logic layer: reticle math (ticket #33). Pure and headless. The reticle
// sits at a fixed distance along the fire direction; the highlight preview
// checks whether that whole ray segment would connect with a target using
// the same circular hit rule as gun.js detectHits.

import { HIT_RADIUS } from '../game/gun.js';
import { PLANET_RADIUS, localFrame, moveOnSphere, greatCircleDistance, tangentDirection } from '../game/sphere.js';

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

/**
 * Unit sphere position `dist` meters ahead of `originPos` along tangent `dir`.
 */
export function reticlePointOnSphere(originPos, dir, dist = RETICLE_DISTANCE, planetRadius = PLANET_RADIUS) {
  const frame = localFrame(originPos, dir);
  return moveOnSphere(
    frame.up,
    { x: frame.forward.x * dist, y: frame.forward.y * dist, z: frame.forward.z * dist },
    planetRadius,
  );
}

/**
 * Whether any spherical target lies within `radius` of the great-circle ray
 * segment from `originPos` along `dir` up to `dist` meters.
 */
export function rayTargetHitOnSphere(
  originPos,
  dir,
  targets,
  dist = RETICLE_DISTANCE,
  radius = HIT_RADIUS,
  planetRadius = PLANET_RADIUS,
) {
  const frame = localFrame(originPos, dir);
  for (const t of targets) {
    const arc = greatCircleDistance(frame.up, t.pos, planetRadius);
    if (arc > dist + radius) continue;
    if (arc <= radius) return true;
    const toTarget = tangentDirection(frame.up, t.pos);
    if (!toTarget) continue;
    const cosA = frame.forward.x * toTarget.x + frame.forward.y * toTarget.y + frame.forward.z * toTarget.z;
    if (cosA < 0) continue;
    const along = arc * cosA;
    if (along > dist) continue;
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    if (arc * sinA <= radius) return true;
  }
  return false;
}
