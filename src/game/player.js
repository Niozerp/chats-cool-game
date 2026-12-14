// Logic layer: on-foot player movement model. Pure, stepped at a fixed
// timestep, no three.js inside. Input vector is rotated by camera yaw so
// "forward" means away from the camera; heading turns toward movement.

import {
  PLANET_RADIUS,
  localFrame,
  rotateInTangentPlane,
  signedTangentAngle,
  advanceOnSphere,
} from './sphere.js';

export const WALK_SPEED = 4; // meters/sec
export const TURN_RATE = 10; // rad/sec toward desired heading
export const HEALTH_MAX = 3; // HUD stat for the finalized minimal HUD (ticket #6)
export const HEARTS_MAX = 5; // On-foot Hearts in the delivery roguelite (ticket #50)
export const GRAVITY = 22; // m/s^2 snappy arcade gravity
export const PLAYER_JUMP_SPEED = 8.5; // m/s on-foot jump impulse
export const PLAYER_MAX_STEP_UP = 0.75; // meters — max single-tick step-up while walking on foot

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
  p.x += worldX * speed * dt;
  p.z += worldZ * speed * dt;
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
 * Step vertical position/velocity for an on-foot body on flat ground (y = 0).
 * Mutates `body` (y, vy, airborne, pitch, justLanded, justLaunched) and returns it.
 * @param {{ y?: number, vy?: number, airborne?: boolean, pitch?: number }} body
 * @param {number} dt
 * @param {{ jumpPressed?: boolean }} [opts]
 */
export function stepVertical(body, dt, opts = {}) {
  const rawGroundHeight = Number.isFinite(opts.groundHeight) ? opts.groundHeight : 0;
  const maxStepUp = Number.isFinite(opts.maxStepUp) ? opts.maxStepUp : PLAYER_MAX_STEP_UP;
  if (typeof body.y !== 'number') body.y = rawGroundHeight;
  if (typeof body.vy !== 'number') body.vy = 0;
  if (typeof body.airborne !== 'boolean') body.airborne = false;
  // Cap how high a grounded on-foot player can snap up in a single tick so
  // walking sideways into a tall ramp edge does not teleport them up.
  const groundHeight =
    !body.airborne && rawGroundHeight - body.y > maxStepUp ? body.y : rawGroundHeight;
  body.groundElevation = groundHeight;
  body.justLanded = false;
  body.justLaunched = false;

  if (opts.jumpPressed && !body.airborne) {
    body.vy = PLAYER_JUMP_SPEED;
    body.airborne = true;
    body.justLaunched = true;
  }

  if (!body.airborne && body.y > groundHeight + 0.45) {
    body.airborne = true;
  }

  if (body.airborne) {
    body.vy -= GRAVITY * dt;
    body.y += body.vy * dt;
    if (body.y <= groundHeight) {
      body.y = groundHeight;
      body.vy = 0;
      body.airborne = false;
      body.justLanded = true;
    }
  } else {
    body.y = groundHeight;
    body.vy = 0;
  }

  body.pitch = body.airborne
    ? Math.max(-0.42, Math.min(0.42, body.vy * 0.032))
    : 0;
  return body;
}

/**
 * Create an On-foot player state on the spherical Planet (ADR-0004, ticket #42).
 * `y` is altitude in meters above the sphere surface (used by stepVertical).
 * @param {{ x: number, y: number, z: number }} [pos]
 * @param {{ x: number, y: number, z: number }} [forward]
 */
/**
 * Reset an On-foot player's vertical jump/airborne state to grounded.
 * @param {{ y?: number, vy?: number, airborne?: boolean, pitch?: number }} player
 */
export function groundPlayer(player) {
  player.y = 0;
  player.groundElevation = 0;
  player.vy = 0;
  player.airborne = false;
  player.pitch = 0;
  return player;
}

/**
 * Reset an On-foot player's Hearts and survival timers for a fresh Run (ticket #50).
 * @param {ReturnType<typeof createPlayerOnSphere>} player
 */
export function resetPlayerDash(player) {
  if (!player) return player;
  player.dashTimer = 0;
  player.dashCooldown = 0;
  player.prevHandbrake = false;
  return player;
}

/**
 * Step the Quick Dash Behavior Perk On foot (spec #111, ticket #124).
 * Rising edge on Handbrake triggers a 0.35 s +80% sprint burst (CD 5.0 / 3.8 / 2.6 s),
 * plus brief invuln frames at Rank 3.
 */
