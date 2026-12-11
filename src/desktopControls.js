// Desktop Input backend (ADR-0005): owns its own state and maps it into shared
// game commands. W/Up throttle, S/Down brake then reverse, A/D and arrows steer
// through a short ramp, Space holds the Handbrake, E enters/exits the Car, and
// the mouse cursor raycasts onto the ground for the aim point. No pointer lock
// and no fire button.

import { bindVisibilityHideReset } from './input.js';

/** Steering ramp rate toward full deflection (1/s). */
export const STEER_RAMP_UP = 6.0;
/** Steering ramp rate returning toward neutral or reversing direction (1/s). */
export const STEER_RAMP_RETURN = 8.0;
/** Driving keys whose default browser actions (button click, page scroll) are suppressed during gameplay. */
export const PREVENT_DEFAULT_PLAYING_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
/** Physical key codes that drive throttle, steering, or Handbrake on Desktop. */
export const DRIVING_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/**
 * @typedef {{
 *   throttle: number,
 *   steerTarget: number,
 *   steer: number,
 *   handbrake: boolean,
 *   action: boolean,
 *   cursorNdcX: number | null,
 *   cursorNdcY: number | null,
 *   cursorMoved: boolean,
 *   aimPoint: { x: number, z: number } | null,
 * }} DesktopInputState
 * @returns {DesktopInputState}
 */
export function createDesktopState() {
  return {
    throttle: 0,
    steerTarget: 0,
    steer: 0,
    handbrake: false,
    action: false,
    cursorNdcX: null,
    cursorNdcY: null,
    cursorMoved: false,
    aimPoint: null,
  };
}

/**
 * Clear transient Desktop driving/action state while preserving cursor aim.
 * @param {DesktopInputState} state
 * @returns {DesktopInputState}
 */
export function resetDesktopState(state) {
  state.throttle = 0;
  state.steerTarget = 0;
  state.steer = 0;
  state.handbrake = false;
  state.action = false;
  return state;
}

/**
 * Advance the desktop steering ramp one fixed tick.
 * @param {DesktopInputState} state
 * @param {number} dt seconds
 * @returns {DesktopInputState}
 */
export function stepDesktopState(state, dt) {
  const diff = state.steerTarget - state.steer;
  if (diff === 0) return state;
  const returning = state.steerTarget === 0 || state.steer * state.steerTarget < 0;
  const rate = returning ? STEER_RAMP_RETURN : STEER_RAMP_UP;
  const step = rate * dt;
  if (Math.abs(diff) <= step) {
    state.steer = state.steerTarget;
  } else {
    state.steer += Math.sign(diff) * step;
  }
  state.steer = Math.max(-1, Math.min(1, state.steer));
  return state;
}

/**
 * Intersect a 3D ray with the horizontal ground plane y = groundY.
 * Returns null when the ray is parallel to or points away from the plane.
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, y: number, z: number }} dir
 * @param {number} [groundY]
 * @returns {{ x: number, z: number } | null}
 */
export function intersectGroundPlane(origin, dir, groundY = 0) {
  if (dir.y >= -1e-6) return null;
  const t = (groundY - origin.y) / dir.y;
  if (t <= 0) return null;
  return {
    x: origin.x + dir.x * t,
    z: origin.z + dir.z * t,
  };
}

/**
 * Map DesktopInputState into the shared GameCommands shape.
 * The Gun fires continuously on Desktop with no fire button.
 * @param {DesktopInputState} state
 * @returns {import('./input.js').GameCommands}
 */
export function desktopToCommands(state) {
  return {
    drive: {
      throttle: state.throttle,
      steer: state.steer,
      handbrake: state.handbrake,
    },
    walk: {
      moveX: state.steerTarget,
      moveZ: state.throttle,
    },
    aimPoint: state.aimPoint
      ? (typeof state.aimPoint.y === 'number'
          ? { x: state.aimPoint.x, y: state.aimPoint.y, z: state.aimPoint.z }
          : { x: state.aimPoint.x, z: state.aimPoint.z })
      : null,
    aimYaw: null,
    aimActive: state.aimPoint !== null,
    fire: true,
    action: state.action,
    jump: false,
  };
}

