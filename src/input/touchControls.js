// Touch Input backend (ADR-0005): owns its own state and maps it into shared
// game commands. The left stick drags for analog move/drive; aimStick.js writes
// into the same TouchInputState; action and jump buttons set one-shot flags.
// Pointer identity keeps multi-touch safe next to the aim stick.

import { bindVisibilityHideReset } from './input.js';

/**
 * @typedef {{
 *   moveX: number,
 *   moveZ: number,
 *   aimVecX: number,
 *   aimVecY: number,
 *   aimActive: boolean,
 *   aimYaw: number,
 *   aimSeen: boolean,
 *   fireTouch: boolean,
 *   action: boolean,
 *   jump: boolean,
 * }} TouchInputState
 * @returns {TouchInputState}
 */
export function createTouchState() {
  return {
    moveX: 0,
    moveZ: 0,
    handbrake: false,
    aimVecX: 0,
    aimVecY: 0,
    aimActive: false,
    aimYaw: 0,
    aimSeen: false,
    fireTouch: false,
    action: false,
    jump: false,
  };
}

/**
 * Clear transient Touch movement, handbrake, aim, and button state.
 * @param {TouchInputState} state
 * @returns {TouchInputState}
 */
export function resetTouchState(state) {
  state.moveX = 0;
  state.moveZ = 0;
  state.handbrake = false;
  state.aimVecX = 0;
  state.aimVecY = 0;
  state.aimActive = false;
  state.fireTouch = false;
  state.action = false;
  state.jump = false;
  return state;
}

/**
 * Map TouchInputState into the shared GameCommands shape.
 * @param {TouchInputState} state
 * @returns {import('./input.js').GameCommands}
 */
export function touchToCommands(state) {
  return {
    drive: {
      throttle: state.moveZ,
      steer: state.moveX,
      handbrake: Boolean(state.handbrake),
    },
    walk: {
      moveX: state.moveX,
      moveZ: state.moveZ,
    },
    aimPoint: null,
    aimYaw: state.aimActive ? state.aimYaw : null,
    aimActive: state.aimActive,
    fire: state.fireTouch,
    action: state.action,
    jump: state.jump,
  };
}

/**
 * @param {TouchInputState} state Touch backend's own state
 * @param {HTMLElement} stickEl the draggable knob area (position: relative)
 * @param {{ addEventListener?: Function, removeEventListener?: Function }} [target] window for pointermove/pointerup
 * @param {{ onActivity?: Function }} [opts]
 * @returns {{ dispose: Function }}
 */
export function touchBackend(state, stickEl, target = globalThis, opts = {}) {
  const radius = 50; // px of stick travel treated as full deflection
  let pointerId = null;
  let cachedRect = null;

  const refreshRect = () => {
    cachedRect = stickEl.getBoundingClientRect();
    return cachedRect;
  };
  const invalidateRect = () => {
    cachedRect = null;
  };

  const setFromPoint = (clientX, clientY) => {
    const rect = cachedRect ?? refreshRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = (clientX - cx) / radius;
    let dy = (clientY - cy) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    // screen up = forward
    state.moveX = dx || 0;
    state.moveZ = -dy || 0;
  };

  const reset = () => {
    pointerId = null;
    state.moveX = 0;
    state.moveZ = 0;
  };

  const down = (e) => {
    if (opts.acceptPointer && !opts.acceptPointer(e)) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') e.stopPropagation?.();
    pointerId = e.pointerId ?? 'down';
    if (e.pointerId != null && typeof stickEl.setPointerCapture === 'function') {
      try { stickEl.setPointerCapture(e.pointerId); } catch {}
    }
    refreshRect();
    setFromPoint(e.clientX, e.clientY);
    opts.onActivity?.();
  };
  const move = (e) => {
    if (pointerId !== null && (e.pointerId ?? pointerId) === pointerId) setFromPoint(e.clientX, e.clientY);
  };
  const up = (e) => {
    if (pointerId === null || (e.pointerId ?? pointerId) === pointerId) {
      reset();
    }
  };

  stickEl.addEventListener('pointerdown', down);
  stickEl.addEventListener('touchstart', refreshRect, { passive: true });
  stickEl.addEventListener('lostpointercapture', up);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  target.addEventListener('blur', reset);
  target.addEventListener('resize', invalidateRect);
  target.addEventListener('orientationchange', invalidateRect);
  const unbindVisibility = bindVisibilityHideReset(target, reset, opts.document);
  return {
    reset,
    dispose() {
      stickEl.removeEventListener('pointerdown', down);
      stickEl.removeEventListener('touchstart', refreshRect);
      stickEl.removeEventListener('lostpointercapture', up);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('blur', reset);
      target.removeEventListener('resize', invalidateRect);
      target.removeEventListener('orientationchange', invalidateRect);
      unbindVisibility();
      reset();
    },
  };
}

/**
 * Hold-to-Handbrake DRIFT button beside the left stick (ticket #41).
 * Tracks its own pointerId so it stays multi-touch safe next to the sticks.
 * @param {TouchInputState} state
 * @param {HTMLElement} buttonEl
 * @param {{ addEventListener?: Function, removeEventListener?: Function, document?: any }} [target]
 * @param {{ onActivity?: Function, onChange?: Function, document?: any }} [opts]
 * @returns {{ reset: Function, dispose: Function }}
 */
export function handbrakeButtonBackend(state, buttonEl, target = globalThis, opts = {}) {
  let pointerId = null;

  const release = () => {
    pointerId = null;
    if (state.handbrake) {
      state.handbrake = false;
      opts.onChange?.(false);
    }
  };

  const down = (e) => {
    if (opts.acceptPointer && !opts.acceptPointer(e)) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') e.stopPropagation?.();
    if (pointerId !== null) return;
    pointerId = e.pointerId ?? 'down';
    if (e.pointerId != null && typeof buttonEl.setPointerCapture === 'function') {
      try { buttonEl.setPointerCapture(e.pointerId); } catch {}
    }
    state.handbrake = true;
    opts.onActivity?.();
    opts.onChange?.(true);
  };

  const up = (e) => {
    if (pointerId === null || (e.pointerId ?? pointerId) !== pointerId) return;
    release();
  };

  buttonEl.addEventListener('pointerdown', down);
  buttonEl.addEventListener('lostpointercapture', up);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  target.addEventListener('blur', release);
  const unbindVisibility = bindVisibilityHideReset(target, release, opts.document);
  return {
    reset: release,
    dispose() {
      buttonEl.removeEventListener('pointerdown', down);
      buttonEl.removeEventListener('lostpointercapture', up);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('blur', release);
      unbindVisibility();
      release();
    },
  };
}
