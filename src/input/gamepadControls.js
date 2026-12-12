// Gamepad Input backend (ADR-0007, ticket #129): owns its own isolated state
// and maps W3C Standard Gamepad (with raw axes[0..3] / buttons[0..9] fallback
// for non-standard controllers) into shared GameCommands. Zero DOM/Three.js
// dependencies so all polling, deadzones, hot-swap gates, and disconnect logic
// stay deterministically testable.

import { bindVisibilityHideReset } from './input.js';

/** Default inner radial deadzone (15%). */
export const GAMEPAD_DEFAULT_DEADZONE = 0.15;
/** Minimum configurable inner radial deadzone (10%). */
export const GAMEPAD_MIN_DEADZONE = 0.1;
/** Maximum configurable inner radial deadzone (35%). */
export const GAMEPAD_MAX_DEADZONE = 0.35;
/** Outer radial saturation threshold. */
export const GAMEPAD_OUTER_DEADZONE = 0.95;
/** Steering stick response curve exponent for fine highway control. */
export const GAMEPAD_STEER_EXPONENT = 1.6;
/** Aim stick response curve exponent for crisp 360 aiming. */
export const GAMEPAD_AIM_EXPONENT = 1.1;
/** Analog trigger resting deadzone. */
export const GAMEPAD_TRIGGER_DEADZONE = 0.05;
/** Minimum stick/trigger deflection required to auto hot-swap to Gamepad. */
export const GAMEPAD_HOTSWAP_THRESHOLD = 0.25;
/** Right-stick radial magnitude at or above which auto-fire engages. */
export const GAMEPAD_AIM_FIRE_DEADZONE = 0.25;
/** Left-stick threshold for discrete menu navigation steps. */
export const GAMEPAD_MENU_AXIS_THRESHOLD = 0.5;
/** Left-stick release hysteresis for menu navigation steps. */
export const GAMEPAD_MENU_AXIS_RELEASE = 0.3;

const BUTTON_COUNT_STANDARD = 16;
const BUTTON_COUNT_FALLBACK = 10;

/**
 * Clamp a configured Gamepad deadzone into the supported 10%–35% range.
 * @param {number} value
 * @returns {number}
 */
export function clampGamepadDeadzone(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return GAMEPAD_DEFAULT_DEADZONE;
  return Math.max(GAMEPAD_MIN_DEADZONE, Math.min(GAMEPAD_MAX_DEADZONE, num));
}

/**
 * Apply a radial scaled deadzone (never axial) with response curve exponent.
 * @param {number} x
 * @param {number} y
 * @param {number} [inner]
 * @param {number} [outer]
 * @param {number} [exponent]
 * @returns {{ x: number, y: number, mag: number }}
 */
export function applyRadialDeadzone(
  x,
  y,
  inner = GAMEPAD_DEFAULT_DEADZONE,
  outer = GAMEPAD_OUTER_DEADZONE,
  exponent = GAMEPAD_STEER_EXPONENT,
) {
  const rx = Number.isFinite(x) ? x : 0;
  const ry = Number.isFinite(y) ? y : 0;
  const mag = Math.hypot(rx, ry);
  if (mag <= inner) return { x: 0, y: 0, mag: 0 };
  const clamped = Math.min(mag, outer);
  const span = Math.max(1e-6, outer - inner);
  const norm = Math.max(0, Math.min(1, (clamped - inner) / span));
  const curved = norm ** exponent;
  const scale = curved / mag;
  return { x: rx * scale, y: ry * scale, mag: norm };
}

function applyTriggerDeadzone(value, deadzone = GAMEPAD_TRIGGER_DEADZONE) {
  const v = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  if (v <= deadzone) return 0;
  return Math.min(1, (v - deadzone) / (1 - deadzone));
}

function readButtonValue(buttons, index) {
  const btn = buttons?.[index];
  if (!btn) return 0;
  if (typeof btn.value === 'number' && Number.isFinite(btn.value)) {
    return Math.max(0, Math.min(1, btn.value));
  }
  return btn.pressed ? 1 : 0;
}

function readButtonPressed(buttons, index) {
  const btn = buttons?.[index];
  if (!btn) return false;
  if (typeof btn.pressed === 'boolean') return btn.pressed;
  return typeof btn.value === 'number' && Number.isFinite(btn.value) && btn.value > 0.5;
}

function readAxis(axes, index) {
  const v = axes?.[index];
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
}

