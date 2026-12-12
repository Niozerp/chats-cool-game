// Sphere-surface chase camera rig: follow easing, hill clearance, camera shake,
// and dynamic horizon fog (ADR-0004, tickets #43, #114). Clean seam for #119.
import { stepCameraShake } from '../game/settings.js';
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

export function createCameraRig({ camera, scene }) {
  function updateCamera(state, activeBackend, elapsed) {
    const focus = state.driving ? state.activeCar : state.player;
    state.viewForward = localFrame(focus.pos, state.viewForward).forward;
    if (state.driving) {
      const diff = signedTangentAngle(state.viewForward, focus.forward, focus.pos);
      state.viewForward = rotateInTangentPlane(
        state.viewForward,
        focus.pos,
        diff * Math.min(1, elapsed * 4),
      );
    }
    const { dist: camDist, height: camHeight } = cameraOffsetFor(activeBackend, state.driving);
    const focusTerrainH = sampleTerrainHeight(state.planet.terrain, focus.pos);
    const focusAltitude = focus.y ?? 0;
    const camAnchor = surfacePoint(
      focus.pos,
      state.planet.radius,
      focusTerrainH + camHeight + focusAltitude * 0.65,
    );
    const shakeOffset = stepCameraShake(
      state.cameraShake,
      elapsed,
      state.settings.cameraShake && state.menu.screen === 'playing',
    );
    camera.position.set(
      camAnchor.x - state.viewForward.x * camDist + focus.pos.x * shakeOffset.y,
      camAnchor.y - state.viewForward.y * camDist + focus.pos.y * shakeOffset.y + shakeOffset.x,
      camAnchor.z - state.viewForward.z * camDist + focus.pos.z * shakeOffset.y,
    );
    // Keep chase camera clear of hills directly behind the active body.
    const camDir = normalize(camera.position);
    const camGroundH = sampleTerrainHeight(state.planet.terrain, camDir);
    const minCamR = state.planet.radius + camGroundH + 2.5;
    const camLen = camera.position.length();
    if (camLen < minCamR) camera.position.multiplyScalar(minCamR / camLen);
    camera.up.set(focus.pos.x, focus.pos.y, focus.pos.z);
    const lookAtPt = surfacePoint(
      focus.pos,
      state.planet.radius,
      focusTerrainH + 1 + focusAltitude * 0.5,
    );
    camera.lookAt(lookAtPt.x, lookAtPt.y, lookAtPt.z);
    camera.updateMatrixWorld();

    // Fog ends at the geometric horizon for the camera's height above local ground.
    const camAltitude = Math.max(2, camera.position.length() - (state.planet.radius + camGroundH));
    const horizonDist = horizonDistance(camAltitude, state.planet.radius);
    scene.fog.near = horizonDist * 0.45;
    scene.fog.far = horizonDist;

    return { focus, camAltitude, horizonDist };
  }

  return {
    updateCamera,
  };
}