export function stepQuickDash(player, { handbrakeHeld = false, perkMods = null, dt = 0 } = {}) {
  const safeDt = Math.max(0, Number(dt) || 0);
  player.dashTimer = Math.max(0, (player.dashTimer ?? 0) - safeDt);
  player.dashCooldown = Math.max(0, (player.dashCooldown ?? 0) - safeDt);
  const held = Boolean(handbrakeHeld);
  const risingEdge = held && !player.prevHandbrake;
  player.prevHandbrake = held;

  const qd = perkMods?.quickDash;
  const rank = qd?.rank ?? 0;
  let triggered = false;
  let invuln = false;
  if (risingEdge && rank >= 1 && player.dashCooldown <= 0) {
    const duration = qd.duration ?? 0.35;
    player.dashTimer = duration;
    player.dashCooldown = qd.cooldown ?? 5.0;
    triggered = true;
    if (qd.invuln) {
      invuln = true;
      player.hitGraceTimer = Math.max(player.hitGraceTimer ?? 0, duration);
      player.playerInvulnTimer = Math.max(player.playerInvulnTimer ?? 0, duration);
    }
  }
  const active = player.dashTimer > 0;
  return {
    triggered,
    active,
    speedMultiplier: active ? (qd?.speedMultiplier ?? 1.8) : 1,
    invuln,
  };
}

export function resetPlayerHearts(player) {
  player.hearts = HEARTS_MAX;
  player.maxHearts = HEARTS_MAX;
  player.hitGraceTimer = 0;
  player.heartRefillProgress = 0;
  player.dead = false;
  resetPlayerDash(player);
  return player;
}

export function createPlayerOnSphere(pos = { x: 0, y: 1, z: 0 }, forward = { x: 0, y: 0, z: 1 }) {
  const frame = localFrame(pos, forward);
  return {
    pos: frame.up,
    forward: frame.forward,
    y: 0,
    groundElevation: 0,
    vy: 0,
    airborne: false,
    pitch: 0,
    health: HEALTH_MAX,
    hearts: HEARTS_MAX,
    maxHearts: HEARTS_MAX,
    hitGraceTimer: 0,
    playerInvulnTimer: 0,
    heartRefillProgress: 0,
    dashTimer: 0,
    dashCooldown: 0,
    prevHandbrake: false,
    dead: false,
  };
}

/**
 * Step the On-foot player one fixed tick on the spherical Planet in the
 * camera's local ground frame.
 * @param {ReturnType<typeof createPlayerOnSphere>} p
 * @param {{ moveX: number, moveZ: number }} input
 * @param {number} dt seconds
 * @param {{ x: number, y: number, z: number }} viewForward camera tangent forward
 * @param {number} [planetRadius]
 */
export function stepPlayerOnSphere(p, input, dt, viewForward, planetRadius = PLANET_RADIUS, opts = {}) {
  const ix = input.moveX;
  const iz = input.moveZ;
  let len = Math.hypot(ix, iz);
  if (len === 0) return p;
  const nx = ix / len;
  const nz = iz / len;
  len = Math.min(len, 1);

  const camFrame = localFrame(p.pos, viewForward ?? p.forward);
  const moveDir = {
    x: camFrame.right.x * nx + camFrame.forward.x * nz,
    y: camFrame.right.y * nx + camFrame.forward.y * nz,
    z: camFrame.right.z * nx + camFrame.forward.z * nz,
  };

  const angleDiff = signedTangentAngle(p.forward, moveDir, camFrame.up);
  const maxStep = TURN_RATE * dt;
  const stepAngle = Math.abs(angleDiff) <= maxStep ? angleDiff : Math.sign(angleDiff) * maxStep;
  const turnedForward = rotateInTangentPlane(p.forward, camFrame.up, stepAngle);

  const speedMult = opts?.speedMultiplier ?? 1;
  const dist = WALK_SPEED * speedMult * len * dt;
  const moved = advanceOnSphere(
    p.pos,
    { x: moveDir.x * dist, y: moveDir.y * dist, z: moveDir.z * dist },
    [turnedForward],
    planetRadius,
  );
  p.pos = moved.pos;
  p.forward = moved.vectors[0];
  return p;
}
