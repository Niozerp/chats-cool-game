// Sphere-surface kinetic chase camera rig: smooth enter/exit easing, dynamic
// speed & Drift Boost FOV, velocity look-ahead, Drift yaw swing, 3-tier camera
// shake with Touch scaling & Reduced Motion zeroing, hill clearance, and
// dynamic horizon fog (ADR-0004, tickets #43, #114, #119).
import {
  DRIFT_BOOST_TIER1_FOV,
  DRIFT_BOOST_TIER2_FOV,
  MAX_SPEED,
} from '../game/carModel.js';
import { stepCameraShake, triggerCameraShake } from '../game/settings.js';
import {
  horizonDistance,
  localFrame,
  normalize,
  rotateInTangentPlane,
  signedTangentAngle,
  surfacePoint,
} from '../game/sphere.js';
import { sampleTerrainHeight } from '../game/terrain.js';
import { cameraOffsetFor } from '../input/input.js';

export const TOUCH_SHAKE_SCALE = 0.6;
export const CAMERA_SHAKE_TIERS = Object.freeze({
  heavy: Object.freeze({ intensity: 0.7, duration: 0.35 }),
  heart: Object.freeze({ intensity: 0.45, duration: 0.22 }),
  medium: Object.freeze({ intensity: 0.32, duration: 0.2 }),
  light: Object.freeze({ intensity: 0.12, duration: 0.1 }),
});

const OFFSET_EASE_RATE = 8.0;
const FOV_EASE_RATE = 8.0;
const LOOKAHEAD_EASE_RATE = 6.5;
const DRIFT_YAW_EASE_RATE = 6.0;
const MAX_DRIFT_YAW_RAD = 0.15;
export const TITLE_DIORAMA_DIST = 26;
export const TITLE_DIORAMA_HEIGHT = 18;
export const TITLE_ORBIT_SPEED = 0.16;
export const TITLE_STATIC_ORBIT_ANGLE = 0.55;

