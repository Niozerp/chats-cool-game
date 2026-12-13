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

import {
  PLANET_RADIUS,
  dot,
  projectTangent,
  localFrame,
  rotateInTangentPlane,
  advanceOnSphere,
  moveOnSphere,
  greatCircleDistance,
} from './sphere.js';
import { sampleTerrainHeight } from './terrain.js';
import { GRAVITY, groundPlayer } from './player.js';
import { sampleVerticalSurfaceHeight } from './verticalSurface.js';

export const DEFAULT_UNLOCKED_ARCHETYPES = ['fast', 'heavy', 'drifty'];
export const SPECIALTY_ARCHETYPES = ['ram', 'turbo'];
export const ARCHETYPE_ORDER = ['fast', 'heavy', 'drifty', 'ram', 'turbo'];

export const MAX_SPEED = 20; // m/s forward
export const MAX_REVERSE = 6; // m/s backward
export const ACCEL = 12; // m/s^2 at full throttle
export const REVERSE_ACCEL = 8;
export const BRAKE = 24; // m/s^2 when throttling against motion
export const ROLL_DRAG = 1.5; // m/s^2 constant coast-down
export const SPEED_DRAG = 0.35; // proportional drag coefficient (1/s)
export const STEER_RATE = 2.4; // rad/s at full speed
export const UNSTUCK_STEER_FACTOR = 0.35; // min steering effectiveness when throttle is held at low speed (ticket #79)
export const GRIP_NORMAL = 5.0; // lateral decay rate (1/s)
export const GRIP_DRIFT = 1.8; // reduced grip while sliding
export const HANDBRAKE_GRIP_FACTOR = 0.5; // grip multiplier on gripDrift while Handbrake is held
export const DRIFT_ENTER = 1.5; // lateral m/s that breaks grip
export const HANDBRAKE_DRIFT_ENTER = 0.3; // lateral m/s that starts a Drift while Handbrake is held
export const DRIFT_EXIT = 0.8; // lateral m/s where grip recovers
export const DRIFT_MIN_SPEED = 4; // m/s below which a Car cannot start a Drift
export const DRIFT_BOOST_TIER1_TIME = 0.8; // seconds of active Drift for Tier 1 (amber)
export const DRIFT_BOOST_TIER2_TIME = 1.8; // seconds of active Drift for Tier 2 (coral)
export const DRIFT_BOOST_TIER1_SPEED_BONUS = 0.22; // +22% top speed burst
export const DRIFT_BOOST_TIER2_SPEED_BONUS = 0.38; // +38% top speed burst
export const DRIFT_BOOST_TIER1_DURATION = 0.75; // seconds
export const DRIFT_BOOST_TIER2_DURATION = 1.35; // seconds
export const DRIFT_BOOST_TIER1_FOV = 3; // degrees
export const DRIFT_BOOST_TIER2_FOV = 5; // degrees
export const DRIFT_BOOST_GRACE_BASE = 0.14; // seconds charge retention across brief slip dips
export const DRIFT_BOOST_WALL_CANCEL_SPEED = 6.0; // m/s solid impact that cancels Drift Boost charge

export const ENTER_RADIUS = 2.5; // how close on foot to enter the car
export const OFF_ROAD_SPEED_FACTOR = 0.7; // Off-road top speed as a share of Road top speed (ticket #45)
export const CAR_BASE_HEALTH = 100; // Starter Car max health (ticket #50)
const EXIT_DISTANCE = 2; // spawn distance from the car center on exit

// ---- Car stat variants ----
// Three handling archetypes in ARCHETYPE_ORDER: fast, heavy, drifty.
// Only stats vary; the physics model is the same for every Car.

/** The stats the shipped (unearned) car drives with: the module constants. */
export const BASE_CAR_STATS = {
  archetype: null,
  label: 'Starter',
  maxSpeed: MAX_SPEED,
  accel: ACCEL,
  brake: BRAKE,
  gripNormal: GRIP_NORMAL,
  gripDrift: GRIP_DRIFT,
  steerRate: STEER_RATE,
  maxHealth: CAR_BASE_HEALTH,
};

/**
 * One stat variant per archetype (ticket #23):
 * - fast: higher top speed and acceleration (timing windows become clearable)
 * - heavy: stronger brakes and grip - push through breakables and stop hard
 * - drifty: lower drift grip and sharper steering (drift-precision angles)
 */
