// Logic layer: on-foot player movement model. Pure, stepped at a fixed
// timestep, no three.js inside. Input vector is rotated by camera yaw so
// "forward" means away from the camera; heading turns toward movement.

export const WALK_SPEED = 4; // meters/sec
export const TURN_RATE = 10; // rad/sec toward desired heading

/**
 * @typedef {{ x: number, z: number, heading: number }} PlayerState
 * @returns {PlayerState}
 */
export function createPlayerState(x = 0, z = 0, heading = 0) {
  return { x, z, heading };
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
  const len = Math.hypot(ix, iz);
  if (len > 1) {
    // normalize diagonal input to full speed
    const nx = ix / len;
    const nz = iz / len;
    return stepPlayer(p, { moveX: nx, moveZ: nz }, dt, cameraYaw);
  }
  if (len === 0) return p;

  // Rotate input into world space by the camera yaw.
  const cos = Math.cos(cameraYaw);
  const sin = Math.sin(cameraYaw);
  const worldX = ix * cos + iz * sin;
  const worldZ = -ix * sin + iz * cos;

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
