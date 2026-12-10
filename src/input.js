// Logic layer: shared game command shape and per-backend camera presets (ADR-0005).
// Touch and Desktop each own their own state and map into GameCommands; there is
// no shared input state object.

/**
 * @typedef {{
 *   drive: { throttle: number, steer: number, handbrake: boolean },
 *   walk: { moveX: number, moveZ: number },
 *   aimPoint: { x: number, z: number } | null,
 *   aimYaw: number | null,
 *   aimActive: boolean,
 *   fire: boolean,
 *   action: boolean,
 *   jump: boolean,
 * }} GameCommands
 * @returns {GameCommands}
 */
export function createGameCommands() {
  return {
    drive: { throttle: 0, steer: 0, handbrake: false },
    walk: { moveX: 0, moveZ: 0 },
    aimPoint: null,
    aimYaw: null,
    aimActive: false,
    fire: false,
    action: false,
    jump: false,
  };
}

/** Camera height and distance per Input backend and body state (ADR-0005). */
export const CAMERA_PRESETS = {
  desktop: {
    driving: { dist: 12, height: 8 },
    onFoot: { dist: 10, height: 7 },
  },
  touch: {
    driving: { dist: 8, height: 5 },
    onFoot: { dist: 8, height: 5 },
  },
};

/**
 * Follow-camera offset for the active Input backend and body state.
 * @param {'desktop' | 'touch'} backend
 * @param {boolean} driving
 * @returns {{ dist: number, height: number }}
 */
export function cameraOffsetFor(backend, driving) {
  const group = CAMERA_PRESETS[backend] ?? CAMERA_PRESETS.touch;
  return driving ? group.driving : group.onFoot;
}