function gamepadHasActivity(gp) {
  if (!gp || gp.connected === false) return false;
  const lx = readAxis(gp.axes, 0);
  const ly = readAxis(gp.axes, 1);
  const rx = readAxis(gp.axes, 2);
  const ry = readAxis(gp.axes, 3);
  if (Math.hypot(lx, ly) >= GAMEPAD_HOTSWAP_THRESHOLD) return true;
  if (Math.hypot(rx, ry) >= GAMEPAD_HOTSWAP_THRESHOLD) return true;
  const lt = readButtonValue(gp.buttons, 6);
  const rt = readButtonValue(gp.buttons, 7);
  if (lt >= GAMEPAD_HOTSWAP_THRESHOLD || rt >= GAMEPAD_HOTSWAP_THRESHOLD) return true;
  const count = gp.mapping === 'standard' ? BUTTON_COUNT_STANDARD : BUTTON_COUNT_FALLBACK;
  for (let i = 0; i < count; i++) {
    if (readButtonPressed(gp.buttons, i)) return true;
  }
  return false;
}

/**
 * Pick the active connected gamepad from a sparse `navigator.getGamepads()` array.
 * Prefers `preferredIndex` if still connected; otherwise prefers any active pad,
 * falling back to the first connected slot.
 * @param {ArrayLike<Gamepad | null | undefined> | null | undefined} gamepads
 * @param {number | null} [preferredIndex]
 */
export function selectConnectedGamepad(gamepads, preferredIndex = null) {
  if (!gamepads || typeof gamepads.length !== 'number') return null;
  let firstConnected = null;
  let firstActive = null;
  for (let i = 0; i < gamepads.length; i++) {
    const gp = gamepads[i];
    if (!gp || gp.connected === false) continue;
    const idx = typeof gp.index === 'number' ? gp.index : i;
    if (preferredIndex !== null && idx === preferredIndex) {
      return gp;
    }
    if (!firstConnected) firstConnected = gp;
    if (!firstActive && gamepadHasActivity(gp)) firstActive = gp;
  }
  return firstActive ?? firstConnected;
}

/**
 * Create isolated GamepadInputState.
 */
export function createGamepadState() {
  return {
    throttle: 0,
    steer: 0,
    handbrake: false,
    moveX: 0,
    moveZ: 0,
    aimActive: false,
    aimYaw: null,
    fire: false,
    action: false,
    jump: false,
    connected: false,
    activeIndex: null,
    nonStandard: false,
    gamepadId: '',
    prevButtons: Array(BUTTON_COUNT_STANDARD).fill(false),
    menuAxisX: 0,
    menuAxisY: 0,
  };
}

/**
 * Clear transient Gamepad driving, movement, aim, and button outputs.
 * Pass `{ preservePrevButtons: true }` on menu transitions so holding a button
 * across a screen change does not double-fire a rising edge.
 * @param {ReturnType<typeof createGamepadState>} state
 * @param {{ preservePrevButtons?: boolean }} [opts]
 */
export function resetGamepadState(state, opts = {}) {
  state.throttle = 0;
  state.steer = 0;
  state.handbrake = false;
  state.moveX = 0;
  state.moveZ = 0;
  state.aimActive = false;
  state.aimYaw = null;
  state.fire = false;
  state.action = false;
  state.jump = false;
  if (!opts.preservePrevButtons) {
    for (let i = 0; i < state.prevButtons.length; i++) {
      state.prevButtons[i] = false;
    }
    state.menuAxisX = 0;
    state.menuAxisY = 0;
  }
  return state;
}

/**
 * Poll a fresh `navigator.getGamepads()` snapshot into `GamepadInputState`.
 * Tracks explicit `prevButtons` rising edges (independent of `gamepad.timestamp`).
 * @param {ReturnType<typeof createGamepadState>} state
 * @param {ArrayLike<Gamepad | null | undefined> | null | undefined} gamepads
 * @param {{ deadzone?: number }} [opts]
 */