/**
 * Wire keyboard + cursor listeners into a DesktopInputState.
 * Never requests pointer lock; ignores touch pointer events.
 * @param {DesktopInputState} state
 * @param {{ getBoundingClientRect: Function }} canvasEl
 * @param {{ addEventListener: Function, removeEventListener: Function, document?: any }} [target]
 * @param {{ onActivity?: Function, document?: any }} [opts]
 * @returns {{ reset: Function, dispose: Function }}
 */
export function desktopBackend(state, canvasEl, target = globalThis, opts = {}) {
  const held = new Set();

  const isPlaying = () => (typeof opts.isPlaying === 'function' ? Boolean(opts.isPlaying()) : true);

  const applyKeys = () => {
    if (!isPlaying()) return;
    const left = held.has('KeyA') || held.has('ArrowLeft');
    const right = held.has('KeyD') || held.has('ArrowRight');
    const fwd = held.has('KeyW') || held.has('ArrowUp');
    const back = held.has('KeyS') || held.has('ArrowDown');
    state.steerTarget = (right ? 1 : 0) - (left ? 1 : 0);
    state.throttle = (fwd ? 1 : 0) - (back ? 1 : 0);
    state.handbrake = held.has('Space');
  };

  const suspend = () => {
    resetDesktopState(state);
  };

  const resume = () => {
    state.action = false;
    applyKeys();
  };

  const reset = () => {
    held.clear();
    resetDesktopState(state);
  };

  const isShortcutChord = (e) => {
    if (PREVENT_DEFAULT_PLAYING_CODES.has(e.code)) return false;
    if (DRIVING_KEY_CODES.has(e.code)) {
      // While already driving or repeating a held key, tolerate modifier flicker
      // (including Ctrl/Meta) so WASD does not drop mid-drive; from idle, keep
      // browser shortcuts like Cmd+W / Ctrl+D untouched.
      if (e.repeat || hasHeldDrivingKeys()) return false;
      return Boolean(e.ctrlKey || e.metaKey);
    }
    return Boolean(e.ctrlKey || e.metaKey || e.altKey);
  };

  const hasHeldDrivingKeys = () => {
    for (const code of DRIVING_KEY_CODES) {
      if (held.has(code)) return true;
    }
    return false;
  };

  const keyDown = (e) => {
    if (isShortcutChord(e)) return;
    const playing = isPlaying();
    if (playing && PREVENT_DEFAULT_PLAYING_CODES.has(e.code)) {
      e.preventDefault?.();
    }
    held.add(e.code);
    if (playing) {
      if (e.code === 'KeyE' && !e.repeat) state.action = true;
      applyKeys();
    }
    opts.onActivity?.();
  };

  const keyUp = (e) => {
    held.delete(e.code);
    applyKeys();
  };

  const pointerMove = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.cursorNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    state.cursorNdcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    state.cursorMoved = true;
  };

  const pointerDown = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    opts.onActivity?.();
  };

  target.addEventListener('keydown', keyDown);
  target.addEventListener('keyup', keyUp);
  target.addEventListener('blur', reset);
  target.addEventListener('pointermove', pointerMove);
  target.addEventListener('pointerdown', pointerDown);
  const unbindVisibility = bindVisibilityHideReset(target, reset, opts.document);

  return {
    reset,
    suspend,
    resume,
    getHeldKeys: () => Array.from(held),
    hasHeldDrivingKeys,
    dispose() {
      target.removeEventListener('keydown', keyDown);
      target.removeEventListener('keyup', keyUp);
      target.removeEventListener('blur', reset);
      target.removeEventListener('pointermove', pointerMove);
      target.removeEventListener('pointerdown', pointerDown);
      unbindVisibility();
    },
  };
}
