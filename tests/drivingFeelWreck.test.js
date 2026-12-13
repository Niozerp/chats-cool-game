import { describe, it, expect } from 'vitest';
import {
  BASE_CAR_STATS,
  CAR_VARIANTS,
  DRIFT_BOOST_TIER1_DURATION,
  DRIFT_BOOST_TIER1_FOV,
  DRIFT_BOOST_TIER1_SPEED_BONUS,
  DRIFT_BOOST_TIER1_TIME,
  DRIFT_BOOST_TIER2_DURATION,
  DRIFT_BOOST_TIER2_FOV,
  DRIFT_BOOST_TIER2_SPEED_BONUS,
  DRIFT_BOOST_TIER2_TIME,
  createCarOnSphere,
  exitCarOnSphere,
  getCarPassiveModifiers,
  resetCarDriftBoost,
  stepCarOnSphere,
} from '../src/game/carModel.js';
import { createPlayerOnSphere } from '../src/game/player.js';
import { PLANET_RADIUS, localFrame, moveOnSphere } from '../src/game/sphere.js';
import {
  BUILDING_COLLISION_RADIUS,
  WRECK_EJECT_INVULN_SECONDS,
  WRECK_HITSTOP_MS,
  WRECK_WARNING_THRESHOLD,
  findClearEjectPosition,
  isCarInWreckWarning,
  resolveCarObstacleCollision,
  stepCarDamage,
  stepPlayerHearts,
} from '../src/game/survival.js';
import { isInsideYard, resolvePlayerYardCollision } from '../src/game/yard.js';
import { createZombieSwarm, spawnZombie } from '../src/game/zombies.js';
import { greatCircleDistance } from '../src/game/sphere.js';
import { createYardSpec, resolveCarYardCollision } from '../src/game/yard.js';
import { createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import * as THREE from 'three';
import { play } from '../src/ui/menus.js';
import { createCameraShake, triggerCameraShake } from '../src/game/settings.js';
import {
  CAMERA_SHAKE_TIERS,
  TOUCH_SHAKE_SCALE,
  computeTargetFov,
  createCameraRig,
  triggerTieredCameraShake,
} from '../src/render/cameraRig.js';
import {
  DRIFT_SPARK_COLORS,
  createCarRenderer,
  createCarSuspensionState,
  stepCarSuspension,
  triggerSuspensionBounce,
} from '../src/render/carRenderer.js';

const DT = 1 / 60;
const ORIGIN = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

function stepTicks(car, input, seconds, stats = BASE_CAR_STATS, opts = {}) {
  const ticks = Math.round(seconds / DT);
  let lastTriggered = null;
  for (let i = 0; i < ticks; i++) {
    stepCarOnSphere(car, input, DT, stats, PLANET_RADIUS, null, opts);
    if (car.lastBoostTriggered) lastTriggered = car.lastBoostTriggered;
  }
  return lastTriggered;
}

describe('2-tier Drift Boost (ticket #119)', () => {
  it('charges Tier 1 after 0.8 s and Tier 2 after 1.8 s of active Drifting above 4 m/s, and fires the speed burst on release', () => {
    expect(DRIFT_BOOST_TIER1_TIME).toBe(0.8);
    expect(DRIFT_BOOST_TIER2_TIME).toBe(1.8);
    expect(DRIFT_BOOST_TIER1_SPEED_BONUS).toBe(0.22);
    expect(DRIFT_BOOST_TIER2_SPEED_BONUS).toBe(0.38);
    expect(DRIFT_BOOST_TIER1_DURATION).toBe(0.75);
    expect(DRIFT_BOOST_TIER2_DURATION).toBe(1.35);
    expect(DRIFT_BOOST_TIER1_FOV).toBe(3);
    expect(DRIFT_BOOST_TIER2_FOV).toBe(5);

    // Tier 1 charge and release
    const carT1 = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    stepTicks(carT1, { throttle: 1, steer: 0, handbrake: false }, 1.2, BASE_CAR_STATS, { onRoad: true });
    // Drift actively for 0.6 s -> not yet Tier 1
    stepTicks(carT1, { throttle: 1, steer: 0.6, handbrake: true }, 0.6, BASE_CAR_STATS, { onRoad: true });
    expect(carT1.drifting).toBe(true);
    expect(carT1.driftBoostTier).toBe(0);
    // Drift another 0.35 s (total ~0.95 s > 0.8 s) -> Tier 1 charged
    stepTicks(carT1, { throttle: 1, steer: 0.6, handbrake: true }, 0.35, BASE_CAR_STATS, { onRoad: true });
    expect(carT1.driftBoostTier).toBe(1);
    expect(carT1.driftCharge).toBeGreaterThanOrEqual(0.8);

    // Release Drift -> fires Tier 1 burst (+22% top speed for 0.75 s, +3 deg FOV)
    const ev1 = stepTicks(carT1, { throttle: 1, steer: 0, handbrake: false }, 0.05, BASE_CAR_STATS, { onRoad: true });
    expect(ev1).toMatchObject({
      tier: 1,
      speedBonus: 0.22,
      duration: 0.75,
      fovBonus: 3,
    });
    expect(carT1.boostTier).toBe(1);
    expect(carT1.boostSpeedBonus).toBeCloseTo(0.22, 5);
    expect(carT1.driftCharge).toBe(0);
    expect(carT1.driftBoostTier).toBe(0);

    // During Tier 1 boost, top speed exceeds base maxSpeed (20 m/s) up toward 24.4 m/s
    stepTicks(carT1, { throttle: 1, steer: 0, handbrake: false }, 0.45, BASE_CAR_STATS, { onRoad: true });
    expect(carT1.vf).toBeGreaterThan(BASE_CAR_STATS.maxSpeed * 1.12);
    expect(carT1.vf).toBeLessThanOrEqual(BASE_CAR_STATS.maxSpeed * 1.22 + 0.01);

    // After boost expires, boost state resets cleanly
    stepTicks(carT1, { throttle: 1, steer: 0, handbrake: false }, 0.5, BASE_CAR_STATS, { onRoad: true });
    expect(carT1.boostTimer).toBe(0);
    expect(carT1.boostTier).toBe(0);
    expect(carT1.boostSpeedBonus).toBe(0);

    // Tier 2 charge (2.0 s > 1.8 s) and release (+38% top speed for 1.35 s, +5 deg FOV)
    const carT2 = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    stepTicks(carT2, { throttle: 1, steer: 0, handbrake: false }, 1.2, BASE_CAR_STATS, { onRoad: true });
    stepTicks(carT2, { throttle: 1, steer: 0.55, handbrake: true }, 2.0, BASE_CAR_STATS, { onRoad: true });
    expect(carT2.driftBoostTier).toBe(2);
    const ev2 = stepTicks(carT2, { throttle: 1, steer: 0, handbrake: false }, 0.05, BASE_CAR_STATS, { onRoad: true });
    expect(ev2).toMatchObject({
      tier: 2,
      speedBonus: 0.38,
      duration: 1.35,
      fovBonus: 5,
    });
    stepTicks(carT2, { throttle: 1, steer: 0, handbrake: false }, 0.7, BASE_CAR_STATS, { onRoad: true });
    expect(carT2.vf).toBeGreaterThan(BASE_CAR_STATS.maxSpeed * 1.28);
    expect(carT2.vf).toBeLessThanOrEqual(BASE_CAR_STATS.maxSpeed * 1.38 + 0.01);
  });

  it('does not charge Drift Boost below 4 m/s and resets transients on exit or explicit reset', () => {
    const slowCar = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    slowCar.vf = 3.0;
    slowCar.vl = 1.0;
    stepTicks(slowCar, { throttle: 0, steer: 1, handbrake: true }, 1.0, BASE_CAR_STATS, { onRoad: true });
    expect(slowCar.driftCharge).toBe(0);
    expect(slowCar.driftBoostTier).toBe(0);

    const car = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    stepTicks(car, { throttle: 1, steer: 0, handbrake: false }, 1.2, BASE_CAR_STATS, { onRoad: true });
    stepTicks(car, { throttle: 1, steer: 0.6, handbrake: true }, 1.0, BASE_CAR_STATS, { onRoad: true });
    expect(car.driftBoostTier).toBe(1);
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    exitCarOnSphere(player, car, PLANET_RADIUS);
    expect(car.driftCharge).toBe(0);
    expect(car.driftBoostTier).toBe(0);
    expect(car.boostTimer).toBe(0);
    expect(car.boostTier).toBe(0);

    car.boostTimer = 0.5;
    car.boostTier = 2;
    car.driftCharge = 1.1;
    resetCarDriftBoost(car);
    expect(car.driftCharge).toBe(0);
    expect(car.boostTimer).toBe(0);
    expect(car.boostTier).toBe(0);
    expect(car.boostSpeedBonus).toBe(0);
  });

  it('honors Turbo Coupe (1.25x charge rate, 1.30x duration) and Drift Specialist (1.20x charge window) passives', () => {
    const turboPassives = getCarPassiveModifiers('turbo');
    const turboCar = createCarOnSphere(ORIGIN, FORWARD, CAR_VARIANTS.turbo);
    const baseCar = createCarOnSphere(ORIGIN, FORWARD, CAR_VARIANTS.turbo);
    stepTicks(turboCar, { throttle: 1, steer: 0, handbrake: false }, 1.2, CAR_VARIANTS.turbo, { onRoad: true });
    stepTicks(baseCar, { throttle: 1, steer: 0, handbrake: false }, 1.2, CAR_VARIANTS.turbo, { onRoad: true });

    // After 0.72 s of drifting: Turbo Coupe (0.72 * 1.25 = 0.90 >= 0.8) reaches Tier 1 while neutral stays Tier 0
    stepTicks(turboCar, { throttle: 1, steer: 0.55, handbrake: true }, 0.72, CAR_VARIANTS.turbo, {
      onRoad: true,
      driftBoostChargeRateMultiplier: turboPassives.driftBoostChargeRateMultiplier,
      driftBoostDurationMultiplier: turboPassives.driftBoostDurationMultiplier,
    });
    stepTicks(baseCar, { throttle: 1, steer: 0.55, handbrake: true }, 0.72, CAR_VARIANTS.turbo, {
      onRoad: true,
    });
    expect(turboCar.driftBoostTier).toBe(1);
    expect(baseCar.driftBoostTier).toBe(0);

    // Releasing Turbo Coupe Tier 1 grants 1.30x duration (0.75 * 1.3 = 0.975 s)
    const turboEv = stepTicks(turboCar, { throttle: 1, steer: 0, handbrake: false }, 0.05, CAR_VARIANTS.turbo, {
      onRoad: true,
      driftBoostChargeRateMultiplier: turboPassives.driftBoostChargeRateMultiplier,
      driftBoostDurationMultiplier: turboPassives.driftBoostDurationMultiplier,
    });
    expect(turboEv.tier).toBe(1);
    expect(turboEv.duration).toBeCloseTo(DRIFT_BOOST_TIER1_DURATION * 1.3, 4);

    // Drift Specialist 1.20x wider charge window lets charging persist at lower drift speed (~3.6 m/s > 4/1.2)
    const driftyPassives = getCarPassiveModifiers('drifty');
    const driftyCar = createCarOnSphere(ORIGIN, FORWARD, CAR_VARIANTS.drifty);
    const neutralCar = createCarOnSphere(ORIGIN, FORWARD, CAR_VARIANTS.drifty);
    driftyCar.vf = 3.7;
    driftyCar.vl = 1.2;
    driftyCar.drifting = true;
    neutralCar.vf = 3.7;
    neutralCar.vl = 1.2;
    neutralCar.drifting = true;
    stepCarOnSphere(driftyCar, { throttle: 0.4, steer: 0.6, handbrake: true }, DT, CAR_VARIANTS.drifty, PLANET_RADIUS, null, {
      onRoad: true,
      driftBoostChargeWindowMultiplier: driftyPassives.driftBoostChargeWindowMultiplier,
    });
    stepCarOnSphere(neutralCar, { throttle: 0.4, steer: 0.6, handbrake: true }, DT, CAR_VARIANTS.drifty, PLANET_RADIUS, null, {
      onRoad: true,
    });
    expect(driftyCar.driftCharge).toBeGreaterThan(0);
    expect(neutralCar.driftCharge).toBe(0);
  });
});

describe('High-speed solid obstacle deflection & Drift Boost cancel (ticket #119)', () => {
  it('cancels an active Drift Boost charge on high-speed building impact without draining Car health', () => {
    const buildingPos = { x: 0, y: 1, z: 0 };
    const frame = localFrame(buildingPos, FORWARD);
    const layout = {
      towns: [{
        center: frame.up,
        padRadius: 60,
        restaurant: null,
        shops: [{ pos: frame.up, forward: frame.forward }],
        houses: [],
        trees: [],
      }],
      farmhouses: [],
    };
    const carPos = moveOnSphere(
      buildingPos,
      { x: 0, y: 0, z: -(BUILDING_COLLISION_RADIUS - 0.35) },
      PLANET_RADIUS,
    );
    const car = createCarOnSphere(carPos, FORWARD, BASE_CAR_STATS);
    car.vf = 14;
    car.drifting = true;
    car.driftCharge = 1.2;
    car.driftBoostTier = 1;
    const startHealth = car.health;

    const hit = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    expect(hit.collided).toBe(true);
    expect(hit.highSpeedImpact).toBe(true);
    expect(hit.impactSpeed).toBeGreaterThanOrEqual(6);
    expect(hit.cancelledDrift).toBe(true);
    expect(car.driftCharge).toBe(0);
    expect(car.driftBoostTier).toBe(0);
    expect(car.health).toBe(startHealth);
  });

  it('cancels active Drift Boost charge on high-speed Yard fence impact with zero Car health loss', () => {
    const yard = createYardSpec({
      id: 'yard-wall-cancel',
      location: 'town',
      townId: 'town-0',
      gatePos: ORIGIN,
      gateForward: FORWARD,
      gateToDoor: 14,
      houseAsset: 'building-type-a',
      customerAsset: 'character-b',
    });
    const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
    const car = createCarOnSphere(yard.gatePos, intoGate, BASE_CAR_STATS);
    car.vf = 13;
    car.drifting = true;
    car.driftCharge = 1.5;
    car.driftBoostTier = 1;
    const startHealth = car.health;

    const res = resolveCarYardCollision(car, [yard], PLANET_RADIUS);
    expect(res.collided).toBe(true);
    expect(car.driftCharge).toBe(0);
    expect(car.driftBoostTier).toBe(0);
    expect(car.lastWallImpact?.cancelledDrift).toBe(true);
    expect(car.lastWallImpact?.highSpeed).toBe(true);
    expect(car.health).toBe(startHealth);
  });

  it('emits onCarCollision with cancelledDrift and highSpeed via simulation without draining Car health', () => {
    const state = createRunState({ seed: 42 });
    const events = [];
    const feedback = createFeedbackRouter([{
      onCarCollision: (e) => events.push(e),
      onDriftBoost: (e) => events.push({ kind: 'boost', ...e }),
    }]);
    const sim = createSimulation({ state, feedback, storage: null });
    state.menu = play();
    sim.applyPlanet();
    const building = state.planet.layout.towns[0].shops[0];
    const car = state.activeCar;
    const bFrame = localFrame(building.pos, building.forward);
    car.pos = moveOnSphere(
      building.pos,
      { x: bFrame.forward.x * (BUILDING_COLLISION_RADIUS - 0.25), y: bFrame.forward.y * (BUILDING_COLLISION_RADIUS - 0.25), z: bFrame.forward.z * (BUILDING_COLLISION_RADIUS - 0.25) },
      state.planet.radius,
    );
    car.forward = { x: -bFrame.forward.x, y: -bFrame.forward.y, z: -bFrame.forward.z };
    car.vf = 15;
    car.drifting = true;
    car.driftCharge = 1.1;
    car.driftBoostTier = 1;
    const hpBefore = car.health;

    sim.stepSimulation(
      {
        drive: { throttle: 1, steer: 0.4, handbrake: true },
        walk: { moveX: 0, moveZ: 0 },
        aimPoint: null,
        aimYaw: null,
        aimActive: false,
        fire: false,
        action: false,
        jump: false,
      },
      DT,
      { activeBackend: 'desktop', clearAction() {}, clearJump() {} },
    );
    expect(car.health).toBe(hpBefore);
    expect(car.driftCharge).toBe(0);
    expect(car.driftBoostTier).toBe(0);
    const colEv = events.find((e) => e.kind === 'building');
    expect(colEv).toBeTruthy();
    expect(colEv.highSpeed).toBe(true);
    expect(colEv.cancelledDrift).toBe(true);
  });
});

describe('Kinetic chase camera & 3-tier camera shake (ticket #119)', () => {
  function makeCameraTestRig(driving = true, overrides = {}) {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1500);
    let projUpdates = 0;
    const origUpdateProj = camera.updateProjectionMatrix.bind(camera);
    camera.updateProjectionMatrix = () => {
      projUpdates++;
      origUpdateProj();
    };
    const scene = { fog: { near: 10, far: 100 } };
    const rig = createCameraRig({ camera, scene });
    const car = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const state = {
      driving,
      activeCar: car,
      player,
      viewForward: { ...FORWARD },
      planet: { radius: PLANET_RADIUS, terrain: null },
      cameraShake: createCameraShake(),
      settings: { cameraShake: true, reducedMotion: false, ...(overrides.settings ?? {}) },
      menu: { screen: 'playing' },
    };
    return { camera, scene, rig, state, getProjUpdates: () => projUpdates };
  }

  it('preserves Desktop/Gamepad (12/8, 9/6) and Touch (8/5, 6/3.8) base presets and eases smoothly on enter/exit', () => {
    const { rig, state } = makeCameraTestRig(true);
    rig.updateCamera(state, 'desktop', 1 / 60);
    expect(rig.getCameraState().dist).toBeCloseTo(12, 3);
    expect(rig.getCameraState().height).toBeCloseTo(8, 3);

    // Exit Car -> eases smoothly instead of teleporting in 1 frame
    state.driving = false;
    rig.updateCamera(state, 'desktop', 0.05);
    const mid = rig.getCameraState();
    expect(mid.dist).toBeLessThan(12);
    expect(mid.dist).toBeGreaterThan(9);
    expect(mid.height).toBeLessThan(8);
    expect(mid.height).toBeGreaterThan(6);

    // Converges cleanly to On-foot preset (9/6)
    for (let i = 0; i < 60; i++) rig.updateCamera(state, 'desktop', 1 / 60);
    expect(rig.getCameraState().dist).toBeCloseTo(9, 2);
    expect(rig.getCameraState().height).toBeCloseTo(6, 2);

    // Touch presets: 8/5 driving, 6/3.8 On foot
    rig.reset();
    state.driving = true;
    rig.updateCamera(state, 'touch', 1 / 60);
    expect(rig.getCameraState().dist).toBeCloseTo(8, 3);
    expect(rig.getCameraState().height).toBeCloseTo(5, 3);
    state.driving = false;
    for (let i = 0; i < 80; i++) rig.updateCamera(state, 'touch', 1 / 60);
    expect(rig.getCameraState().dist).toBeCloseTo(6, 2);
    expect(rig.getCameraState().height).toBeCloseTo(3.8, 2);
  });

  it('widens FOV dynamically with speed and Drift Boost, clamps Touch to +4 deg, and zeroes under Reduced Motion', () => {
    const baseFov = 70;
    // Idle / On foot stays at base FOV
    expect(computeTargetFov({ baseFov, speed: 0, maxSpeed: 20, boostTier: 0, boostTimer: 0, driving: true, activeBackend: 'desktop', reducedMotion: false })).toBe(70);
    expect(computeTargetFov({ baseFov, speed: 15, maxSpeed: 20, boostTier: 2, boostTimer: 1, driving: false, activeBackend: 'desktop', reducedMotion: false })).toBe(70);

    // Desktop/Gamepad speed + Tier 1 (+3) & Tier 2 (+5) within +6..+8 deg cap
    const desktopT1 = computeTargetFov({ baseFov, speed: 20, maxSpeed: 20, boostTier: 1, boostTimer: 0.5, driving: true, activeBackend: 'desktop', reducedMotion: false });
    const desktopT2 = computeTargetFov({ baseFov, speed: 26, maxSpeed: 20, boostTier: 2, boostTimer: 1.0, driving: true, activeBackend: 'gamepad', reducedMotion: false });
    expect(desktopT1).toBeCloseTo(76, 3);
    expect(desktopT2).toBeCloseTo(78, 3);
    expect(desktopT2 - baseFov).toBeLessThanOrEqual(8);

    // Touch clamped cleanly to +3..+4 deg max
    const touchT1 = computeTargetFov({ baseFov, speed: 20, maxSpeed: 20, boostTier: 1, boostTimer: 0.5, driving: true, activeBackend: 'touch', reducedMotion: false });
    const touchT2 = computeTargetFov({ baseFov, speed: 28, maxSpeed: 20, boostTier: 2, boostTimer: 1.0, driving: true, activeBackend: 'touch', reducedMotion: false });
    expect(touchT1 - baseFov).toBeGreaterThanOrEqual(3);
    expect(touchT1 - baseFov).toBeLessThanOrEqual(4);
    expect(touchT2 - baseFov).toBeLessThanOrEqual(4);

    // Reduced Motion disables dynamic FOV kick
    expect(computeTargetFov({ baseFov, speed: 28, maxSpeed: 20, boostTier: 2, boostTimer: 1.0, driving: true, activeBackend: 'desktop', reducedMotion: true })).toBe(baseFov);

    // Integration with cameraRig applies smoothed FOV, look-ahead, and drift yaw swing
    const { camera, rig, state, getProjUpdates } = makeCameraTestRig(true);
    state.activeCar.vf = 24;
    state.activeCar.vl = 6;
    state.activeCar.drifting = true;
    state.activeCar.boostTier = 2;
    state.activeCar.boostTimer = 1.0;
    for (let i = 0; i < 30; i++) rig.updateCamera(state, 'desktop', 1 / 60);
    expect(camera.fov).toBeGreaterThan(74);
    expect(camera.fov).toBeLessThanOrEqual(78.01);
    expect(getProjUpdates()).toBeGreaterThan(0);
    expect(rig.getCameraState().lookAheadDist).toBeGreaterThan(1.5);
    expect(Math.abs(rig.getCameraState().driftYaw)).toBeGreaterThan(0.03);
    expect(Math.abs(rig.getCameraState().driftYaw)).toBeLessThanOrEqual(0.18);
  });

  it('scales 3-tier camera shake lighter on Touch and strictly zeroes shake when cameraShake is off or reducedMotion is on', () => {
    expect(CAMERA_SHAKE_TIERS.heavy.intensity).toBeGreaterThan(CAMERA_SHAKE_TIERS.medium.intensity);
    expect(CAMERA_SHAKE_TIERS.medium.intensity).toBeGreaterThan(CAMERA_SHAKE_TIERS.light.intensity);
    expect(TOUCH_SHAKE_SCALE).toBeCloseTo(0.6, 5);

    const desktopShake = createCameraShake();
    const touchShake = createCameraShake();
    triggerTieredCameraShake(desktopShake, 'heavy', { settings: { cameraShake: true, reducedMotion: false }, activeBackend: 'desktop' });
    triggerTieredCameraShake(touchShake, 'heavy', { settings: { cameraShake: true, reducedMotion: false }, activeBackend: 'touch' });
    expect(touchShake.intensity).toBeCloseTo(desktopShake.intensity * TOUCH_SHAKE_SCALE, 5);

    // Disabled cameraShake or enabled reducedMotion prevents trigger AND zeroes updateCamera shake
    const offShake = createCameraShake();
    expect(triggerTieredCameraShake(offShake, 'heavy', { settings: { cameraShake: false, reducedMotion: false }, activeBackend: 'desktop' })).toBe(false);
    expect(offShake.intensity).toBe(0);

    const reducedShake = createCameraShake();
    expect(triggerTieredCameraShake(reducedShake, 'heavy', { settings: { cameraShake: true, reducedMotion: true }, activeBackend: 'desktop' })).toBe(false);
    expect(reducedShake.intensity).toBe(0);

    // Even if raw triggerCameraShake was called directly, cameraRig strictly zeroes shake under reducedMotion
    const { rig, state } = makeCameraTestRig(true, { settings: { cameraShake: true, reducedMotion: true } });
    triggerCameraShake(state.cameraShake, 0.7, 0.35);
    rig.updateCamera(state, 'desktop', 0.05);
    expect(rig.getCameraState().shakeOffset).toEqual({ x: 0, y: 0 });
  });
});