export function pollGamepadState(state, gamepads, opts = {}) {
  const deadzone = clampGamepadDeadzone(opts.deadzone);
  const gp = selectConnectedGamepad(gamepads, state.activeIndex);
  if (!gp) {
    const hadActive = state.activeIndex !== null || state.connected;
    resetGamepadState(state);
    state.connected = false;
    state.activeIndex = null;
    state.nonStandard = false;
    state.gamepadId = '';
    return {
      connected: false,
      active: false,
      disconnected: hadActive,
      pausePressed: false,
      menuNav: { dx: 0, dy: 0, confirm: false, cancel: false },
    };
  }

  const gpIndex = typeof gp.index === 'number' ? gp.index : 0;
  const isStandard = gp.mapping === 'standard';
  const buttonCount = isStandard ? BUTTON_COUNT_STANDARD : BUTTON_COUNT_FALLBACK;
  state.connected = true;
  state.activeIndex = gpIndex;
  state.nonStandard = !isStandard;
  state.gamepadId = typeof gp.id === 'string' ? gp.id : '';

  const rawLX = readAxis(gp.axes, 0);
  const rawLY = readAxis(gp.axes, 1);
  const rawRX = readAxis(gp.axes, 2);
  const rawRY = readAxis(gp.axes, 3);
  const rawLT = readButtonValue(gp.buttons, 6);
  const rawRT = readButtonValue(gp.buttons, 7);

  const pressed = new Array(BUTTON_COUNT_STANDARD).fill(false);
  let anyButtonPressed = false;
  for (let i = 0; i < buttonCount; i++) {
    const p = readButtonPressed(gp.buttons, i);
    pressed[i] = p;
    if (p) anyButtonPressed = true;
  }

  const rawLeftMag = Math.hypot(rawLX, rawLY);
  const rawRightMag = Math.hypot(rawRX, rawRY);
  const active =
    anyButtonPressed ||
    rawLeftMag >= GAMEPAD_HOTSWAP_THRESHOLD ||
    rawRightMag >= GAMEPAD_HOTSWAP_THRESHOLD ||
    rawLT >= GAMEPAD_HOTSWAP_THRESHOLD ||
    rawRT >= GAMEPAD_HOTSWAP_THRESHOLD;

  // Left Stick: steer (driving) & 360 walk (on foot)
  const left = applyRadialDeadzone(
    rawLX,
    rawLY,
    deadzone,
    GAMEPAD_OUTER_DEADZONE,
    GAMEPAD_STEER_EXPONENT,
  );
  state.steer = left.x;
  state.moveX = left.x;
  state.moveZ = -left.y;

  // Arcade triggers: RT throttle (+), LT brake/reverse (-)
  const rt = applyTriggerDeadzone(rawRT);
  const lt = applyTriggerDeadzone(rawLT);
  state.throttle = Math.max(-1, Math.min(1, rt - lt));

  // Right Stick: 360 twin-stick aim matching aimStick.js convention + auto-fire at >= 0.25
  const right = applyRadialDeadzone(
    rawRX,
    rawRY,
    deadzone,
    GAMEPAD_OUTER_DEADZONE,
    GAMEPAD_AIM_EXPONENT,
  );
  if (right.mag > 0) {
    state.aimActive = true;
    state.aimYaw = Math.atan2(right.x, -right.y);
  } else {
    state.aimActive = false;
    state.aimYaw = null;
  }

  // Held flags: LB (4) or A (0) Handbrake; Right Stick >= 0.25 or RB (5) fire
  state.handbrake = pressed[4] || pressed[0];
  state.fire = rawRightMag >= GAMEPAD_AIM_FIRE_DEADZONE || pressed[5];

  const rising = (idx) => Boolean(pressed[idx] && !state.prevButtons[idx]);

  // Rising-edge gameplay triggers: X (2) / Y (3) Action, A (0) Jump, Start (9) Pause
  if (rising(2) || rising(3)) state.action = true;
  if (rising(0)) state.jump = true;
  const pausePressed = rising(9);

  // Edge-triggered menu navigation: D-pad (12..15) + Left Stick hysteresis + A/B
  const dpadDx = (rising(15) ? 1 : 0) - (rising(14) ? 1 : 0);
  const dpadDy = (rising(13) ? 1 : 0) - (rising(12) ? 1 : 0);

  let stickDx = 0;
  if (Math.abs(rawLX) < GAMEPAD_MENU_AXIS_RELEASE) {
    state.menuAxisX = 0;
  } else if (rawLX >= GAMEPAD_MENU_AXIS_THRESHOLD && state.menuAxisX !== 1) {
    state.menuAxisX = 1;
    stickDx = 1;
  } else if (rawLX <= -GAMEPAD_MENU_AXIS_THRESHOLD && state.menuAxisX !== -1) {
    state.menuAxisX = -1;
    stickDx = -1;
  }

  let stickDy = 0;
  if (Math.abs(rawLY) < GAMEPAD_MENU_AXIS_RELEASE) {
    state.menuAxisY = 0;
  } else if (rawLY >= GAMEPAD_MENU_AXIS_THRESHOLD && state.menuAxisY !== 1) {
    state.menuAxisY = 1;
    stickDy = 1;
  } else if (rawLY <= -GAMEPAD_MENU_AXIS_THRESHOLD && state.menuAxisY !== -1) {
    state.menuAxisY = -1;
    stickDy = -1;
  }

  const menuNav = {
    dx: dpadDx || stickDx,
    dy: dpadDy || stickDy,
    confirm: rising(0),
    cancel: rising(1),
  };

  for (let i = 0; i < BUTTON_COUNT_STANDARD; i++) {
    state.prevButtons[i] = pressed[i];
  }

  return {
    connected: true,
    active,
    disconnected: false,
    pausePressed,
    menuNav,
  };
}