export const CAR_VARIANTS = {
  fast: {
    archetype: 'fast',
    label: 'Fast Runner',
    maxSpeed: 26,
    accel: 15,
    brake: BRAKE,
    gripNormal: GRIP_NORMAL,
    gripDrift: GRIP_DRIFT,
    steerRate: STEER_RATE,
    maxHealth: 80,
  },
  heavy: {
    archetype: 'heavy',
    label: 'Heavy Hauler',
    maxSpeed: 18,
    accel: 11,
    brake: 32,
    gripNormal: 6.5,
    gripDrift: 2.4,
    steerRate: 2.2,
    maxHealth: 150,
  },
  drifty: {
    archetype: 'drifty',
    label: 'Drift Specialist',
    maxSpeed: MAX_SPEED,
    accel: ACCEL,
    brake: BRAKE,
    gripNormal: GRIP_NORMAL,
    gripDrift: 1.1,
    steerRate: 3.0,
    maxHealth: 90,
  },
  ram: {
    archetype: 'ram',
    label: 'Ram Truck',
    maxSpeed: 19,
    accel: 11.5,
    brake: 28,
    gripNormal: 5.8,
    gripDrift: 2.0,
    steerRate: 2.2,
    maxHealth: 175,
  },
  turbo: {
    archetype: 'turbo',
    label: 'Turbo Coupe',
    maxSpeed: 25,
    accel: 16,
    brake: 26,
    gripNormal: 5.2,
    gripDrift: 1.4,
    steerRate: 2.8,
    maxHealth: 95,
  },
};

const DEFAULT_CAR_PASSIVE_MODIFIERS = Object.freeze({
  roadSpeedMultiplier: 1,
  drivingPickupRadiusMultiplier: 1,
  lightZombieDamageMultiplier: 1,
  bruteDamageMultiplier: 1,
  ramSpeedLossMultiplier: 1,
  driftBoostChargeWindowMultiplier: 1,
  driftAngleControlMultiplier: 1,
  driftBoostChargeRateMultiplier: 1,
  driftBoostDurationMultiplier: 1,
});

/**
 * Signature passives for the 6 playable Cars (spec #111, ticket #122).
 */
export const CAR_PASSIVES = Object.freeze({
  base: Object.freeze({
    summary: 'Balanced baseline',
    modifiers: DEFAULT_CAR_PASSIVE_MODIFIERS,
  }),
  fast: Object.freeze({
    summary: '+10% Road top speed · +40% Cash magnet while driving',
    modifiers: Object.freeze({
      ...DEFAULT_CAR_PASSIVE_MODIFIERS,
      roadSpeedMultiplier: 1.1,
      drivingPickupRadiusMultiplier: 1.4,
    }),
  }),
  heavy: Object.freeze({
    summary: '-35% Car contact damage from Walkers and Runners',
    modifiers: Object.freeze({
      ...DEFAULT_CAR_PASSIVE_MODIFIERS,
      lightZombieDamageMultiplier: 0.65,
    }),
  }),
  drifty: Object.freeze({
    summary: '20% wider Drift Boost charge window · tighter Drift angle control',
    modifiers: Object.freeze({
      ...DEFAULT_CAR_PASSIVE_MODIFIERS,
      driftBoostChargeWindowMultiplier: 1.2,
      driftAngleControlMultiplier: 1.2,
    }),
  }),
  ram: Object.freeze({
    summary: '-45% Brute collision damage · 50% less speed loss ramming crowds',
    modifiers: Object.freeze({
      ...DEFAULT_CAR_PASSIVE_MODIFIERS,
      bruteDamageMultiplier: 0.55,
      ramSpeedLossMultiplier: 0.5,
    }),
  }),
  turbo: Object.freeze({
    summary: '25% faster Drift Boost charge · +30% Drift Boost duration',
    modifiers: Object.freeze({
      ...DEFAULT_CAR_PASSIVE_MODIFIERS,
      driftBoostChargeRateMultiplier: 1.25,
      driftBoostDurationMultiplier: 1.3,
    }),
  }),
});

/**
 * Resolve signature passive modifiers for a Car instance, stats object, or archetype id.
 * Defaults to neutral `1` multipliers for Starter Car or unknown ids.
 * @param {string | { archetype?: string | null, stats?: { archetype?: string | null } } | null | undefined} carOrArchetype
 */
export function getCarPassiveModifiers(carOrArchetype) {
  let key = 'base';
  if (typeof carOrArchetype === 'string') {
    key = carOrArchetype === 'starter' ? 'base' : carOrArchetype;
  } else if (carOrArchetype && typeof carOrArchetype === 'object') {
    const arch = carOrArchetype.archetype ?? carOrArchetype.stats?.archetype ?? null;
    if (typeof arch === 'string') key = arch;
  }
  const entry = CAR_PASSIVES[key] ?? CAR_PASSIVES.base;
  return { ...entry.modifiers };
}