describe('Car suspension math & Drift Boost spark colors (ticket #119)', () => {
  it('produces nose-up squat on accel/boost, nose-down dive on brake, stronger body roll in Drifts, and spring landing/enter bounce', () => {
    expect(DRIFT_SPARK_COLORS).toEqual({ tier1: 0xfbbf24, tier2: 0xff5757 });

    // Acceleration & Boost squat (nose up -> negative rotation.x)
    const accelSusp = createCarSuspensionState();
    const car = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    car.vf = 4;
    stepCarSuspension(accelSusp, car, { throttle: 1, steer: 0 }, DT, { terrainH: 0 });
    car.vf = 14;
    car.boostTier = 2;
    car.boostTimer = 0.8;
    for (let i = 0; i < 6; i++) {
      car.vf += 0.35;
      stepCarSuspension(accelSusp, car, { throttle: 1, steer: 0 }, DT, { terrainH: 0 });
    }
    expect(accelSusp.pitch).toBeLessThan(-0.02);

    // Braking dive (nose down -> positive rotation.x)
    const brakeSusp = createCarSuspensionState();
    const brakeCar = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    brakeCar.vf = 18;
    stepCarSuspension(brakeSusp, brakeCar, { throttle: 0, steer: 0 }, DT, { terrainH: 0 });
    for (let i = 0; i < 6; i++) {
      brakeCar.vf -= 0.45;
      stepCarSuspension(brakeSusp, brakeCar, { throttle: -1, steer: 0 }, DT, { terrainH: 0 });
    }
    expect(brakeSusp.pitch).toBeGreaterThan(0.02);

    // Corner roll vs Drift roll (Drift leans more strongly)
    const gripSusp = createCarSuspensionState();
    const driftSusp = createCarSuspensionState();
    const gripCar = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    const driftCar = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    gripCar.vf = 14;
    driftCar.vf = 14;
    driftCar.vl = 4;
    driftCar.drifting = true;
    for (let i = 0; i < 20; i++) {
      stepCarSuspension(gripSusp, gripCar, { throttle: 1, steer: 1 }, DT, { terrainH: 0 });
      stepCarSuspension(driftSusp, driftCar, { throttle: 1, steer: 1 }, DT, { terrainH: 0 });
    }
    expect(Math.abs(gripSusp.roll)).toBeGreaterThan(0.03);
    expect(Math.abs(driftSusp.roll)).toBeGreaterThan(Math.abs(gripSusp.roll) * 1.5);

    // Slope crest landing bounce & enter/exit dip bounce spring-damped settle
    const crestSusp = createCarSuspensionState();
    const crestCar = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    crestCar.vf = 16;
    // Climb quickly up a hill crest then drop over the crest
    stepCarSuspension(crestSusp, crestCar, { throttle: 1, steer: 0 }, DT, { terrainH: 0.0 });
    stepCarSuspension(crestSusp, crestCar, { throttle: 1, steer: 0 }, DT, { terrainH: 0.12 });
    stepCarSuspension(crestSusp, crestCar, { throttle: 1, steer: 0 }, DT, { terrainH: 0.02 });
    stepCarSuspension(crestSusp, crestCar, { throttle: 1, steer: 0 }, DT, { terrainH: 0.0 });
    expect(Math.abs(crestSusp.yOffset) + Math.abs(crestSusp.yVel)).toBeGreaterThan(0.05);

    // Enter/exit bounce impulse dips and settles back near 0
    const bounceSusp = createCarSuspensionState();
    triggerSuspensionBounce(bounceSusp, -1.6);
    stepCarSuspension(bounceSusp, crestCar, { throttle: 0, steer: 0 }, 0.05, { terrainH: 0 });
    expect(bounceSusp.yOffset).toBeLessThan(-0.02);
    for (let i = 0; i < 60; i++) {
      stepCarSuspension(bounceSusp, crestCar, { throttle: 0, steer: 0 }, DT, { terrainH: 0 });
    }
    expect(Math.abs(bounceSusp.yOffset)).toBeLessThan(0.01);
  });
});

