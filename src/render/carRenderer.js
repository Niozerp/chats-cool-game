// Car mesh streaming, tactile suspension (squat/dive/roll/landing bounce),
// Dusk headlights + light cones (zero PointLights), per-wheel Drift Boost
// sparks/smoke/skids, Stage 1 Wreck warning smoke + hazard flicker, and Stage 2
// Wreck spin-settle styling (tickets #3, #31, #45, #50, #114, #117, #119).
// Disjoint from combatRenderer.js.
import * as THREE from 'three';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats } from '../assets/carModels.js';
import { greatCircleDistance, localFrame, moveOnSphere } from '../game/sphere.js';
import { isCarInWreckWarning } from '../game/survival.js';
import {
  CHUNK_DROP_RADIUS,
  CHUNK_LOAD_RADIUS,
  sampleTerrainHeight,
  terrainSurfacePoint,
} from '../game/terrain.js';
import { PARKED_CAR_INPUT } from '../input/inputManager.js';
import { findCarWheels } from './animations.js';
import { triggerTieredCameraShake } from './cameraRig.js';
import { applyHeroCarClearcoat, darkenMaterial, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

const HEADLIGHT_MAX_EMISSIVE = 3.6;
const HEADLIGHT_MAX_CONE_OPACITY = 0.16;
const HAZARD_BLINK_HZ = 5;

export const DRIFT_SPARK_COLORS = Object.freeze({
  tier1: 0xfbbf24, // amber
  tier2: 0xff5757, // coral
});

const SUSP_SPRING_K = 120;
const SUSP_DAMPING_C = 14;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Create per-Car suspension animation state (squat/dive pitch, turn/drift roll,
 * and spring-damped landing/enter-exit bounce).
 */
export function createCarSuspensionState() {
  return {
    initialized: false,
    prevVf: 0,
    prevTerrainH: 0,
    prevVVert: 0,
    pitch: 0,
    roll: 0,
    yOffset: 0,
    yVel: 0,
    wreckYaw: 0,
    wreckTiltZ: 0,
  };
}

/**
 * Inject a vertical spring impulse into a Car's suspension (used on enter/exit
 * hop and landing crests).
 */
export function triggerSuspensionBounce(susp, impulse = -1.6) {
  if (!susp) return susp;
  susp.yVel = clamp((susp.yVel ?? 0) + impulse, -3.5, 3.5);
  return susp;
}

/**
 * Step tactile toy-box Car suspension math (pure, headless-testable).
 * - Positive acceleration / active Drift Boost squats rear (nose up: pitch < 0).
 * - Braking dives nose down (pitch > 0).
 * - Steering / Drifting rolls body outward (stronger roll while Drifting).
 * - Rapid slope-crest vertical changes inject spring-damped landing bounce.
 */
export function stepCarSuspension(susp, car, input, dt, opts = {}) {
  if (!susp || !car) return susp;
  const safeDt = Number.isFinite(dt) && dt > 1e-5 ? Math.min(dt, 0.1) : 1 / 60;
  const vf = car.vf ?? 0;
  const vl = car.vl ?? 0;
  const speed = Math.hypot(vf, vl);
  const steer = input?.steer ?? 0;
  const terrainH = Number.isFinite(opts.terrainH) ? opts.terrainH : 0;
  const motionScale = opts.reducedMotion ? 0.35 : 1;

  if (!susp.initialized) {
    susp.prevVf = vf;
    susp.prevTerrainH = terrainH;
    susp.prevVVert = 0;
    susp.initialized = true;
  }

  const dvf = (vf - susp.prevVf) / safeDt;
  susp.prevVf = vf;

  // Forward accel -> negative pitch (nose-up squat); braking -> positive pitch (nose-down dive).
  const boostSquat =
    (car.boostTimer ?? 0) > 0
      ? (car.boostTier ?? 0) >= 2
        ? -0.055
        : -0.035
      : 0;
  const accelPitch = clamp(-dvf * 0.008, -0.09, 0.09);
  const targetPitch = clamp((accelPitch + boostSquat) * motionScale - (car.pitch ?? 0), -0.14, 0.12);

  // Cornering & Drift body roll.
  const speedScale = Math.min(1, speed / 6);
  const steerRoll = (car.drifting ? 0.16 : 0.07) * steer * speedScale;
  const slipRoll = car.drifting ? clamp(vl * 0.008, -0.05, 0.05) : 0;
  const targetRoll = clamp((steerRoll + slipRoll) * motionScale, -0.22, 0.22);

  const rotAlpha = 1 - Math.exp(-12 * safeDt);
  susp.pitch += (targetPitch - susp.pitch) * rotAlpha;
  susp.roll += (targetRoll - susp.roll) * rotAlpha;

  // Slope-crest landing bounce detection.
  const vVert = (terrainH - susp.prevTerrainH) / safeDt;
  const dvVert = vVert - susp.prevVVert;
  if (speed > 6 && dvVert < -1.2) {
    const crestImpulse = clamp((-dvVert - 1.2) * 0.22, 0, 2.0) * motionScale;
    susp.yVel -= crestImpulse;
  }
  susp.prevTerrainH = terrainH;
  susp.prevVVert = vVert;

  // Critically damped-ish spring integration.
  const accY = -SUSP_SPRING_K * susp.yOffset - SUSP_DAMPING_C * susp.yVel;
  susp.yVel += accY * safeDt;
  susp.yOffset = clamp(susp.yOffset + susp.yVel * safeDt, -0.22, 0.22);
  if (Math.abs(susp.yOffset) < 1e-4 && Math.abs(susp.yVel) < 1e-3) {
    susp.yOffset = 0;
    susp.yVel = 0;
  }
  return susp;
}

function computeHeadlightAnchors(root) {
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    return { x: 0.14, y: 0.12, z: 0.42 };
  }
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    x: Math.max(0.08, size.x * 0.3),
    y: box.min.y + size.y * 0.34,
    z: box.max.z * 0.96,
  };
}