/**
 * The stats of the Car the player currently drives, from how many Car
 * variants they have earned. Zero owned: the base stats. More than the
 * variant count holds the last one.
 * @param {number} ownedCars earned-variant count
 * @returns {typeof BASE_CAR_STATS}
 */
export function carStatsForOwned(ownedCars) {
  const n = Number.isInteger(ownedCars) && ownedCars > 0 ? Math.min(ownedCars, ARCHETYPE_ORDER.length) : 0;
  return n === 0 ? BASE_CAR_STATS : CAR_VARIANTS[ARCHETYPE_ORDER[n - 1]];
}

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

function computeSteerFactor(vf, speed, throttle, maxSpeed) {
  const baseMag = Math.min(speed / maxSpeed, 1);
  const throttleMag = Math.min(1, Math.abs(throttle || 0));
  const dirSign = Math.abs(vf) > 0.1
    ? Math.sign(vf)
    : throttleMag > 0
      ? Math.sign(throttle)
      : 0;
  if (dirSign === 0) return 0;
  const minMag = throttleMag > 0 ? UNSTUCK_STEER_FACTOR * throttleMag : 0;
  return Math.max(baseMag, minMag) * dirSign;
}

/**
 * Step the car one fixed tick.
 * @param {CarState} car mutated in place and returned
 * @param {{ throttle: number, steer: number, handbrake?: boolean }} input throttle -1..1, steer -1..1
 * @param {number} dt seconds
 */
export function stepCar(car, input, dt, stats = BASE_CAR_STATS) {
  const speed = Math.hypot(car.vx, car.vz);
  const forwardSpeed = car.vz * Math.cos(car.heading) + car.vx * Math.sin(car.heading);
  const speedFactor = computeSteerFactor(forwardSpeed, speed, input.throttle, stats.maxSpeed);

  // Steering effectiveness grows with speed; reversed when backing up.
  // steer +1 = screen-right = world -x at camera yaw 0 = decreasing heading.
  car.heading -= input.steer * stats.steerRate * speedFactor * dt;

  // Decompose velocity relative to the (possibly rotated) nose.
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  let vf = car.vx * sin + car.vz * cos; // forward speed
  let vl = car.vx * cos - car.vz * sin; // lateral speed (positive = slide right)

  const next = stepLocalCarDynamics(vf, vl, car.drifting, speed, input, dt, stats);
  vf = next.vf;
  vl = next.vl;
  car.drifting = next.drifting;

  // Recompose and integrate.
  car.vx = vf * sin + vl * cos;
  car.vz = vf * cos - vl * sin;
  car.x += car.vx * dt;
  car.z += car.vz * dt;
  return car;
}