function dampAlpha(rate, dt) {
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  return 1 - Math.exp(-rate * safeDt);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Trigger a 3-tier camera shake impulse (Light / Medium / Heavy, plus Heart),
 * scaled lighter on Touch and strictly suppressed when Camera Shake is off or
 * Reduced Motion is enabled.
 * @param {{ intensity: number, remaining: number, duration: number, phase: number }} shakeState
 * @param {'light' | 'medium' | 'heavy' | 'heart'} tier
 * @param {{ settings?: { cameraShake?: boolean, reducedMotion?: boolean } | null, activeBackend?: string }} [opts]
 * @returns {boolean}
 */
export function triggerTieredCameraShake(shakeState, tier, opts = {}) {
  if (!shakeState) return false;
  const settings = opts.settings;
  if (settings?.cameraShake === false || settings?.reducedMotion === true) {
    shakeState.intensity = 0;
    shakeState.remaining = 0;
    shakeState.duration = 0;
    return false;
  }
  const preset = CAMERA_SHAKE_TIERS[tier] ?? CAMERA_SHAKE_TIERS.light;
  const scale = opts.activeBackend === 'touch' ? TOUCH_SHAKE_SCALE : 1;
  triggerCameraShake(shakeState, preset.intensity * scale, preset.duration);
  return true;
}

/**
 * Compute the target chase camera FOV (degrees) from Car speed, active Drift
 * Boost tier, Input backend, and Reduced Motion setting.
 * Desktop/Gamepad caps at +8 deg (+6..+8 deg range); Touch caps strictly at +4 deg.
 */
export function computeTargetFov({
  baseFov = 70,
  speed = 0,
  maxSpeed = MAX_SPEED,
  boostTier = 0,
  boostTimer = 0,
  driving = false,
  activeBackend = 'desktop',
  reducedMotion = false,
} = {}) {
  if (!driving || reducedMotion) return baseFov;
  const isTouch = activeBackend === 'touch';
  const speedRatio = clamp(speed / Math.max(1, maxSpeed), 0, 1);
  const speedDelta = speedRatio * (isTouch ? 1.5 : 3.0);
  let boostDelta = 0;
  if (boostTimer > 0 && boostTier > 0) {
    if (boostTier >= 2) {
      boostDelta = isTouch ? 2.5 : DRIFT_BOOST_TIER2_FOV;
    } else {
      boostDelta = isTouch ? 1.8 : DRIFT_BOOST_TIER1_FOV;
    }
  }
  const cap = isTouch ? 4.0 : 8.0;
  return baseFov + Math.min(cap, speedDelta + boostDelta);
}

export function createCameraRig({ camera, scene }) {
  const baseFov = Number.isFinite(camera?.fov) ? camera.fov : 70;
  let initialized = false;
  let currentDist = 12;
  let currentHeight = 8;
  let currentFov = baseFov;
  let lastTargetFov = baseFov;
  let lookAheadX = 0;
  let lookAheadY = 0;
  let lookAheadZ = 0;
  let currentDriftYaw = 0;
  const lastShakeOffset = { x: 0, y: 0 };
  let titleOrbitAngle = TITLE_STATIC_ORBIT_ANGLE;
  let cameraMode = 'chase';

  function reset() {
    initialized = false;
    currentFov = baseFov;
    lastTargetFov = baseFov;
    lookAheadX = 0;
    lookAheadY = 0;
    lookAheadZ = 0;
    currentDriftYaw = 0;
    lastShakeOffset.x = 0;
    lastShakeOffset.y = 0;
    titleOrbitAngle = TITLE_STATIC_ORBIT_ANGLE;
    cameraMode = 'chase';
    if (camera && Number.isFinite(camera.fov) && Math.abs(camera.fov - baseFov) > 1e-4) {
      camera.fov = baseFov;
      camera.updateProjectionMatrix?.();
    }
  }

  function updateCamera(state, activeBackend, elapsed) {
    const dt = Number.isFinite(elapsed) && elapsed > 0 ? Math.min(elapsed, 0.25) : 0;
    const focus = state.driving ? state.activeCar : state.player;
    const reducedMotion = Boolean(state.settings?.reducedMotion);
    const focusFrame = localFrame(focus.pos, state.viewForward);
    state.viewForward = focusFrame.forward;

    if (state.menu?.screen === 'title') {
      cameraMode = 'titleDiorama';
      if (!initialized) {
        currentDist = TITLE_DIORAMA_DIST;
        currentHeight = TITLE_DIORAMA_HEIGHT;
        titleOrbitAngle = TITLE_STATIC_ORBIT_ANGLE;
        initialized = true;
      } else {
        const alpha = reducedMotion ? 1 : dampAlpha(OFFSET_EASE_RATE * 0.5, dt);
        currentDist += (TITLE_DIORAMA_DIST - currentDist) * alpha;
        currentHeight += (TITLE_DIORAMA_HEIGHT - currentHeight) * alpha;
      }
      if (!reducedMotion) {
        titleOrbitAngle += dt * TITLE_ORBIT_SPEED;
      }
      currentFov = baseFov;
      lastTargetFov = baseFov;
      if (camera && Math.abs(camera.fov - baseFov) > 1e-4) {
        camera.fov = baseFov;
        camera.updateProjectionMatrix?.();
      }
      lastShakeOffset.x = 0;
      lastShakeOffset.y = 0;
      const terrain = state.planet.terrain;
      const focusTerrainH = terrain ? sampleTerrainHeight(terrain, focus.pos) : 0;
      const orbitForward = rotateInTangentPlane(state.viewForward, focus.pos, titleOrbitAngle);
      const camAnchor = surfacePoint(
        focus.pos,
        state.planet.radius,
        focusTerrainH + currentHeight,
      );
      camera.position.set(
        camAnchor.x - orbitForward.x * currentDist,
        camAnchor.y - orbitForward.y * currentDist,
        camAnchor.z - orbitForward.z * currentDist,
      );
      const camDir = normalize(camera.position);
      const camGroundH = terrain ? sampleTerrainHeight(terrain, camDir) : 0;
      const minCamR = state.planet.radius + camGroundH + 4.0;
      const camLen = camera.position.length();
      if (camLen < minCamR) camera.position.multiplyScalar(minCamR / camLen);
      camera.up.set(focus.pos.x, focus.pos.y, focus.pos.z);
      const lookAtPt = surfacePoint(focus.pos, state.planet.radius, focusTerrainH + 1.8);
      camera.lookAt(lookAtPt.x, lookAtPt.y, lookAtPt.z);
      camera.updateMatrixWorld();
      const camAltitude = Math.max(2, camera.position.length() - (state.planet.radius + camGroundH));
      const horizonDist = horizonDistance(camAltitude, state.planet.radius);
      if (scene?.fog) {
        scene.fog.near = horizonDist * 0.45;
        scene.fog.far = horizonDist;
      }
      return { focus, camAltitude, horizonDist };
    }

    cameraMode = 'chase';
    if (state.driving) {
      const diff = signedTangentAngle(state.viewForward, focus.forward, focus.pos);
      state.viewForward = rotateInTangentPlane(
        state.viewForward,
        focus.pos,
        diff * Math.min(1, dt * 4),
      );
    }

    const targetOffset = cameraOffsetFor(activeBackend, state.driving);
    if (!initialized) {
      currentDist = targetOffset.dist;
      currentHeight = targetOffset.height;
      currentFov = baseFov;
      lookAheadX = 0;
      lookAheadY = 0;
      lookAheadZ = 0;
      currentDriftYaw = 0;
      initialized = true;
    } else {
      const offsetAlpha = dampAlpha(OFFSET_EASE_RATE, dt);
      currentDist += (targetOffset.dist - currentDist) * offsetAlpha;
      currentHeight += (targetOffset.height - currentHeight) * offsetAlpha;
    }

    const speed = state.driving ? Math.hypot(focus.vf ?? 0, focus.vl ?? 0) : 0;
    const maxSpeed = state.driving ? (focus.stats?.maxSpeed ?? MAX_SPEED) : MAX_SPEED;
    lastTargetFov = computeTargetFov({
      baseFov,
      speed,
      maxSpeed,
      boostTier: state.driving ? (focus.boostTier ?? 0) : 0,
      boostTimer: state.driving ? (focus.boostTimer ?? 0) : 0,
      driving: state.driving,
      activeBackend,
      reducedMotion,
    });
    const fovAlpha = dampAlpha(FOV_EASE_RATE, dt);
    currentFov += (lastTargetFov - currentFov) * (reducedMotion ? 1 : fovAlpha);
    if (camera && Math.abs(camera.fov - currentFov) > 1e-4) {
      camera.fov = currentFov;
      camera.updateProjectionMatrix?.();
    }

    // Subtle lateral Drift yaw swing around the Car while drifting.
    const targetDriftYaw =
      state.driving && focus.drifting && !reducedMotion
        ? clamp(((focus.vl ?? 0) / 10) * MAX_DRIFT_YAW_RAD, -MAX_DRIFT_YAW_RAD, MAX_DRIFT_YAW_RAD)
        : 0;
    currentDriftYaw += (targetDriftYaw - currentDriftYaw) * dampAlpha(DRIFT_YAW_EASE_RATE, dt);
    const orbitForward =
      Math.abs(currentDriftYaw) > 1e-4
        ? rotateInTangentPlane(state.viewForward, focus.pos, currentDriftYaw)
        : state.viewForward;

    // Gentle velocity look-ahead while driving.
    let targetLaX = 0;
    let targetLaY = 0;
    let targetLaZ = 0;
    if (state.driving && !reducedMotion && speed > 0.5) {
      const carFrame = localFrame(focus.pos, focus.forward);
      const vx = carFrame.forward.x * (focus.vf ?? 0) - carFrame.right.x * (focus.vl ?? 0);
      const vy = carFrame.forward.y * (focus.vf ?? 0) - carFrame.right.y * (focus.vl ?? 0);
      const vz = carFrame.forward.z * (focus.vf ?? 0) - carFrame.right.z * (focus.vl ?? 0);
      const vLen = Math.hypot(vx, vy, vz);
      if (vLen > 1e-4) {
        const maxLa = activeBackend === 'touch' ? 2.0 : 3.2;
        const laMag = clamp(speed / Math.max(1, maxSpeed), 0, 1) * maxLa;
        targetLaX = (vx / vLen) * laMag;
        targetLaY = (vy / vLen) * laMag;
        targetLaZ = (vz / vLen) * laMag;
      }
    }
    const laAlpha = dampAlpha(LOOKAHEAD_EASE_RATE, dt);
    lookAheadX += (targetLaX - lookAheadX) * laAlpha;
    lookAheadY += (targetLaY - lookAheadY) * laAlpha;
    lookAheadZ += (targetLaZ - lookAheadZ) * laAlpha;

    const terrain = state.planet.terrain;
    const focusTerrainH = terrain ? sampleTerrainHeight(terrain, focus.pos) : 0;
    const focusAltitude = state.driving ? (focus.elevationOffset ?? 0) : (focus.y ?? 0);
    const camAnchor = surfacePoint(
      focus.pos,
      state.planet.radius,
      focusTerrainH + currentHeight + focusAltitude * 0.65,
    );
    const shakeEnabled =
      Boolean(state.settings?.cameraShake) &&
      !reducedMotion &&
      state.menu.screen === 'playing';
    const shakeOffset = stepCameraShake(state.cameraShake, dt, shakeEnabled);
    lastShakeOffset.x = shakeOffset.x;
    lastShakeOffset.y = shakeOffset.y;

    const orbitFrame = localFrame(focus.pos, orbitForward);
    camera.position.set(
      camAnchor.x -
        orbitForward.x * currentDist +
        focus.pos.x * shakeOffset.y +
        orbitFrame.right.x * shakeOffset.x,
      camAnchor.y -
        orbitForward.y * currentDist +
        focus.pos.y * shakeOffset.y +
        orbitFrame.right.y * shakeOffset.x,
      camAnchor.z -
        orbitForward.z * currentDist +
        focus.pos.z * shakeOffset.y +
        orbitFrame.right.z * shakeOffset.x,
    );
    // Keep chase camera clear of hills directly behind the active body.
    const camDir = normalize(camera.position);
    const camGroundH = terrain ? sampleTerrainHeight(terrain, camDir) : 0;
    const minCamR = state.planet.radius + camGroundH + 2.5;
    const camLen = camera.position.length();
    if (camLen < minCamR) camera.position.multiplyScalar(minCamR / camLen);
    camera.up.set(focus.pos.x, focus.pos.y, focus.pos.z);
    const lookAtPt = surfacePoint(
      focus.pos,
      state.planet.radius,
      focusTerrainH + 1 + focusAltitude * 0.5,
    );
    camera.lookAt(
      lookAtPt.x + lookAheadX,
      lookAtPt.y + lookAheadY,
      lookAtPt.z + lookAheadZ,
    );
    camera.updateMatrixWorld();

    // Fog ends at the geometric horizon for the camera's height above local ground.
    const camAltitude = Math.max(2, camera.position.length() - (state.planet.radius + camGroundH));
    const horizonDist = horizonDistance(camAltitude, state.planet.radius);
    if (scene?.fog) {
      scene.fog.near = horizonDist * 0.45;
      scene.fog.far = horizonDist;
    }

    return { focus, camAltitude, horizonDist };
  }

  function getCameraState() {
    return {
      mode: cameraMode,
      titleOrbitAngle,
      dist: currentDist,
      height: currentHeight,
      fov: currentFov,
      targetFov: lastTargetFov,
      lookAheadDist: Math.hypot(lookAheadX, lookAheadY, lookAheadZ),
      driftYaw: currentDriftYaw,
      shakeOffset: { ...lastShakeOffset },
    };
  }

  return {
    updateCamera,
    reset,
    getCameraState,
  };
}