export function createCarRenderer({
  scene,
  registerAssetConsumer,
  particles,
  getState,
  getDuskFactor = () => 0,
}) {
  const carModelCache = new Map(); // asset name -> { scene, scale, headlightAnchor }
  const carMeshEntries = new Map(); // car.id -> entry
  const carsGroup = new THREE.Group();
  scene.add(carsGroup);
  let clearcoatAllowed = false;
  let skidTimer = 0;
  let sparkTimer = 0;
  let smokeTimer = 0;
  let warnSmokeTimer = 0;
  let hazardClock = 0;

  // Shared Dusk headlight lens & additive light-cone geometry/materials (zero real PointLights).
  const headlightLensGeo = new THREE.BoxGeometry(0.28, 0.16, 0.12);
  const headlightLensMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xfff1c4),
    emissiveIntensity: 0,
    roughness: 0.25,
    toneMapped: false,
  });
  const headlightConeGeo = new THREE.ConeGeometry(1.45, 7.0, 14, 1, true);
  headlightConeGeo.rotateX(-Math.PI / 2);
  const headlightConeMat = new THREE.MeshBasicMaterial({
    color: 0xffe8a3,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  // Shared Stage 1 Wreck warning hazard blinker geometry/material (zero PointLights).
  const hazardLensGeo = new THREE.BoxGeometry(0.24, 0.14, 0.12);
  const hazardLensMat = new THREE.MeshStandardMaterial({
    color: 0xffb703,
    emissive: new THREE.Color(0xff9f1c),
    emissiveIntensity: 3.2,
    roughness: 0.25,
    toneMapped: false,
  });

  function createHeadlightsRig(anchor, scale) {
    const invScale = scale > 0 ? 1 / scale : 1;
    const rig = new THREE.Group();
    rig.visible = false;
    for (const side of [-anchor.x, anchor.x]) {
      const lens = new THREE.Mesh(headlightLensGeo, headlightLensMat);
      lens.position.set(side, anchor.y, anchor.z);
      lens.scale.setScalar(invScale);
      lens.userData.isHeadlight = true;
      rig.add(lens);

      const cone = new THREE.Mesh(headlightConeGeo, headlightConeMat);
      cone.position.set(side * 1.05, anchor.y - 0.04 * invScale, anchor.z + 3.5 * invScale);
      cone.scale.setScalar(invScale);
      cone.userData.isHeadlight = true;
      cone.renderOrder = 2;
      rig.add(cone);
    }
    return rig;
  }

  function createHazardRig(anchor, scale) {
    const invScale = scale > 0 ? 1 / scale : 1;
    const rig = new THREE.Group();
    rig.visible = false;
    for (const side of [-anchor.x * 1.1, anchor.x * 1.1]) {
      for (const zSign of [1, -0.95]) {
        const lamp = new THREE.Mesh(hazardLensGeo, hazardLensMat);
        lamp.position.set(side, anchor.y + 0.06 * invScale, anchor.z * zSign);
        lamp.scale.setScalar(invScale);
        lamp.userData.isHeadlight = true;
        rig.add(lamp);
      }
    }
    return rig;
  }

  function applyDuskGlow(duskFactor) {
    const f = Math.max(0, Math.min(1, Number(duskFactor) || 0));
    headlightLensMat.emissiveIntensity = f * HEADLIGHT_MAX_EMISSIVE;
    headlightConeMat.opacity = f * HEADLIGHT_MAX_CONE_OPACITY;
    return f;
  }

  function setQualityProfile(profile) {
    clearcoatAllowed = Boolean(profile?.clearcoat);
    const state = getState();
    for (const c of state.cars) {
      const entry = carMeshEntries.get(c.id);
      if (!entry) continue;
      const wantClearcoat = clearcoatAllowed && c === state.activeCar && !c.wrecked;
      if (entry.clearcoatApplied !== wantClearcoat) {
        applyHeroCarClearcoat(entry.tiltGroup, wantClearcoat);
        entry.clearcoatApplied = wantClearcoat;
      }
    }
  }

  function clearCarMeshes() {
    for (const entry of carMeshEntries.values()) {
      carsGroup.remove(entry.group);
    }
    carMeshEntries.clear();
  }

  function resetTransients() {
    skidTimer = 0;
    sparkTimer = 0;
    smokeTimer = 0;
    warnSmokeTimer = 0;
    hazardClock = 0;
    for (const entry of carMeshEntries.values()) {
      entry.suspension = createCarSuspensionState();
      entry.tiltGroup.position.y = 0;
      if (!entry.wreckedStyled) {
        entry.tiltGroup.rotation.set(0, 0, 0);
      }
    }
  }

  function triggerEnterExitBounce(carId, kind = 'enter') {
    const entry = carMeshEntries.get(carId);
    if (!entry) return;
    triggerSuspensionBounce(entry.suspension, kind === 'exit' ? -1.4 : -1.8);
  }

  function applyWreckVisual(entry) {
    if (entry.wreckedStyled) return;
    entry.wreckedStyled = true;
    if (entry.headlightsGroup) entry.headlightsGroup.visible = false;
    if (entry.hazardGroup) entry.hazardGroup.visible = false;
    entry.tiltGroup.traverse((o) => {
      if (!o.isMesh || !o.material || o.userData?.isHeadlight) return;
      o.material = Array.isArray(o.material)
        ? o.material.map(darkenMaterial)
        : darkenMaterial(o.material);
    });
    entry.suspension.wreckTiltZ = 0.14;
    entry.tiltGroup.rotation.z = 0.14;
  }

  function createCarMeshEntry(carState) {
    const assetName = carModelAssetForStats(carState.stats);
    const cached = carModelCache.get(assetName);
    if (!cached) return null;
    const group = new THREE.Group();
    const tiltGroup = new THREE.Group();
    const body = cached.scene.clone(true);
    const headlightsGroup = createHeadlightsRig(cached.headlightAnchor, cached.scale);
    const hazardGroup = createHazardRig(cached.headlightAnchor, cached.scale);
    tiltGroup.add(body);
    tiltGroup.add(headlightsGroup);
    tiltGroup.add(hazardGroup);
    group.add(tiltGroup);
    group.scale.setScalar(cached.scale);
    carsGroup.add(group);
    const entry = {
      group,
      tiltGroup,
      headlightsGroup,
      hazardGroup,
      scale: cached.scale,
      wheels: findCarWheels(body),
      suspension: createCarSuspensionState(),
      assetName,
      wreckedStyled: false,
      clearcoatApplied: false,
    };
    if (carState.wrecked) {
      applyWreckVisual(entry);
    } else if (clearcoatAllowed && carState === getState().activeCar) {
      applyHeroCarClearcoat(entry.tiltGroup, true);
      entry.clearcoatApplied = true;
    }
    return entry;
  }

  function syncCarMeshes(state, focusPos) {
    for (const c of state.cars) {
      const dist = greatCircleDistance(focusPos, c.pos, state.planet.radius);
      const mustKeep = c === state.activeCar;
      const existing = carMeshEntries.get(c.id);
      if (!existing && (mustKeep || dist <= CHUNK_LOAD_RADIUS)) {
        const created = createCarMeshEntry(c);
        if (created) {
          const carElev = c.elevationOffset ?? 0;
          orientOnTerrain(created.group, state.planet.terrain, c.pos, c.forward, carElev, carElev <= 0.15);
          carMeshEntries.set(c.id, created);
        }
      } else if (existing && !mustKeep && dist > CHUNK_DROP_RADIUS) {
        carsGroup.remove(existing.group);
        carMeshEntries.delete(c.id);
      }
    }
  }

  function rearWheelPositions(state, car) {
    const frame = localFrame(car.pos, car.forward);
    const r = state.planet.radius;
    const out = [];
    for (const side of [-0.82, 0.82]) {
      const disp = {
        x: frame.right.x * side - frame.forward.x * 1.15,
        y: frame.right.y * side - frame.forward.y * 1.15,
        z: frame.right.z * side - frame.forward.z * 1.15,
      };
      const wPos = moveOnSphere(car.pos, disp, r);
      out.push({ wPos, frame });
    }
    return out;
  }

  function emitRearTireSkids(state, car) {
    if (typeof particles.emitSkidSegment !== 'function') return;
    const elev = car.elevationOffset ?? 0;
    const wheels = rearWheelPositions(state, car);
    for (const { wPos } of wheels) {
      const pt = terrainSurfacePoint(state.planet.terrain, wPos, elev + 0.04);
      particles.emitSkidSegment(pt.x, pt.y, pt.z, wPos, car.forward, {
        width: 0.32,
        length: 0.9,
      });
    }
  }

  function emitRearWheelFeedback(state, car, { smoke = false, sparkColor = null, sparkCount = 2 } = {}) {
    const elev = car.elevationOffset ?? 0;
    const wheels = rearWheelPositions(state, car);
    for (const { wPos, frame } of wheels) {
      const pt = terrainSurfacePoint(state.planet.terrain, wPos, elev + 0.14);
      if (smoke && typeof particles.spawnSmoke === 'function') {
        particles.spawnSmoke(pt.x, pt.y, pt.z, wPos, { scale: 0.72, life: 0.42, speed: 1.1 });
      }
      if (sparkColor !== null && typeof particles.spawnSparks === 'function') {
        particles.spawnSparks(pt.x, pt.y, pt.z, wPos, {
          color: sparkColor,
          count: sparkCount,
          speed: 5.2,
          life: 0.26,
          scale: 0.85,
          critical: true,
          dir: { x: -frame.forward.x, y: -frame.forward.y, z: -frame.forward.z },
        });
      }
    }
  }

  function updateWheels(wheels, car, input, dt) {
    const steer = input?.steer ?? 0;
    const fwd = car.vf ?? 0;
    const spin = (fwd / 0.35) * dt;
    for (const w of wheels.front) {
      w.rotation.x += spin;
      w.rotation.y = -steer * 0.42;
    }
    for (const w of wheels.rear) {
      w.rotation.x += spin;
    }
  }

  function updateCarVisualsFrame(state, frameCmd, elapsed) {
    const dt = Number.isFinite(elapsed) && elapsed > 0 ? Math.min(elapsed, 0.25) : 0;
    const reducedMotion = Boolean(state.settings?.reducedMotion);
    const duskFactor = applyDuskGlow(getDuskFactor());
    skidTimer = Math.max(0, skidTimer - dt);
    sparkTimer = Math.max(0, sparkTimer - dt);
    smokeTimer = Math.max(0, smokeTimer - dt);
    warnSmokeTimer = Math.max(0, warnSmokeTimer - dt);
    hazardClock += dt;
    const hazardBlinkOn = Math.floor(hazardClock * HAZARD_BLINK_HZ * 2) % 2 === 0;

    for (const c of state.cars) {
      const entry = carMeshEntries.get(c.id);
      if (!entry) continue;
      const carElev = c.elevationOffset ?? 0;
      orientOnTerrain(entry.group, state.planet.terrain, c.pos, c.forward, carElev, carElev <= 0.15);
      if (c.wrecked) {
        applyWreckVisual(entry);
        if ((c.wreckSpinTimer ?? 0) > 0) {
          c.wreckSpinTimer = Math.max(0, c.wreckSpinTimer - dt);
          if (!reducedMotion) {
            const frac = c.wreckSpinTimer / 0.45;
            entry.suspension.wreckYaw += (c.wreckSpinRate ?? 6) * frac * dt;
            entry.tiltGroup.rotation.y = entry.suspension.wreckYaw;
          }
          const settleAlpha = 1 - Math.exp(-8 * dt);
          entry.tiltGroup.rotation.z += (0.14 - entry.tiltGroup.rotation.z) * settleAlpha;
        }
        if (Math.random() < 0.08) {
          const wpt = terrainSurfacePoint(state.planet.terrain, c.pos, carElev + 0.7);
          particles.spawnSmoke(wpt.x, wpt.y, wpt.z, c.pos, { color: 0x3b4252, scale: 1.05 });
        }
        continue;
      }

      const isHero = c === state.activeCar;
      const inWarning = isCarInWreckWarning(c);
      if (entry.headlightsGroup) {
        entry.headlightsGroup.visible = isHero && duskFactor > 0.01;
      }
      if (entry.hazardGroup) {
        entry.hazardGroup.visible = inWarning && (reducedMotion || hazardBlinkOn);
      }
      const wantClearcoat = clearcoatAllowed && isHero;
      if (entry.clearcoatApplied !== wantClearcoat) {
        applyHeroCarClearcoat(entry.tiltGroup, wantClearcoat);
        entry.clearcoatApplied = wantClearcoat;
      }

      const isActive = state.driving && isHero;
      const carInput = isActive ? frameCmd.drive : PARKED_CAR_INPUT;
      updateWheels(entry.wheels, c, carInput, dt);
      const terrainH = state.planet.terrain ? sampleTerrainHeight(state.planet.terrain, c.pos) : 0;
      stepCarSuspension(entry.suspension, c, carInput, dt, { terrainH, reducedMotion });
      entry.tiltGroup.rotation.x = entry.suspension.pitch;
      entry.tiltGroup.rotation.z = entry.suspension.roll;
      const invScale = entry.scale > 0 ? 1 / entry.scale : 1;
      entry.tiltGroup.position.y = entry.suspension.yOffset * invScale;

      // Stage 1 Wreck warning smoke from hood below 25% Car health.
      if (inWarning && warnSmokeTimer <= 0) {
        const frame = localFrame(c.pos, c.forward);
        const hoodPos = moveOnSphere(
          c.pos,
          { x: frame.forward.x * 1.1, y: frame.forward.y * 1.1, z: frame.forward.z * 1.1 },
          state.planet.radius,
        );
        const hpt = terrainSurfacePoint(state.planet.terrain, hoodPos, carElev + 0.85);
        particles.spawnSmoke(hpt.x, hpt.y, hpt.z, hoodPos, {
          color: 0x3b4252,
          scale: 1.0,
          life: 0.65,
          speed: 1.5,
        });
        warnSmokeTimer = 0.14;
      }

      // Per-wheel Drift Boost sparks, tire smoke, and pooled rear-tire skid ribbons.
      if (isActive && c.drifting) {
        const chargeTier = c.driftBoostTier ?? 0;
        const sparkColor =
          chargeTier >= 2
            ? DRIFT_SPARK_COLORS.tier2
            : chargeTier === 1
              ? DRIFT_SPARK_COLORS.tier1
              : null;
        const wantSmoke = smokeTimer <= 0;
        const wantSparks = sparkColor !== null && sparkTimer <= 0;
        if (wantSmoke || wantSparks) {
          emitRearWheelFeedback(state, c, {
            smoke: wantSmoke,
            sparkColor: wantSparks ? sparkColor : null,
            sparkCount: chargeTier >= 2 ? 3 : 2,
          });
          if (wantSmoke) smokeTimer = 0.06;
          if (wantSparks) sparkTimer = 0.055;
        }
        if (skidTimer <= 0) {
          emitRearTireSkids(state, c);
          skidTimer = 0.04;
        }
      } else if (isActive && (c.boostTimer ?? 0) > 0 && sparkTimer <= 0) {
        const boostColor = (c.boostTier ?? 0) >= 2 ? DRIFT_SPARK_COLORS.tier2 : DRIFT_SPARK_COLORS.tier1;
        emitRearWheelFeedback(state, c, { smoke: false, sparkColor: boostColor, sparkCount: 2 });
        sparkTimer = 0.05;
      }
    }
  }

  for (const name of Object.values(CAR_MODEL_BY_ARCHETYPE)) {
    registerAssetConsumer(
      name,
      (gltf, scale) => {
        const carProto = gltf.scene.clone(true);
        carProto.rotation.y = Math.PI; // kit nose ships along -z; flip to +z
        carProto.userData.assetName = name;
        repairMaterials(carProto, { category: 'car' });
        carModelCache.set(name, {
          scene: carProto,
          scale,
          headlightAnchor: computeHeadlightAnchors(carProto),
        });
        const state = getState();
        syncCarMeshes(state, state.driving ? state.activeCar.pos : state.player.pos);
      },
      `failed to load ${name}:`,
    );
  }

  function createFeedbackSubscriber({ getActiveBackend = () => 'desktop', onWreckHitstop = null } = {}) {
    return {
      onCarCollision({ pos, highSpeed, cancelledDrift, impactSpeed }) {
        const state = getState();
        const elev = state.activeCar?.elevationOffset ?? 0;
        const shakeOpts = { settings: state.settings, activeBackend: getActiveBackend() };
        if (highSpeed) {
          triggerTieredCameraShake(state.cameraShake, 'medium', shakeOpts);
          const cpt = terrainSurfacePoint(state.planet.terrain, pos, elev + 0.55);
          particles.spawnSparks(cpt.x, cpt.y, cpt.z, pos, {
            color: cancelledDrift ? DRIFT_SPARK_COLORS.tier2 : DRIFT_SPARK_COLORS.tier1,
            count: 8,
            critical: true,
          });
        } else if ((impactSpeed ?? 0) >= 2.5) {
          triggerTieredCameraShake(state.cameraShake, 'light', shakeOpts);
        }
      },
      onDriftBoost({ car, pos, tier }) {
        const state = getState();
        const elev = car?.elevationOffset ?? state.activeCar?.elevationOffset ?? 0;
        triggerTieredCameraShake(state.cameraShake, 'light', {
          settings: state.settings,
          activeBackend: getActiveBackend(),
        });
        const bpt = terrainSurfacePoint(state.planet.terrain, pos, elev + 0.35);
        particles.spawnSparks(bpt.x, bpt.y, bpt.z, pos, {
          color: tier >= 2 ? DRIFT_SPARK_COLORS.tier2 : DRIFT_SPARK_COLORS.tier1,
          count: tier >= 2 ? 12 : 8,
          critical: true,
        });
      },
      onCarEnterExit({ car, kind }) {
        if (car?.id) triggerEnterExitBounce(car.id, kind);
      },
      onCarWreck({ car, pos, hitstopMs }) {
        const state = getState();
        const elev = car?.elevationOffset ?? state.activeCar?.elevationOffset ?? 0;
        triggerTieredCameraShake(state.cameraShake, 'heavy', {
          settings: state.settings,
          activeBackend: getActiveBackend(),
        });
        if (!state.settings?.reducedMotion && typeof onWreckHitstop === 'function') {
          onWreckHitstop(hitstopMs ?? 40);
        }
        const wpt = terrainSurfacePoint(state.planet.terrain, pos, elev + 0.8);
        particles.spawnPop(wpt.x, wpt.y, wpt.z, pos, 0xff5757, 14);
        particles.spawnSparks(wpt.x, wpt.y, wpt.z, pos, {
          color: DRIFT_SPARK_COLORS.tier1,
          count: 10,
          critical: true,
        });
        particles.spawnSmoke(wpt.x, wpt.y, wpt.z, pos, { color: 0x3b4252, count: 4 });
      },
    };
  }

  return {
    carsGroup,
    clearCarMeshes,
    resetTransients,
    triggerEnterExitBounce,
    createFeedbackSubscriber,
    syncCarMeshes,
    applyWreckVisual,
    applyDuskGlow,
    updateCarVisualsFrame,
    setQualityProfile,
    getDuskGlowMaterials() {
      return { headlightLensMat, headlightConeMat, hazardLensMat };
    },
  };
}