function stepLocalCarDynamics(vf, vl, drifting, speed, input, dt, stats, minDriftSpeed = DRIFT_MIN_SPEED) {
  // Throttle: accelerate, brake against motion, or reverse.
  const throttle = Math.max(-1, Math.min(1, input.throttle));
  if (throttle !== 0) {
    if (vf * throttle < 0) {
      // pushing against current motion = braking
      const brakeDelta = stats.brake * dt;
      if (Math.abs(vf) <= brakeDelta) {
        const remDt = brakeDelta > 0 ? dt * (1 - Math.abs(vf) / brakeDelta) : dt;
        const a = throttle > 0 ? stats.accel : REVERSE_ACCEL;
        vf = throttle * a * remDt;
      } else {
        vf -= Math.sign(vf) * brakeDelta;
      }
    } else {
      const a = throttle > 0 ? stats.accel : REVERSE_ACCEL;
      vf += throttle * a * dt;
    }
  }

  // Drag: constant roll drag + proportional speed drag.
  const drag = (ROLL_DRAG + SPEED_DRAG * Math.abs(vf)) * dt;
  vf -= Math.sign(vf) * Math.min(Math.abs(vf), drag);

  // Clamp speed limits (smoothly decelerate if already above a lowered Off-road cap).
  if (vf > stats.maxSpeed) {
    vf = Math.max(stats.maxSpeed, vf - stats.brake * dt);
  } else if (vf < -MAX_REVERSE) {
    vf = -MAX_REVERSE;
  }

  // Grip: lateral velocity decays; less grip while drifting, cut further by Handbrake.
  const handbrake = Boolean(input.handbrake);
  const grip = handbrake
    ? stats.gripDrift * HANDBRAKE_GRIP_FACTOR
    : drifting
      ? stats.gripDrift
      : stats.gripNormal;
  vl -= vl * Math.min(1, grip * dt);

  // Drift state hysteresis. Stationary cars can't drift.
  const driftThreshold = handbrake ? HANDBRAKE_DRIFT_ENTER : DRIFT_ENTER;
  if (speed <= minDriftSpeed) {
    drifting = false;
  } else if (!drifting && Math.abs(vl) > driftThreshold) {
    drifting = true;
  } else if (drifting && !handbrake && Math.abs(vl) < DRIFT_EXIT) {
    drifting = false;
  }

  return { vf, vl, drifting };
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

/**
 * Create a Car state positioned on the spherical Planet (ADR-0004, ticket #42).
 * `pos` is the unit outward normal; `forward` is the unit nose tangent vector;
 * `vf` and `vl` are forward and lateral speeds in the local ground frame (m/s).
 * @param {{ x: number, y: number, z: number }} [pos]
 * @param {{ x: number, y: number, z: number }} [forward]
 */
/**
 * Reset all Drift Boost and transient wall-impact state on a Car.
 * @param {Record<string, any>} car
 */
export function resetCarDriftBoost(car) {
  if (!car) return car;
  car.driftCharge = 0;
  car.driftBoostTier = 0;
  car.driftChargeGrace = 0;
  car.boostTimer = 0;
  car.boostDuration = 0;
  car.boostTier = 0;
  car.boostSpeedBonus = 0;
  car._wasHandbrakeCharging = false;
  car.lastBoostTriggered = null;
  car.lastWallImpact = null;
  return car;
}

export function createCarOnSphere(pos = { x: 0, y: 1, z: 0 }, forward = { x: 0, y: 0, z: 1 }, stats = BASE_CAR_STATS) {
  const frame = localFrame(pos, forward);
  const maxHealth = stats?.maxHealth ?? CAR_BASE_HEALTH;
  return resetCarDriftBoost({
    pos: frame.up,
    forward: frame.forward,
    vf: 0,
    vl: 0,
    drifting: false,
    health: maxHealth,
    maxHealth,
    wrecked: false,
    wreckSpinTimer: 0,
    wreckSpinRate: 0,
    elevationOffset: 0,
    elevationVy: 0,
    elevationSlope: 0,
    onVerticalStructure: false,
    verticalLandmarkId: null,
  });
}

/**
 * Create a Found Car state on the spherical Planet with its archetype and stats (ticket #45).
 * @param {{ id: string, archetype: string | null, pos: { x: number, y: number, z: number }, forward: { x: number, y: number, z: number }, health?: number }} spec
 */
export function createFoundCarOnSphere(spec) {
  const stats = (spec.archetype && CAR_VARIANTS[spec.archetype]) || BASE_CAR_STATS;
  const base = createCarOnSphere(spec.pos, spec.forward, stats);
  let health = base.maxHealth;
  if (Number.isFinite(spec.health)) {
    health = Math.max(1, Math.min(base.maxHealth, spec.health));
  } else if (Number.isFinite(spec.healthFraction)) {
    health = Math.max(1, Math.min(base.maxHealth, Math.round(base.maxHealth * spec.healthFraction)));
  }
  return {
    ...base,
    health,
    id: spec.id,
    archetype: stats.archetype,
    stats,
  };
}

/**
 * Step the Car one fixed tick in its local ground frame on the spherical Planet.
 * Mutates `car` in place and returns it.
 * @param {ReturnType<typeof createCarOnSphere>} car
 * @param {{ throttle: number, steer: number, handbrake?: boolean }} input
 * @param {number} dt seconds
 * @param {typeof BASE_CAR_STATS} [stats]
 * @param {number} [planetRadius]
 * @param {object | null} [terrain]
 * @param {{ onRoad?: boolean }} [opts]
 */
const HILL_SLOPE_GRAVITY = 4.0; // m/s^2 gentle grade pull so hills feel tactile without stalling
const HILL_SLOPE_STEP = 1.0; // meters ahead/behind for forward grade check

export function stepCarOnSphere(car, input, dt, stats = BASE_CAR_STATS, planetRadius = PLANET_RADIUS, terrain = null, opts = {}) {
  if (car.wrecked) {
    car.vf = 0;
    car.vl = 0;
    car.drifting = false;
    car.offRoadBypassTimer = 0;
    resetCarDriftBoost(car);
    return car;
  }
  car.lastBoostTriggered = null;
  const chargeRateMult = opts.driftBoostChargeRateMultiplier ?? 1;
  const chargeWindowMult = Math.max(0.5, opts.driftBoostChargeWindowMultiplier ?? 1);
  const durationMult = opts.driftBoostDurationMultiplier ?? 1;
  const minChargeSpeed = DRIFT_MIN_SPEED / chargeWindowMult;

  if ((car.boostTimer ?? 0) > 0) {
    car.boostTimer = Math.max(0, car.boostTimer - dt);
    if (car.boostTimer <= 0) {
      car.boostTier = 0;
      car.boostSpeedBonus = 0;
      car.boostDuration = 0;
    }
  }
  const offRoadBypassActive = (car.offRoadBypassTimer ?? 0) > 0;
  if (offRoadBypassActive) {
    car.offRoadBypassTimer = Math.max(0, car.offRoadBypassTimer - dt);
  }

  const roadSpeedMult = opts.onRoad === true ? (opts.roadSpeedMultiplier ?? 1) : 1;
  const maxSpeedScale =
    opts.onRoad === false && !offRoadBypassActive ? OFF_ROAD_SPEED_FACTOR : roadSpeedMult;
  const baseMaxSpeed = stats.maxSpeed * maxSpeedScale;
  const boostBonus = (car.boostTimer ?? 0) > 0 ? (car.boostSpeedBonus ?? 0) : 0;
  const effectiveStats = maxSpeedScale !== 1 || boostBonus > 0
    ? {
        ...stats,
        maxSpeed: baseMaxSpeed * (1 + boostBonus),
        accel: boostBonus > 0 ? stats.accel * (1 + 2.4 * boostBonus) : stats.accel,
      }
    : stats;
  const speed = Math.hypot(car.vf, car.vl);
  const speedFactor = computeSteerFactor(car.vf, speed, input.throttle, stats.maxSpeed);
  const driftAngleMult = car.drifting ? (opts.driftAngleControlMultiplier ?? 1) : 1;
  const wasDrifting = Boolean(car.drifting);
  const wasHandbrakeCharging = Boolean(car._wasHandbrakeCharging);

  // Rotate the nose in the local tangent plane; velocity keeps its direction
  // until grip acts, generating lateral slip just like flat stepCar.
  const dHeading = -input.steer * stats.steerRate * driftAngleMult * speedFactor * dt;
  const cosH = Math.cos(dHeading);
  const sinH = Math.sin(dHeading);
  const vf = car.vf * cosH + car.vl * sinH;
  const vl = -car.vf * sinH + car.vl * cosH;
  const rotatedForward = rotateInTangentPlane(car.forward, car.pos, dHeading);

  const dynInput = boostBonus > 0 && (input.throttle ?? 0) >= 0
    ? { ...input, throttle: Math.max(input.throttle ?? 0, 0.85) }
    : input;
  const next = stepLocalCarDynamics(vf, vl, car.drifting, speed, dynInput, dt, effectiveStats, minChargeSpeed);
  car.vf = next.vf;
  car.vl = next.vl;
  car.drifting = next.drifting;

  // 2-tier Drift Boost state machine (spec #111, ticket #119).
  const handbrake = Boolean(input.handbrake);
  const postSpeed = Math.hypot(car.vf, car.vl);
  const minSlip = 0.25 / chargeWindowMult;
  const minSteer = 0.15 / chargeWindowMult;
  const releasedHandbrakeWithCharge =
    wasHandbrakeCharging && !handbrake && (car.driftBoostTier ?? 0) > 0;
  const activelyCharging =
    !releasedHandbrakeWithCharge &&
    car.drifting &&
    postSpeed > minChargeSpeed &&
    (Math.abs(car.vl) >= minSlip || Math.abs(input.steer ?? 0) >= minSteer);

  if (activelyCharging) {
    car.driftCharge = (car.driftCharge ?? 0) + dt * chargeRateMult;
    car.driftBoostTier =
      car.driftCharge >= DRIFT_BOOST_TIER2_TIME
        ? 2
        : car.driftCharge >= DRIFT_BOOST_TIER1_TIME
          ? 1
          : 0;
    car.driftChargeGrace = DRIFT_BOOST_GRACE_BASE * chargeWindowMult;
    car._wasHandbrakeCharging = handbrake;
  } else if (releasedHandbrakeWithCharge || (wasDrifting && !car.drifting)) {
    const tier = car.driftBoostTier ?? 0;
    if (tier > 0 && car.vf > 0) {
      const speedBonus = tier === 2 ? DRIFT_BOOST_TIER2_SPEED_BONUS : DRIFT_BOOST_TIER1_SPEED_BONUS;
      const baseDur = tier === 2 ? DRIFT_BOOST_TIER2_DURATION : DRIFT_BOOST_TIER1_DURATION;
      const duration = baseDur * durationMult;
      const fovBonus = tier === 2 ? DRIFT_BOOST_TIER2_FOV : DRIFT_BOOST_TIER1_FOV;
      const boostedMax = baseMaxSpeed * (1 + speedBonus);
      car.boostTier = tier;
      car.boostSpeedBonus = speedBonus;
      car.boostTimer = duration;
      car.boostDuration = duration;
      const totalSpd = Math.hypot(car.vf, car.vl);
      const launchFloor = baseMaxSpeed * (1 + speedBonus * 0.6);
      car.vf = Math.min(boostedMax, Math.max(totalSpd + (tier === 2 ? 5.5 : 3.5), launchFloor));
      if (releasedHandbrakeWithCharge) {
        car.drifting = false;
        car.vl = Math.sign(car.vl) * Math.min(Math.abs(car.vl) * 0.25, DRIFT_EXIT * 0.5);
      }
      car.lastBoostTriggered = { tier, speedBonus, duration, fovBonus };
    }
    car.driftCharge = 0;
    car.driftBoostTier = 0;
    car.driftChargeGrace = 0;
    car._wasHandbrakeCharging = false;
  } else if ((car.driftCharge ?? 0) > 0) {
    if (postSpeed <= minChargeSpeed * 0.6 || car.vf <= 0) {
      car.driftCharge = 0;
      car.driftBoostTier = 0;
      car.driftChargeGrace = 0;
      car._wasHandbrakeCharging = false;
    } else {
      car.driftChargeGrace = Math.max(0, (car.driftChargeGrace ?? 0) - dt);
      if (car.driftChargeGrace <= 0) {
        car.driftCharge = 0;
        car.driftBoostTier = 0;
        car._wasHandbrakeCharging = false;
      }
    }
  }

  const activeMaxSpeed = (car.boostTimer ?? 0) > 0
    ? baseMaxSpeed * (1 + (car.boostSpeedBonus ?? 0))
    : effectiveStats.maxSpeed;

  // Local left axis = up x forward = -right (matches flat vl sign).
  const frame = localFrame(car.pos, rotatedForward);
  if (terrain) {
    const eps = HILL_SLOPE_STEP / planetRadius;
    const hAhead = sampleTerrainHeight(terrain, {
      x: frame.up.x + frame.forward.x * eps,
      y: frame.up.y + frame.forward.y * eps,
      z: frame.up.z + frame.forward.z * eps,
    });
    const hBehind = sampleTerrainHeight(terrain, {
      x: frame.up.x - frame.forward.x * eps,
      y: frame.up.y - frame.forward.y * eps,
      z: frame.up.z - frame.forward.z * eps,
    });
    const grade = (hAhead - hBehind) / (2 * HILL_SLOPE_STEP);
    car.vf = Math.max(-MAX_REVERSE, Math.min(activeMaxSpeed, car.vf - grade * HILL_SLOPE_GRAVITY * dt));
  }
  const disp = {
    x: (frame.forward.x * car.vf - frame.right.x * car.vl) * dt,
    y: (frame.forward.y * car.vf - frame.right.y * car.vl) * dt,
    z: (frame.forward.z * car.vf - frame.right.z * car.vl) * dt,
  };
  const moved = advanceOnSphere(car.pos, disp, [frame.forward], planetRadius);
  car.pos = moved.pos;
  car.forward = moved.vectors[0];
  if (opts.layout) {
    stepCarElevation(car, opts.layout, dt, planetRadius);
  }
  return car;
}

/**
 * Step Car vertical surface elevation across Story 2 elevated expressways, merge ramps,
 * Story 2->3 sky-ramps, and Story 3 rooftop pads, with smooth gravity drop-off when
 * leaving an elevated edge (ticket #118).
 */
export function stepCarElevation(car, layout, dt, planetRadius = PLANET_RADIUS) {
  const currentElev = Number.isFinite(car.elevationOffset) ? car.elevationOffset : 0;
  const surf = sampleVerticalSurfaceHeight(layout, car.pos, currentElev, planetRadius);
  if (surf.onStructure) {
    if (currentElev <= surf.heightOffset + 0.35) {
      car.elevationOffset = surf.heightOffset;
      car.elevationVy = 0;
    } else {
      car.elevationVy = (car.elevationVy ?? 0) - GRAVITY * dt;
      const next = currentElev + car.elevationVy * dt;
      if (next <= surf.heightOffset) {
        car.elevationOffset = surf.heightOffset;
        car.elevationVy = 0;
      } else {
        car.elevationOffset = next;
      }
    }
    car.elevationSlope = surf.slope;
    car.onVerticalStructure = true;
    car.verticalLandmarkId = surf.landmarkId;
  } else {
    if (currentElev > 0) {
      car.elevationVy = (car.elevationVy ?? 0) - GRAVITY * dt;
      const next = currentElev + car.elevationVy * dt;
      if (next <= 0) {
        car.elevationOffset = 0;
        car.elevationVy = 0;
      } else {
        car.elevationOffset = next;
      }
    } else {
      car.elevationOffset = 0;
      car.elevationVy = 0;
    }
    car.elevationSlope = 0;
    car.onVerticalStructure = false;
    car.verticalLandmarkId = null;
  }
  return car;
}

/**
 * Is the On-foot player within great-circle enter range of the Car on the sphere?
 * @param {{ pos: { x: number, y: number, z: number } }} player
 * @param {{ pos: { x: number, y: number, z: number } }} car
 * @param {number} [radius]
 * @param {number} [planetRadius]
 */
export function nearCarOnSphere(player, car, radius = ENTER_RADIUS, planetRadius = PLANET_RADIUS) {
  if (Math.abs((player?.y ?? 0) - (car?.elevationOffset ?? 0)) > 3.0) return false;
  return greatCircleDistance(player.pos, car.pos, planetRadius) <= radius;
}

/**
 * Return the nearest Car within `radius` of the On-foot player on the sphere, or null (ticket #45).
 * @template {{ pos: { x: number, y: number, z: number } }} T
 * @param {{ pos: { x: number, y: number, z: number } }} player
 * @param {T[]} cars
 * @param {number} [radius]
 * @param {number} [planetRadius]
 * @returns {T | null}
 */
export function findNearestEnterableCar(player, cars, radius = ENTER_RADIUS, planetRadius = PLANET_RADIUS) {
  let best = null;
  let bestDist = radius;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c.wrecked) continue;
    if (Math.abs((player?.y ?? 0) - (c.elevationOffset ?? 0)) > 3.0) continue;
    const d = greatCircleDistance(player.pos, c.pos, planetRadius);
    if (d <= bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Where the player stands on the sphere when exiting the Car: EXIT_DISTANCE
 * meters to the Car's right (matching flat exitPosition at heading 0 -> -x).
 * @param {{ pos: { x: number, y: number, z: number }, forward: { x: number, y: number, z: number } }} car
 * @param {number} [planetRadius]
 */
export function exitPositionOnSphere(car, planetRadius = PLANET_RADIUS) {
  const frame = localFrame(car.pos, car.forward);
  return moveOnSphere(
    car.pos,
    {
      x: frame.right.x * EXIT_DISTANCE,
      y: frame.right.y * EXIT_DISTANCE,
      z: frame.right.z * EXIT_DISTANCE,
    },
    planetRadius,
  );
}

/**
 * Park the Car in place on the sphere and place the player grounded On foot
 * beside it (ticket #44).
 * @param {{ pos: { x: number, y: number, z: number }, forward: { x: number, y: number, z: number }, y?: number, vy?: number, airborne?: boolean, pitch?: number }} player
 * @param {ReturnType<typeof createCarOnSphere>} car
 * @param {number} [planetRadius]
 */
export function exitCarOnSphere(player, car, planetRadius = PLANET_RADIUS, opts = {}) {
  car.vf = 0;
  car.vl = 0;
  car.drifting = false;
  resetCarDriftBoost(car);
  player.pos = opts.exitPos ? { ...opts.exitPos } : exitPositionOnSphere(car, planetRadius);
  player.forward = localFrame(player.pos, car.forward).forward;
  const baseElev = Number.isFinite(car.elevationOffset) ? car.elevationOffset : 0;
  if (Number.isFinite(opts.hopSpeed) && opts.hopSpeed > 0) {
    player.y = Math.max(baseElev + 0.02, opts.startY ?? (baseElev + 0.02));
    player.groundElevation = baseElev;
    player.vy = opts.hopSpeed;
    player.airborne = true;
    player.pitch = 0;
  } else {
    groundPlayer(player);
    player.y = baseElev;
    player.groundElevation = baseElev;
  }
}

/**
 * Project a colliding Car's velocity tangentially along an obstacle's outward
 * unit normal and deflect a share of the absorbed inward speed along the
 * tangent so glancing and low-speed unstuck impacts slide free (ticket #79).
 * @param {ReturnType<typeof createCarOnSphere>} car
 * @param {{ x: number, y: number, z: number }} outNormal unit outward tangent normal at `car.pos`
 */
const WEDGE_DEFLECT_RAD = 0.55;
const DEAD_ON_DEFLECT_RAD = 0.02;
const STEEP_PIN_DEFLECT_RAD = 0.012;
const WEDGE_POP_FACTOR = 0.25;
const WEDGE_POP_MIN = 1.2;

export function slideCarVelocityAlongNormal(car, outNormal, opts = {}) {
  const carFrame = localFrame(car.pos, car.forward);
  const vx = carFrame.forward.x * car.vf - carFrame.right.x * car.vl;
  const vy = carFrame.forward.y * car.vf - carFrame.right.y * car.vl;
  const vz = carFrame.forward.z * car.vf - carFrame.right.z * car.vl;
  const vn = vx * outNormal.x + vy * outNormal.y + vz * outNormal.z;
  if (vn >= 0) {
    return { impactSpeed: 0, highSpeed: false, cancelledDrift: false, deflected: false };
  }

  let tx = vx - outNormal.x * vn;
  let ty = vy - outNormal.y * vn;
  let tz = vz - outNormal.z * vn;
  const tanSpeed = Math.hypot(tx, ty, tz);
  const impactSpeed = -vn;
  const cancelThreshold = opts.wallCancelSpeed ?? DRIFT_BOOST_WALL_CANCEL_SPEED;
  const highSpeed = impactSpeed >= cancelThreshold;
  let cancelledDrift = false;
  if (highSpeed) {
    const hadCharge = (car.driftCharge ?? 0) > 0 || (car.driftBoostTier ?? 0) > 0;
    car.driftCharge = 0;
    car.driftBoostTier = 0;
    car.driftChargeGrace = 0;
    car._wasHandbrakeCharging = false;
    cancelledDrift = hadCharge;
    // Tactile outward deflection bump without draining Car health (ticket #119).
    const bump = Math.min(2.4, impactSpeed * 0.14);
    tx += outNormal.x * bump;
    ty += outNormal.y * bump;
    tz += outNormal.z * bump;
  }

  let deflectAngle = 0;
  if (impactSpeed > 0.05) {
    const fDotN = dot(carFrame.forward, outNormal);
    let steerDir = projectTangent(carFrame.forward, outNormal, 1e-3);
    let deadOnFallback = false;
    if (!steerDir) {
      steerDir = projectTangent(carFrame.right, outNormal);
      deadOnFallback = Boolean(steerDir);
    }

    const dir =
      tanSpeed > 1e-3
        ? { x: tx / tanSpeed, y: ty / tanSpeed, z: tz / tanSpeed }
        : steerDir;
    if (dir) {
      const glanceBoost =
        tanSpeed <= 1e-3 && deadOnFallback
          ? Math.min(Math.max(impactSpeed * 0.2, 0.6), 1.0)
          : impactSpeed * 0.35;
      tx += dir.x * glanceBoost;
      ty += dir.y * glanceBoost;
      tz += dir.z * glanceBoost;
      const steepPin = fDotN < -0.5 && tanSpeed < 0.5;
      if ((deadOnFallback || opts.wedge || steepPin) && steerDir) {
        const sign = dot(steerDir, carFrame.right) >= 0 ? -1 : 1;
        deflectAngle =
          sign * (opts.wedge ? WEDGE_DEFLECT_RAD : deadOnFallback ? DEAD_ON_DEFLECT_RAD : STEEP_PIN_DEFLECT_RAD);
      }
      if (opts.wedge) {
        // Pop slightly outward from a multi-obstacle V-wedge so velocity is not
        // killed back into the opposite collider on the next tick.
        const wedgePop = Math.max(impactSpeed * WEDGE_POP_FACTOR, WEDGE_POP_MIN);
        tx += outNormal.x * wedgePop;
        ty += outNormal.y * wedgePop;
        tz += outNormal.z * wedgePop;
      }
    }
  }

  if (deflectAngle !== 0) {
    car.forward = rotateInTangentPlane(carFrame.forward, carFrame.up, deflectAngle);
  }
  const finalFrame = deflectAngle !== 0 ? localFrame(car.pos, car.forward) : carFrame;
  const nextVf = tx * finalFrame.forward.x + ty * finalFrame.forward.y + tz * finalFrame.forward.z;
  const nextVl = -(tx * finalFrame.right.x + ty * finalFrame.right.y + tz * finalFrame.right.z);
  car.vf = Math.abs(nextVf) < 1e-12 ? 0 : nextVf;
  car.vl = Math.abs(nextVl) < 1e-12 ? 0 : nextVl;
  const impactResult = {
    impactSpeed,
    highSpeed,
    cancelledDrift,
    deflected: impactSpeed > 0.05,
    normal: outNormal,
  };
  car.lastWallImpact = impactResult;
  return impactResult;
}

/**
 * Enter the parked Car if the On-foot player is within ENTER_RADIUS on the
 * sphere (ticket #44). Returns `true` when entered, `false` otherwise.
 * @param {{ pos: { x: number, y: number, z: number }, y?: number, vy?: number, airborne?: boolean, pitch?: number }} player
 * @param {ReturnType<typeof createCarOnSphere>} car
 * @param {number} [planetRadius]
 * @returns {boolean}
 */
export function tryEnterCarOnSphere(player, car, planetRadius = PLANET_RADIUS) {
  if (car.wrecked) return false;
  if (!nearCarOnSphere(player, car, ENTER_RADIUS, planetRadius)) return false;
  resetCarDriftBoost(car);
  groundPlayer(player);
  return true;
}
