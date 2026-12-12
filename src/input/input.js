// Logic layer: shared game command shape and per-backend camera presets (ADR-0007).
// Touch, Desktop, and Gamepad each own their own state and map into GameCommands;
// there is no shared input state object.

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

/** Camera height and distance per Input backend and body state (ADR-0007). */
export const CAMERA_PRESETS = {
  desktop: {
    driving: { dist: 12, height: 8 },
    onFoot: { dist: 9, height: 6 },
  },
  touch: {
    driving: { dist: 8, height: 5 },
    onFoot: { dist: 6, height: 3.8 },
  },
  gamepad: {
    driving: { dist: 12, height: 8 },
    onFoot: { dist: 9, height: 6 },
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

/** Valid values for the Controls setting (ADR-0007, tickets #41, #129). */
export const CONTROLS_MODES = ['auto', 'touch', 'desktop', 'gamepad'];
/** localStorage key for the saved Settings object containing Controls (ticket #115). */
export const CONTROLS_SETTING_KEY = 'orbit_eats_settings_v2';
/** Legacy v1 localStorage key for the Controls setting. */
export const LEGACY_CONTROLS_SETTING_KEY = 'blink-controls-setting';

const VALID_BACKENDS = new Set(['touch', 'desktop', 'gamepad']);
const VALID_MODES = new Set(CONTROLS_MODES);

/**
 * Create the input backend selector state (ADR-0007, tickets #41, #129).
 * @param {{ initialCoarse?: boolean, setting?: string }} [opts]
 * @returns {{ setting: 'auto' | 'touch' | 'desktop' | 'gamepad', lastInput: 'touch' | 'desktop' | 'gamepad' }}
 */
export function createInputSelector({ initialCoarse = false, setting = 'auto' } = {}) {
  return {
    setting: VALID_MODES.has(setting) ? setting : 'auto',
    lastInput: initialCoarse ? 'touch' : 'desktop',
  };
}

/**
 * Resolve the currently active Input backend from selector state.
 * @param {{ setting: 'auto' | 'touch' | 'desktop' | 'gamepad', lastInput: 'touch' | 'desktop' | 'gamepad' }} selector
 * @returns {'touch' | 'desktop' | 'gamepad'}
 */
export function activeBackend(selector) {
  if (VALID_BACKENDS.has(selector.setting)) return selector.setting;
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
    const raw = storage?.getItem?.(CONTROLS_SETTING_KEY);
    if (!raw) return 'auto';
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'auto';
    return VALID_MODES.has(parsed.controls) ? parsed.controls : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * Persist the Controls setting into the versioned Settings JSON payload.
 * @param {string} mode
 * @param {{ getItem?: Function, setItem: Function } | null} [storage]
 */
export function saveControlsSetting(mode, storage = globalThis.localStorage) {
  if (!VALID_MODES.has(mode)) return;
  try {
    let base = {};
    const existing = storage?.getItem?.(CONTROLS_SETTING_KEY);
    if (existing) {
      try {
        const parsed = JSON.parse(existing);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          base = parsed;
        }
      } catch {
        base = {};
      }
    }
    storage?.setItem?.(
      CONTROLS_SETTING_KEY,
      JSON.stringify({ ...base, schemaVersion: 2, controls: mode }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

function transitionAndResetInactive(selector, nextFn, resetters) {
  const prev = activeBackend(selector);
  const next = nextFn();
  if (next !== prev) {
    resetters?.[prev]?.();
    return { active: next, switched: true, cleared: prev };
  }
  return { active: next, switched: false, cleared: null };
}

/**
 * Record real input activity and, if the active Input backend changed, reset
 * stale state on the newly inactive backend without disturbing the active one
 * (ticket #79).
 * @param {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }} selector
 * @param {'touch' | 'desktop'} kind
 * @param {{ desktop?: Function, touch?: Function }} [resetters]
 * @returns {{ active: 'touch' | 'desktop', switched: boolean, cleared: 'touch' | 'desktop' | null }}
 */
export function recordInputAndResetInactive(selector, kind, resetters = {}, opts = {}) {
  if (
    kind === 'touch' &&
    opts.intentional === false &&
    opts.hasActiveDesktopKeys &&
    activeBackend(selector) === 'desktop'
  ) {
    return { active: 'desktop', switched: false, cleared: null };
  }
  return transitionAndResetInactive(selector, () => recordInput(selector, kind), resetters);
}

/**
 * Update the Controls setting and, if the active Input backend changed, reset
 * stale state on the newly inactive backend (ticket #79).
 * @param {{ setting: 'auto' | 'touch' | 'desktop', lastInput: 'touch' | 'desktop' }} selector
 * @param {string} mode
 * @param {{ desktop?: Function, touch?: Function }} [resetters]
 * @returns {{ active: 'touch' | 'desktop', switched: boolean, cleared: 'touch' | 'desktop' | null }}
 */
export function setControlsSettingAndResetInactive(selector, mode, resetters = {}) {
  return transitionAndResetInactive(selector, () => setControlsSetting(selector, mode), resetters);
}

/**
 * Bind `visibilitychange` listeners on `doc` (and `target` if distinct) so
 * `onReset` fires whenever the page becomes hidden. Returns an unbind function.
 * @param {{ addEventListener?: Function, removeEventListener?: Function, document?: any } | null} target
 * @param {Function} onReset
 * @param {any} [docOverride]
 * @returns {() => void}
 */
export function bindVisibilityHideReset(target, onReset, docOverride = null) {
  const doc = docOverride ?? target?.document ?? globalThis.document ?? null;
  const onVisibilityChange = () => {
    if (!doc || doc.hidden !== false || doc.visibilityState === 'hidden') {
      onReset();
    }
  };
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (target && target !== doc && typeof target.addEventListener === 'function') {
    target.addEventListener('visibilitychange', onVisibilityChange);
  }
  return () => {
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (target && target !== doc && typeof target.removeEventListener === 'function') {
      target.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

/**
 * Reset transient driving/touch inputs whenever the game enters or leaves
 * active play (e.g., Shop, Perk, or Pause modals) and blur any focused modal
 * button when returning to play so fresh inputs work immediately (ticket #79).
 * @param {string} prevScreen
 * @param {string} nextScreen
 * @param {{ desktop?: Function, touch?: Function }} [resetters]
 * @param {{ document?: { activeElement?: { blur?: Function } | null } }} [opts]
 * @returns {{ reset: boolean, blurred: boolean }}
 */
export function syncInputForMenuTransition(prevScreen, nextScreen, resetters = {}, opts = {}) {
  if (prevScreen === nextScreen) return { reset: false, blurred: false };
  if (prevScreen !== 'playing' && nextScreen !== 'playing') {
    return { reset: false, blurred: false };
  }
  if (nextScreen === 'playing') {
    if (typeof resetters?.desktopResume === 'function') {
      resetters.desktopResume();
    } else {
      resetters?.desktop?.();
    }
  } else if (typeof resetters?.desktopSuspend === 'function') {
    resetters.desktopSuspend();
  } else {
    resetters?.desktop?.();
  }
  resetters?.touch?.();
  resetters?.gamepad?.();
  let blurred = false;
  if (nextScreen === 'playing') {
    const activeEl = opts.document?.activeElement;
    if (activeEl && typeof activeEl.blur === 'function') {
      activeEl.blur();
      blurred = true;
    }
  }
  return { reset: true, blurred };
}

/**
 * Attach a click handler to a HUD button that always blurs the button after
 * click so Space / Enter driving keys never re-trigger the button (ticket #85).
 * @param {{ addEventListener?: Function, removeEventListener?: Function, blur?: Function } | null} buttonEl
 * @param {(e: any) => void} handler
 * @returns {() => void}
 */
export function bindHudButtonClick(buttonEl, handler) {
  if (!buttonEl || typeof buttonEl.addEventListener !== 'function') return () => {};
  const onClick = (e) => {
    handler(e);
    if (typeof buttonEl.blur === 'function') buttonEl.blur();
  };
  buttonEl.addEventListener('click', onClick);
  return () => buttonEl.removeEventListener?.('click', onClick);
}


