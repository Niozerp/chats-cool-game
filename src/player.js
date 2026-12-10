// Logic layer: on-foot player movement model. Pure, stepped at a fixed
// timestep, no three.js inside. Input vector is rotated by camera yaw so
// "forward" means away from the camera; heading turns toward movement.

export const WALK_SPEED = 4; // meters/sec
export const TURN_RATE = 10; // rad/sec toward desired heading
export const HEALTH_MAX = 3; // HUD stat for the finalized minimal HUD (ticket #6)
export const GRAVITY = 22; // m/s^2 snappy arcade gravity
export const PLAYER_JUMP_SPEED = 8.5; // m/s on-foot jump impulse

/**
 * @typedef {{ x: number, z: number, heading: number, health: number }} PlayerState
 * @returns {PlayerState}
 */
export function createPlayerState(x = 0, z = 0, heading = 0) {
  return { x, z, heading, health: HEALTH_MAX };
}

/**
 * Step the player one fixed tick.
 * @param {PlayerState} p
 * @param {{ moveX: number, moveZ: number }} input
 * @param {number} dt seconds
 * @param {number} cameraYaw world-space yaw the input vector is relative to (rad)
 */
export function stepPlayer(p, input, dt, cameraYaw = 0) {
  const ix = input.moveX;
  const iz = input.moveZ;
  let len = Math.hypot(ix, iz);
  if (len === 0) return p;
  // normalize diagonal input to full speed
  const nx = ix / len;
  const nz = iz / len;
  len = Math.min(len, 1);

  // Rotate input into world space by the camera yaw.
  const cos = Math.cos(cameraYaw);
  const sin = Math.sin(cameraYaw);
  // Screen-relative: the follow camera sits at -sin/-cos behind the body,
  // so screen-right is world -x at yaw 0. Positive moveX (right) must
  // therefore map to world -x, hence the negated lateral term.
  const worldX = -nx * cos + nz * sin;
  const worldZ = nx * sin + nz * cos;

  p.heading = turnToward(p.heading, Math.atan2(worldX, worldZ), TURN_RATE * dt);
  const speed = WALK_SPEED * len;
  p.x += Math.sin(p.heading) * speed * dt;
  p.z += Math.cos(p.heading) * speed * dt;
  return p;
}

function turnToward(from, to, maxStep) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStep) return to;
  return from + Math.sign(diff) * maxStep;
}

/**
 * Clamp a player position inside an axis-aligned street bounds box.
 * Keeps the character on the street slice until real collision exists.
 * @param {PlayerState} p
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} bounds
 */
export function clampToBounds(p, bounds) {
  p.x = Math.min(Math.max(p.x, bounds.minX), bounds.maxX);
  p.z = Math.min(Math.max(p.z, bounds.minZ), bounds.maxZ);
  return p;
}

/**
 * Step vertical position/velocity for a body on flat ground (y = 0).
 * Mutates `body` (y, vy, airborne, pitch, justLanded, justLaunched) and returns it.
 * @param {{ y?: number, vy?: number, airborne?: boolean, pitch?: number }} body
 * @param {number} dt
 * @param {{ jumpPressed?: boolean, isCar?: boolean }} [opts]
 */
export function stepVertical(body, dt, opts = {}) {
  if (typeof body.y !== 'number') body.y = 0;
  if (typeof body.vy !== 'number') body.vy = 0;
  if (typeof body.airborne !== 'boolean') body.airborne = false;
  body.justLanded = false;
  body.justLaunched = false;

  if (!opts.isCar && opts.jumpPressed && !body.airborne) {
    body.vy = PLAYER_JUMP_SPEED;
    body.airborne = true;
    body.justLaunched = true;
  }

  if (body.airborne) {
    body.vy -= GRAVITY * dt;
    body.y += body.vy * dt;
    if (body.y <= 0) {
      body.y = 0;
      body.vy = 0;
      body.airborne = false;
      body.justLanded = true;
    }
  } else {
    body.y = 0;
    body.vy = 0;
  }

  body.pitch = body.airborne
    ? Math.max(-0.42, Math.min(0.42, body.vy * 0.032))
    : 0;
  return body;
}
