// Logic layer: arcade car physics model per ADR-0001. Pure, stepped at a
// fixed timestep, no three.js inside, fully deterministic: the same state +
// input sequence always produces the same pose.
//
// Model: the car has a heading (nose direction) and a 2D velocity. Each tick
// the velocity is decomposed into forward and lateral components relative to
// the nose. Throttle accelerates the forward part; the lateral part decays by
// a grip factor. Steering rotates the nose; rotating the nose while the
// velocity keeps its direction is what generates lateral velocity, so cornering
// hard at speed naturally overloads grip and the car drifts. Drift state has
// hysteresis: it engages above DRIFT_ENTER lateral speed and only releases
// below DRIFT_EXIT, so the slide is a stable, controllable state rather than
// flicker.

export const MAX_SPEED = 20; // m/s forward
export const MAX_REVERSE = 6; // m/s backward
export const ACCEL = 12; // m/s^2 at full throttle
export const REVERSE_ACCEL = 8;
export const BRAKE = 24; // m/s^2 when throttling against motion
export const ROLL_DRAG = 1.5; // m/s^2 constant coast-down
export const SPEED_DRAG = 0.35; // proportional drag coefficient (1/s)
export const STEER_RATE = 2.4; // rad/s at full speed
export const GRIP_NORMAL = 5.0; // lateral decay rate (1/s)
export const GRIP_DRIFT = 1.8; // reduced grip while sliding
export const DRIFT_ENTER = 1.5; // lateral m/s that breaks grip
export const DRIFT_EXIT = 0.8; // lateral m/s where grip recovers

export const ENTER_RADIUS = 2.5; // how close on foot to enter the car
const EXIT_DISTANCE = 2; // spawn distance from the car center on exit

/**
 * @typedef {{
 *   x: number, z: number, heading: number,
 *   vx: number, vz: number, drifting: boolean,
 * }} CarState
 * @returns {CarState}
 */
export function createCarState(x = 0, z = 0, heading = 0) {
  return { x, z, heading, vx: 0, vz: 0, drifting: false };
}

/**
 * Step the car one fixed tick.
 * @param {CarState} car mutated in place and returned
 * @param {{ throttle: number, steer: number }} input throttle -1..1, steer -1..1
 * @param {number} dt seconds
 */
export function stepCar(car, input, dt) {
  const speed = Math.hypot(car.vx, car.vz);
  const speedFactor = Math.min(speed / MAX_SPEED, 1) * Math.sign(car.vz * Math.cos(car.heading) + car.vx * Math.sin(car.heading) || 0);

  // Steering effectiveness grows with speed; reversed when backing up.
  car.heading += input.steer * STEER_RATE * speedFactor * dt;

  // Decompose velocity relative to the (possibly rotated) nose.
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  let vf = car.vx * sin + car.vz * cos; // forward speed
  let vl = car.vx * cos - car.vz * sin; // lateral speed (positive = slide right)

  // Throttle: accelerate, brake against motion, or reverse.
  const throttle = Math.max(-1, Math.min(1, input.throttle));
  if (throttle !== 0) {
    if (vf * throttle < 0) {
      // pushing against current motion = braking
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), BRAKE * dt);
    } else {
      const a = throttle > 0 ? ACCEL : REVERSE_ACCEL;
      vf += throttle * a * dt;
    }
  }

  // Drag: constant roll drag + proportional speed drag.
  const drag = (ROLL_DRAG + SPEED_DRAG * Math.abs(vf)) * dt;
  vf -= Math.sign(vf) * Math.min(Math.abs(vf), drag);

  // Clamp speed limits.
  vf = Math.max(-MAX_REVERSE, Math.min(MAX_SPEED, vf));

  // Grip: lateral velocity decays; less grip while drifting.
  const grip = car.drifting ? GRIP_DRIFT : GRIP_NORMAL;
  vl -= vl * Math.min(1, grip * dt);

  // Drift state hysteresis. Stationary cars can't drift.
  if (!car.drifting && Math.abs(vl) > DRIFT_ENTER && speed > 4) {
    car.drifting = true;
  } else if (car.drifting && Math.abs(vl) < DRIFT_EXIT) {
    car.drifting = false;
  }

  // Recompose and integrate.
  car.vx = vf * sin + vl * cos;
  car.vz = vf * cos - vl * sin;
  car.x += car.vx * dt;
  car.z += car.vz * dt;
  return car;
}

/**
 * Clamp a car inside the street bounds box. Velocity into the wall is killed.
 * @param {CarState} car
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} bounds
 */
export function clampCarToBounds(car, bounds) {
  const inX = car.x >= bounds.minX && car.x <= bounds.maxX;
  const inZ = car.z >= bounds.minZ && car.z <= bounds.maxZ;
  if (!inX) {
    car.x = Math.min(Math.max(car.x, bounds.minX), bounds.maxX);
    car.vx = 0;
  }
  if (!inZ) {
    car.z = Math.min(Math.max(car.z, bounds.minZ), bounds.maxZ);
    car.vz = 0;
  }
  return car;
}

/**
 * Is the on-foot player close enough to enter the car?
 * @param {{ x: number, z: number }} player
 * @param {CarState} car
 * @param {number} [radius]
 */
export function nearCar(player, car, radius = ENTER_RADIUS) {
  return Math.hypot(player.x - car.x, player.z - car.z) <= radius;
}

/**
 * Where the player stands when exiting: to the car's left, clear of the hull.
 * @param {CarState} car
 * @returns {{ x: number, z: number }}
 */
export function exitPosition(car) {
  // Car's left side in world space (heading 0 faces +z, so left is -x).
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return {
    x: car.x - cos * EXIT_DISTANCE,
    z: car.z + sin * EXIT_DISTANCE,
  };
}
