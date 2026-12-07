// Logic layer: stunt ramps, jumps, and vertical arcade physics. Pure, no three.js.

export const GRAVITY = 22; // m/s^2 snappy arcade gravity
export const PLAYER_JUMP_SPEED = 8.5; // m/s on-foot jump impulse
export const RAMP_LAUNCH_FACTOR = 0.52; // forward speed -> upward launch vy
export const MIN_LAUNCH_SPEED = 4.5; // m/s needed to catch air off a ramp lip
export const MAX_LAUNCH_VY = 13.5; // m/s cap so jumps stay readable

/**
 * @typedef {{
 *   x: number, z: number, width: number, length: number, height: number,
 *   dirZ?: 1|-1, asset?: string
 * }} RampSpec
 */

/**
 * Evaluate whether (x, z) is on a ramp footprint and compute the surface height.
 * dirZ = 1 means the ramp rises toward +z (low at z - length/2, high at z + length/2).
 * @param {RampSpec} ramp
 * @param {number} x
 * @param {number} z
 * @returns {{ onRamp: boolean, surfaceY: number, progress: number, slope: number }}
 */
export function rampElevationAt(ramp, x, z) {
  const halfW = ramp.width / 2;
  const halfL = ramp.length / 2;
  if (Math.abs(x - ramp.x) > halfW || Math.abs(z - ramp.z) > halfL) {
    return { onRamp: false, surfaceY: 0, progress: 0, slope: 0 };
  }
  const dir = ramp.dirZ === -1 ? -1 : 1;
  const raw = dir === 1
    ? (z - (ramp.z - halfL)) / ramp.length
    : ((ramp.z + halfL) - z) / ramp.length;
  const progress = Math.max(0, Math.min(1, raw));
  const surfaceY = progress * ramp.height;
  const slope = Math.atan2(ramp.height, ramp.length) * dir;
  return { onRamp: true, surfaceY, progress, slope };
}

/**
 * Highest ramp surface under (x, z), or ground y = 0.
 * @param {RampSpec[]} ramps
 * @param {number} x
 * @param {number} z
 */
export function groundSurfaceAt(ramps, x, z) {
  let best = { onRamp: false, surfaceY: 0, progress: 0, slope: 0, ramp: null };
  if (!Array.isArray(ramps)) return best;
  for (const r of ramps) {
    const hit = rampElevationAt(r, x, z);
    if (hit.onRamp && hit.surfaceY >= best.surfaceY) {
      best = { ...hit, ramp: r };
    }
  }
  return best;
}

/**
 * Step vertical position/velocity for either the player or car.
 * Mutates `body` (y, vy, airborne, pitch, justLanded, justLaunched) and returns it.
 * @param {{ x: number, z: number, y?: number, vy?: number, airborne?: boolean, pitch?: number, wasOnRamp?: boolean }} body
 * @param {RampSpec[]} ramps
 * @param {number} dt
 * @param {{ jumpPressed?: boolean, speed?: number, isCar?: boolean }} [opts]
 */
export function stepVertical(body, ramps, dt, opts = {}) {
  if (typeof body.y !== 'number') body.y = 0;
  if (typeof body.vy !== 'number') body.vy = 0;
  if (typeof body.airborne !== 'boolean') body.airborne = false;
  body.justLanded = false;
  body.justLaunched = false;

  const surf = groundSurfaceAt(ramps, body.x, body.z);
  const speed = opts.speed ?? 0;
  const wasAirborne = body.airborne;

  // Launch off ramp lip when leaving the top of a ramp at speed
  if (!wasAirborne && body.wasOnRamp && !surf.onRamp && body.y > 0.35 && speed >= MIN_LAUNCH_SPEED) {
    body.vy = Math.min(MAX_LAUNCH_VY, Math.max(5.5, speed * RAMP_LAUNCH_FACTOR));
    body.airborne = true;
    body.justLaunched = true;
  }

  // On-foot jump
  if (!opts.isCar && opts.jumpPressed && !body.airborne) {
    body.vy = PLAYER_JUMP_SPEED;
    body.airborne = true;
    body.justLaunched = true;
  }

  if (body.airborne) {
    body.vy -= GRAVITY * dt;
    body.y += body.vy * dt;
    if (body.y <= surf.surfaceY) {
      body.y = surf.surfaceY;
      body.vy = 0;
      body.airborne = false;
      body.justLanded = true;
    }
  } else {
    // Smoothly follow ramp surface when grounded
    body.y = surf.surfaceY;
    body.vy = 0;
  }

  body.wasOnRamp = surf.onRamp && !body.airborne;
  body.pitch = body.airborne
    ? Math.max(-0.42, Math.min(0.42, body.vy * 0.032))
    : surf.onRamp ? surf.slope : 0;
  return body;
}
