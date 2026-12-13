// Logic layer: spherical compass navigation and Beacon visibility math
// (ticket #48). Pure, zero three.js or DOM.

import {
  PLANET_RADIUS,
  dot,
  greatCircleDistance,
  localFrame,
  tangentDirection,
} from '../game/sphere.js';

/** Height of the target Beacon light column above local ground, in meters. */
export const BEACON_HEIGHT = 200;
/** Default viewport insets (px) keeping the screen-edge compass clear of top-bar HUD. */
export const DEFAULT_COMPASS_INSETS = { left: 48, right: 48, top: 96, bottom: 48 };

/**
 * Compute the compass bearing (radians, 0 = straight ahead, +PI/2 = right,
 * -PI/2 = left, +/-PI = behind) and great-circle distance (meters) from
 * `originPos` looking along `viewForward` toward `targetPos`.
 * @param {{ x: number, y: number, z: number }} originPos
 * @param {{ x: number, y: number, z: number }} viewForward
 * @param {{ x: number, y: number, z: number }} targetPos
 * @param {number} [radius]
 */
export function computeCompass(originPos, viewForward, targetPos, radius = PLANET_RADIUS) {
  const distance = greatCircleDistance(originPos, targetPos, radius);
  const dir = tangentDirection(originPos, targetPos);
  if (!dir) {
    return { bearing: 0, distance };
  }
  const frame = localFrame(originPos, viewForward);
  const forwardDot = dot(dir, frame.forward);
  const rightDot = dot(dir, frame.right);
  return {
    bearing: Math.atan2(rightDot, forwardDot),
    distance,
  };
}

/**
 * Format a surface distance in meters for the compass readout.
 * @param {number} meters
 */
export function formatDistance(meters) {
  const clamped = Math.max(0, Number.isFinite(meters) ? meters : 0);
  const rounded = Math.round(clamped);
  if (rounded >= 1000) {
    return `${(Math.round(rounded / 100) / 10).toFixed(1)} km`;
  }
  return `${rounded} m`;
}

/**
 * Project a compass bearing onto the inset edge of the viewport.
 * Bearing 0 points to the top edge, +PI/2 to the right, -PI/2 to the left,
 * and +/-PI to the bottom.
 * @param {number} bearing radians
 * @param {number} width viewport width in px
 * @param {number} height viewport height in px
 * @param {{ left?: number, right?: number, top?: number, bottom?: number }} [insets]
 */
export function compassScreenPosition(bearing, width, height, insets = DEFAULT_COMPASS_INSETS) {
  const left = insets.left ?? DEFAULT_COMPASS_INSETS.left;
  const right = Math.max(left + 1, width - (insets.right ?? DEFAULT_COMPASS_INSETS.right));
  const top = insets.top ?? DEFAULT_COMPASS_INSETS.top;
  const bottom = Math.max(top + 1, height - (insets.bottom ?? DEFAULT_COMPASS_INSETS.bottom));
  const cx = width * 0.5;
  const cy = height * 0.5;
  const dx = Math.sin(bearing);
  const dy = -Math.cos(bearing);

  let bestT = Infinity;
  let edge = 'top';
  if (dx > 1e-6) {
    const t = (right - cx) / dx;
    if (t > 0 && t < bestT) { bestT = t; edge = 'right'; }
  } else if (dx < -1e-6) {
    const t = (left - cx) / dx;
    if (t > 0 && t < bestT) { bestT = t; edge = 'left'; }
  }
  if (dy > 1e-6) {
    const t = (bottom - cy) / dy;
    if (t > 0 && t < bestT) { bestT = t; edge = 'bottom'; }
  } else if (dy < -1e-6) {
    const t = (top - cy) / dy;
    if (t > 0 && t < bestT) { bestT = t; edge = 'top'; }
  }

  const x = Math.max(left, Math.min(right, cx + dx * bestT));
  const y = Math.max(top, Math.min(bottom, cy + dy * bestT));
  return { x, y, edge, angleRad: bearing };
}

/**
 * Maximum great-circle distance (meters) from which the top of a Beacon of
 * `beaconHeight` clears the Planet's geometric horizon from `camAltitude`.
 * @param {number} camAltitude meters above surface
 * @param {number} [radius]
 * @param {number} [beaconHeight]
 */
export function beaconVisibilityDistance(camAltitude, radius = PLANET_RADIUS, beaconHeight = BEACON_HEIGHT) {
  const hCam = Math.max(0, camAltitude);
  const hBeacon = Math.max(0, beaconHeight);
  const camArc = Math.acos(radius / (radius + hCam));
  const beaconArc = Math.acos(radius / (radius + hBeacon));
  return radius * (camArc + beaconArc);
}

/**
 * Return true when a Beacon at `targetPos` clears the Planet horizon from `originPos`.
 * @param {{ x: number, y: number, z: number }} originPos
 * @param {{ x: number, y: number, z: number }} targetPos
 * @param {number} camAltitude
 * @param {number} [radius]
 * @param {number} [beaconHeight]
 */
export function isBeaconVisibleOverHorizon(
  originPos,
  targetPos,
  camAltitude,
  radius = PLANET_RADIUS,
  beaconHeight = BEACON_HEIGHT,
) {
  const dist = greatCircleDistance(originPos, targetPos, radius);
  return dist <= beaconVisibilityDistance(camAltitude, radius, beaconHeight);
}