describe('Two-stage Wreck sequence, eject clearance & invulnerability (ticket #119)', () => {
  it('flags Stage 1 warning strictly below 25% Car health and clears once wrecked', () => {
    expect(WRECK_WARNING_THRESHOLD).toBe(0.25);
    expect(WRECK_HITSTOP_MS).toBe(40);
    expect(WRECK_EJECT_INVULN_SECONDS).toBe(1.0);

    const car = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    car.health = 25;
    expect(isCarInWreckWarning(car)).toBe(false);
    car.health = 24.9;
    expect(isCarInWreckWarning(car)).toBe(true);
    car.health = 0;
    car.wrecked = true;
    expect(isCarInWreckWarning(car)).toBe(false);
  });

  it('ejects On foot onto an obstacle-and-Yard-clear spot with arc hop, 40 ms hitstop metadata, and 1.0 s invulnerability', () => {
    const yard = createYardSpec({
      id: 'yard-eject-0',
      location: 'town',
      townId: 'town-0',
      gatePos: ORIGIN,
      gateForward: FORWARD,
      gateToDoor: 14,
      houseAsset: 'building-type-a',
      customerAsset: 'character-b',
    });
    // Park Car parallel along the right side of the Yard fence so default right-side exit points directly into the Yard.
    const frame = localFrame(yard.center, yard.forward);
    const carPos = moveOnSphere(
      yard.center,
      { x: frame.right.x * (yard.halfWidth + 2.0), y: frame.right.y * (yard.halfWidth + 2.0), z: frame.right.z * (yard.halfWidth + 2.0) },
      PLANET_RADIUS,
    );
    // Face -yard.forward so Car's right points toward -frame.right (into the Yard!).
    const carFwd = { x: -frame.forward.x, y: -frame.forward.y, z: -frame.forward.z };
    const car = createCarOnSphere(carPos, carFwd, BASE_CAR_STATS);
    // Also place a solid building right behind the Car to force clearance selection.
    const behindPos = moveOnSphere(carPos, { x: frame.forward.x * 2.5, y: frame.forward.y * 2.5, z: frame.forward.z * 2.5 }, PLANET_RADIUS);
    const layout = {
      towns: [{
        center: yard.center,
        padRadius: 80,
        restaurant: null,
        shops: [{ pos: behindPos, forward: frame.forward }],
        houses: [],
        trees: [],
      }],
      farmhouses: [],
      customers: [yard],
    };

    const clearSpot = findClearEjectPosition(car, { layout, yards: [yard], radius: PLANET_RADIUS });
    expect(isInsideYard(yard, clearSpot, PLANET_RADIUS)).toBe(false);
    expect(resolvePlayerYardCollision({ pos: { ...clearSpot }, forward: { ...car.forward } }, [yard], PLANET_RADIUS).collided).toBe(false);
    expect(greatCircleDistance(clearSpot, behindPos, PLANET_RADIUS)).toBeGreaterThanOrEqual(BUILDING_COLLISION_RADIUS - 1.3);

    // Trigger Stage 2 Wreck via stepCarDamage
    car.health = 4;
    car.driftCharge = 1.4;
    car.driftBoostTier = 1;
    car.boostTimer = 0.5;
    const player = createPlayerOnSphere(car.pos, car.forward);
    const swarm = createZombieSwarm(9);
    spawnZombie(swarm, 'walker', car.pos);
    const res = stepCarDamage(car, player, swarm.zombies, 1.0, {
      driving: true,
      radius: PLANET_RADIUS,
      layout,
    });
    expect(res.wrecked).toBe(true);
    expect(res.ejected).toBe(true);
    expect(res.hitstopMs).toBe(40);
    expect(car.wreckSpinTimer).toBeGreaterThan(0);
    expect(car.driftCharge).toBe(0);
    expect(car.boostTimer).toBe(0);
    // Hop-eject arc & clearance
    expect(player.airborne).toBe(true);
    expect(player.vy).toBeGreaterThan(2);
    expect(isInsideYard(yard, player.pos, PLANET_RADIUS)).toBe(false);
    // 1.0 s invulnerability protects player from immediate Zombie touch
    expect(player.playerInvulnTimer).toBeCloseTo(1.0, 5);
    expect(player.hitGraceTimer).toBeGreaterThanOrEqual(1.0);

    spawnZombie(swarm, 'runner', player.pos);
    const ticksInsideInvuln = Math.floor(0.9 / DT);
    for (let i = 0; i < ticksInsideInvuln; i++) {
      const h = stepPlayerHearts(player, swarm.zombies, DT, { driving: false, radius: PLANET_RADIUS });
      expect(h.hit).toBe(false);
    }
    expect(player.hearts).toBe(player.maxHearts);
  });

  it('emits 40 ms wreck-moment onCarWreck in simulation and resets transients cleanly on Planet reset', () => {
    const state = createRunState({ seed: 42 });
    const wreckEvents = [];
    const enterExitEvents = [];
    const feedback = createFeedbackRouter([{
      onCarWreck: (e) => wreckEvents.push(e),
      onCarEnterExit: (e) => enterExitEvents.push(e),
    }]);
    const sim = createSimulation({ state, feedback, storage: null });
    state.menu = play();
    sim.applyPlanet();

    // Voluntary exit triggers non-blocking ~0.18 s hop and onCarEnterExit
    const emptyCmd = {
      drive: { throttle: 0, steer: 0, handbrake: false },
      walk: { moveX: 0, moveZ: 0 },
      aimPoint: null,
      aimYaw: null,
      aimActive: false,
      fire: false,
      action: true,
      jump: false,
    };
    sim.stepSimulation(emptyCmd, DT, { activeBackend: 'desktop', clearAction() {}, clearJump() {} });
    expect(state.driving).toBe(false);
    expect(state.player.airborne).toBe(true);
    expect(state.player.vy).toBeGreaterThan(1.5);
    expect(state.player.vy).toBeLessThan(3.0);
    expect(enterExitEvents.some((e) => e.kind === 'exit')).toBe(true);

    // Re-enter Car and wreck it via Zombie damage
    state.player.pos = { ...state.activeCar.pos };
    sim.stepSimulation(emptyCmd, DT, { activeBackend: 'desktop', clearAction() {}, clearJump() {} });
    expect(state.driving).toBe(true);
    expect(enterExitEvents.some((e) => e.kind === 'enter')).toBe(true);

    state.activeCar.health = 2;
    spawnZombie(state.zombieSwarm, 'brute', state.activeCar.pos);
    sim.stepSimulation(
      { ...emptyCmd, action: false },
      0.5,
      { activeBackend: 'desktop', clearAction() {}, clearJump() {} },
    );
    expect(state.activeCar.wrecked).toBe(true);
    expect(state.driving).toBe(false);
    expect(wreckEvents).toHaveLength(1);
    expect(wreckEvents[0].hitstopMs).toBe(40);
    expect(state.player.playerInvulnTimer).toBeGreaterThan(0.4);

    // Planet reset clears all drift, boost, wreck, and invulnerability transients
    sim.applyPlanet();
    expect(state.activeCar.wrecked).toBe(false);
    expect(state.activeCar.driftCharge).toBe(0);
    expect(state.activeCar.boostTimer).toBe(0);
    expect(state.activeCar.wreckSpinTimer).toBe(0);
    expect(state.player.playerInvulnTimer).toBe(0);
  });

  it('carRenderer emits per-wheel amber/coral Drift sparks, rear skid ribbons, Stage 1 warning smoke/hazards, and Stage 2 Wreck debris + spin-settle', () => {
    const scene = new THREE.Scene();
    const spawns = { sparks: [], smoke: [], skids: [], pops: [] };
    const particles = {
      spawnSparks: (_x, _y, _z, _up, opts) => spawns.sparks.push(opts),
      spawnSmoke: (_x, _y, _z, _up, opts) => spawns.smoke.push(opts ?? {}),
      emitSkidSegment: (_x, _y, _z, _up, _fwd, opts) => spawns.skids.push(opts),
      spawnPop: (_x, _y, _z, _up, color, count) => spawns.pops.push({ color, count }),
    };
    const consumers = new Map();
    const state = createRunState({ seed: 42 });
    const car = state.activeCar;
    state.driving = true;
    const renderer = createCarRenderer({
      scene,
      particles,
      getState: () => state,
      registerAssetConsumer: (name, cb) => consumers.set(name, cb),
    });
    // Feed a minimal car mesh prototype so carRenderer creates the entry.
    const proto = new THREE.Group();
    proto.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 2), new THREE.MeshStandardMaterial()));
    consumers.get('vehicle-suv')({ scene: proto }, 1.6);

    // Active Tier 1 Drift -> rear skid ribbons, per-wheel tire smoke, and amber sparks
    car.vf = 14;
    car.vl = 3.2;
    car.drifting = true;
    car.driftBoostTier = 1;
    const cmd = { drive: { throttle: 1, steer: 0.7, handbrake: true } };
    renderer.updateCarVisualsFrame(state, cmd, 0.06);
    expect(spawns.skids.length).toBeGreaterThanOrEqual(2);
    expect(spawns.smoke.length).toBeGreaterThanOrEqual(2);
    expect(spawns.sparks.some((s) => s.color === DRIFT_SPARK_COLORS.tier1)).toBe(true);

    // Tier 2 Drift -> coral sparks
    car.driftBoostTier = 2;
    renderer.updateCarVisualsFrame(state, cmd, 0.08);
    expect(spawns.sparks.some((s) => s.color === DRIFT_SPARK_COLORS.tier2)).toBe(true);

    // Stage 1 Wreck warning (< 25% HP) -> darker warning smoke + hazard flicker
    car.drifting = false;
    car.driftBoostTier = 0;
    car.health = 20;
    const smokeBefore = spawns.smoke.length;
    renderer.updateCarVisualsFrame(state, cmd, 0.2);
    expect(spawns.smoke.length).toBeGreaterThan(smokeBefore);
    expect(spawns.smoke[spawns.smoke.length - 1].color).toBe(0x3b4252);

    // Stage 2 Wreck feedback subscriber triggers heavy shake, 40 ms hitstop callback, debris pop & sparks
    let hitstopSeen = 0;
    const sub = renderer.createFeedbackSubscriber({
      getActiveBackend: () => 'desktop',
      onWreckHitstop: (ms) => { hitstopSeen = ms; },
    });
    sub.onCarWreck({ pos: car.pos, hitstopMs: 40 });
    expect(hitstopSeen).toBe(40);
    expect(state.cameraShake.intensity).toBeGreaterThan(0.5);
    expect(spawns.pops.length).toBe(1);

    // Spin-settle animation runs on wrecked Car
    car.wrecked = true;
    car.wreckSpinTimer = 0.45;
    car.wreckSpinRate = 7.5;
    renderer.updateCarVisualsFrame(state, cmd, 0.1);
    expect(car.wreckSpinTimer).toBeLessThan(0.45);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHud, formatDriftBoostHud } from '../src/ui/hud.js';

