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
 */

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

/** Valid values for the Controls setting (ticket #41). */
export const CONTROLS_MODES = ['auto', 'touch', 'desktop'];
/** localStorage key for the saved Controls setting. */
export const CONTROLS_SETTING_KEY = 'blink-controls-setting';

const VALID_BACKENDS = new Set(['touch', 'desktop']);
const VALID_MODES = new Set(CONTROLS_MODES);

/**
 * Create the input backend selector state (ADR-0005, ticket #41).
 * @param {{ initialCoarse?: boolean, setting?: string }} [opts]
 * @returns {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }}
 */
export function createInputSelector({ initialCoarse = false, setting = 'auto' } = {}) {
  return {
    setting: VALID_MODES.has(setting) ? setting : 'auto',
    lastInput: initialCoarse ? 'touch' : 'desktop',
  };
}

/**
 * Resolve the currently active Input backend from selector state.
 * @param {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }} selector
 * @returns {'touch' | 'desktop'}
 */
export function activeBackend(selector) {
  if (selector.setting === 'touch' || selector.setting === 'desktop') return selector.setting;
  return selector.lastInput;
}

/**
 * Record the most recent real input type ('touch' or 'desktop') and return the
 * active backend (which stays overridden when setting is not 'auto').
 * @param {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }} selector
 * @param {'touch' | 'desktop'} kind
 * @returns {'touch' | 'desktop'}
 */
export function recordInput(selector, kind) {
  if (VALID_BACKENDS.has(kind)) selector.lastInput = kind;
  return activeBackend(selector);
}

/**
 * Update the Controls setting ('auto' | 'touch' | 'desktop') and return the
 * resulting active backend.
 * @param {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }} selector
 * @param {string} mode
 * @returns {'touch' | 'desktop'}
 */
export function setControlsSetting(selector, mode) {
  if (VALID_MODES.has(mode)) selector.setting = mode;
  return activeBackend(selector);
}

/**
 * Read the saved Controls setting from storage, falling back to 'auto'.
 * @param {{ getItem: Function } | null} [storage]
 * @returns {'auto' | 'touch' | 'desktop'}
 */
export function loadControlsSetting(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem?.(CONTROLS_SETTING_KEY);
    return VALID_MODES.has(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * Persist the Controls setting to storage.
 * @param {string} mode
 * @param {{ setItem: Function } | null} [storage]
 */
export function saveControlsSetting(mode, storage = globalThis.localStorage) {
  if (!VALID_MODES.has(mode)) return;
  try {
    storage?.setItem?.(CONTROLS_SETTING_KEY, mode);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

/**
 * Signed shortest angular difference from `from` to `to` in [-PI, PI].
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function shortestAngle(from, to) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Find the target closest to `origin` in the XZ plane, or null if none.
 * @param {{ x: number, z: number }} origin
 * @param {{ x: number, z: number }[]} targets
 * @returns {{ x: number, z: number } | null}
 */
export function nearestTarget(origin, targets) {
  if (!targets || targets.length === 0) return null;
  let best = null;
  let bestDistSq = Infinity;
  for (const t of targets) {
    const dx = t.x - origin.x;
    const dz = t.z - origin.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = t;
    }
  }
  return best;
}

/**
 * Resolve the Gun's world yaw, full-360 turret offset, fire flag, and target
 * point from shared GameCommands (ticket #41).
 * - Cursor aim (cmd.aimPoint): aims at the ground point.
 * - Active aim stick (cmd.aimActive && cmd.aimYaw !== null): full 360 degrees
 *   relative to viewYaw, with no forward arc clamp.
 * - No active aim: hands the Gun to the nearest target (and fires), or falls
 *   back to body heading when no targets exist.
 * @param {Pick<GameCommands, 'aimPoint' | 'aimYaw' | 'aimActive' | 'fire'>} cmd
 * @param {{ heading: number }} body
 * @param {{ x: number, z: number }} origin
 * @param {{ x: number, z: number }[]} [targets]
 * @param {number} [viewYaw]
 * @returns {{
 *   yaw: number,
 *   carArcOffset: number,
 *   fire: boolean,
 *   source: 'cursor' | 'stick' | 'nearest' | 'heading',
 *   targetPoint: { x: number, z: number } | null,
 * }}
 */
export function resolveGunAim(cmd, body, origin, targets = [], viewYaw = 0) {
  if (cmd.aimPoint) {
    const yaw = Math.atan2(cmd.aimPoint.x - origin.x, cmd.aimPoint.z - origin.z);
    return {
      yaw,
      carArcOffset: shortestAngle(body.heading, yaw),
      fire: Boolean(cmd.fire),
      source: 'cursor',
      targetPoint: { x: cmd.aimPoint.x, z: cmd.aimPoint.z },
    };
  }
  if (cmd.aimActive && cmd.aimYaw !== null) {
    // Screen-space aimYaw: 0 = screen up (+viewYaw), +PI/2 = screen right (viewYaw - PI/2).
    const yaw = viewYaw - cmd.aimYaw;
    return {
      yaw,
      carArcOffset: shortestAngle(body.heading, yaw),
      fire: Boolean(cmd.fire),
      source: 'stick',
      targetPoint: null,
    };
  }
  const target = nearestTarget(origin, targets);
  if (target) {
    const yaw = Math.atan2(target.x - origin.x, target.z - origin.z);
    return {
      yaw,
      carArcOffset: shortestAngle(body.heading, yaw),
      fire: true,
      source: 'nearest',
      targetPoint: { x: target.x, z: target.z },
    };
  }
  return {
    yaw: body.heading,
    carArcOffset: 0,
    fire: Boolean(cmd.fire),
    source: 'heading',
    targetPoint: null,
  };
}