/**
 * Map GamepadInputState into the shared GameCommands shape.
 * @param {ReturnType<typeof createGamepadState>} state
 * @returns {import('./input.js').GameCommands}
 */
export function gamepadToCommands(state) {
  return {
    drive: {
      throttle: state.throttle,
      steer: state.steer,
      handbrake: Boolean(state.handbrake),
    },
    walk: {
      moveX: state.moveX,
      moveZ: state.moveZ,
    },
    aimPoint: null,
    aimYaw: state.aimActive ? state.aimYaw : null,
    aimActive: Boolean(state.aimActive),
    fire: Boolean(state.fire),
    action: Boolean(state.action),
    jump: Boolean(state.jump),
  };
}

/**
 * Wire Gamepad connection/disconnect/blur/visibility listeners and fresh per-frame
 * snapshot polling into a GamepadInputState. Never caches `Gamepad` objects from
 * `gamepadconnected` (Chromium snapshots do not mutate).
 * @param {ReturnType<typeof createGamepadState>} state
 * @param {any} [target]
 * @param {{
 *   document?: any,
 *   getGamepads?: () => ArrayLike<Gamepad | null | undefined>,
 *   onActivity?: () => void,
 *   onDisconnect?: (info: { index: number | null, id: string, wasActive: boolean }) => void,
 *   onStatusChange?: (status: { connected: boolean, nonStandard: boolean, id: string }) => void,
 * }} [opts]
 */
export function gamepadBackend(state, target = globalThis, opts = {}) {
  const readGamepads = () => {
    if (typeof opts.getGamepads === 'function') return opts.getGamepads();
    const nav = target?.navigator ?? globalThis.navigator;
    if (typeof nav?.getGamepads === 'function') {
      try {
        return nav.getGamepads();
      } catch {
        return [];
      }
    }
    return [];
  };

  const emitStatus = () => {
    opts.onStatusChange?.({
      connected: state.connected,
      nonStandard: state.nonStandard,
      id: state.gamepadId,
    });
  };

  const reset = (resetOpts) => {
    resetGamepadState(state, resetOpts);
  };

  const onConnected = (e) => {
    const gp = e?.gamepad;
    if (!gp) return;
    const idx = typeof gp.index === 'number' ? gp.index : 0;
    state.connected = true;
    if (state.activeIndex === null) {
      state.activeIndex = idx;
      state.nonStandard = gp.mapping !== 'standard';
      state.gamepadId = typeof gp.id === 'string' ? gp.id : '';
    }
    emitStatus();
  };

  const onDisconnected = (e) => {
    const gp = e?.gamepad;
    const idx = typeof gp?.index === 'number' ? gp.index : null;
    const wasActive =
      state.activeIndex !== null && (idx === null || idx === state.activeIndex);
    if (!wasActive && state.activeIndex !== null) {
      return;
    }
    const prevId = typeof gp?.id === 'string' ? gp.id : state.gamepadId;
    resetGamepadState(state);
    state.activeIndex = null;
    state.connected = false;
    state.nonStandard = false;
    state.gamepadId = '';
    emitStatus();
    opts.onDisconnect?.({ index: idx, id: prevId, wasActive });
  };

  const onBlur = () => {
    resetGamepadState(state);
  };

  const poll = (pollOpts = {}) => {
    const prevNonStandard = state.nonStandard;
    const prevConnected = state.connected;
    const prevIndex = state.activeIndex;
    const prevId = state.gamepadId;
    const result = pollGamepadState(state, readGamepads(), pollOpts);
    if (result.disconnected) {
      emitStatus();
      opts.onDisconnect?.({ index: prevIndex, id: prevId, wasActive: prevIndex !== null });
      return result;
    }
    if (state.nonStandard !== prevNonStandard || state.connected !== prevConnected) {
      emitStatus();
    }
    if (result.active) {
      opts.onActivity?.();
    }
    return result;
  };

  target?.addEventListener?.('gamepadconnected', onConnected);
  target?.addEventListener?.('gamepaddisconnected', onDisconnected);
  target?.addEventListener?.('blur', onBlur);
  const unbindVisibility = bindVisibilityHideReset(target, onBlur, opts.document);

  return {
    poll,
    reset,
    getGamepads: readGamepads,
    dispose() {
      target?.removeEventListener?.('gamepadconnected', onConnected);
      target?.removeEventListener?.('gamepaddisconnected', onDisconnected);
      target?.removeEventListener?.('blur', onBlur);
      unbindVisibility();
      resetGamepadState(state);
    },
  };
}