describe('Slim conditional Drift Boost HUD bar (IDENTITY.md / spec #111)', () => {
  it('hides at rest or On foot, transitions Tier 1 Amber -> Tier 2 Coral on charge, and drains during active boost', () => {
    const els = new Map();
    for (const id of ['drift-boost-hud', 'drift-boost-fill', 'drift-boost-label']) {
      els.set(id, { id, hidden: true, textContent: '', dataset: {}, style: {} });
    }
    const fakeDoc = {
      body: { dataset: {} },
      getElementById: (id) => els.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, dataset: {}, classList: { toggle() {} } }),
    };
    const hud = createHud({ doc: fakeDoc, win: { innerWidth: 1280, innerHeight: 720 } });
    const state = createRunState({ seed: 119 });
    state.menu = { screen: 'playing' };
    state.driving = true;

    // Idle: hidden
    expect(formatDriftBoostHud(state.activeCar, true).visible).toBe(false);
    hud.updateHud(state);
    expect(els.get('drift-boost-hud').hidden).toBe(true);

    // Charging Tier 1 (Amber)
    state.activeCar.driftCharge = DRIFT_BOOST_TIER1_TIME + 0.1;
    state.activeCar.driftBoostTier = 1;
    hud.updateHud(state);
    expect(els.get('drift-boost-hud').hidden).toBe(false);
    expect(els.get('drift-boost-hud').dataset.mode).toBe('charging');
    expect(els.get('drift-boost-hud').dataset.tier).toBe('1');
    expect(parseInt(els.get('drift-boost-fill').style.width, 10)).toBeGreaterThanOrEqual(45);

    // Charging Tier 2 (Coral)
    state.activeCar.driftCharge = DRIFT_BOOST_TIER2_TIME;
    state.activeCar.driftBoostTier = 2;
    hud.updateHud(state);
    expect(els.get('drift-boost-hud').hidden).toBe(false);
    expect(els.get('drift-boost-hud').dataset.tier).toBe('2');
    expect(els.get('drift-boost-fill').style.width).toBe('100%');

    // Active boost countdown drain
    state.activeCar.driftCharge = 0;
    state.activeCar.driftBoostTier = 0;
    state.activeCar.boostTier = 2;
    state.activeCar.boostDuration = DRIFT_BOOST_TIER2_DURATION;
    state.activeCar.boostTimer = DRIFT_BOOST_TIER2_DURATION * 0.5;
    hud.updateHud(state);
    expect(els.get('drift-boost-hud').hidden).toBe(false);
    expect(els.get('drift-boost-hud').dataset.mode).toBe('boost');
    expect(els.get('drift-boost-hud').dataset.tier).toBe('2');
    expect(els.get('drift-boost-fill').style.width).toBe('50%');

    // On foot hides bar even if timer nonzero
    state.driving = false;
    hud.updateHud(state);
    expect(els.get('drift-boost-hud').hidden).toBe(true);

    // Markup & CSS guardrails
    const html = readFileSync(resolve('index.html'), 'utf8');
    const css = readFileSync(resolve('src/ui/brand.css'), 'utf8');
    expect(html).toContain('id="drift-boost-hud"');
    expect(html).toContain('id="drift-boost-fill"');
    expect(html).toContain('body:not([data-screen="playing"]) #drift-boost-hud');
    expect(css).toContain('#drift-boost-hud');
  });
});
