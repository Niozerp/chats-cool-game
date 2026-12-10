// Touch Input backend (ADR-0005): owns its own state and maps it into shared
// game commands. The left stick drags for analog move/drive; aimStick.js writes
// into the same TouchInputState; action and jump buttons set one-shot flags.
// Pointer identity keeps multi-touch safe next to the aim stick.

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
 * Map TouchInputState into the shared GameCommands shape.
 * @param {TouchInputState} state
 * @returns {import('./input.js').GameCommands}
 */
export function touchToCommands(state) {
  return {
    drive: {
      throttle: state.moveZ,
      steer: state.moveX,
      handbrake: false,
    },
    walk: {
      moveX: state.moveX,
      moveZ: state.moveZ,
    },
    aimPoint: null,
    aimYaw: state.aimSeen ? state.aimYaw : null,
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

  const setFromPoint = (clientX, clientY) => {
    const rect = stickEl.getBoundingClientRect();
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

  const clear = () => {
    state.moveX = 0;
    state.moveZ = 0;
  };

  const down = (e) => {
    e.preventDefault();
    pointerId = e.pointerId ?? 'down';
    setFromPoint(e.clientX, e.clientY);
    opts.onActivity?.();
  };
  const move = (e) => {
    if (pointerId !== null && (e.pointerId ?? pointerId) === pointerId) setFromPoint(e.clientX, e.clientY);
  };
  const up = (e) => {
    if (pointerId === null || (e.pointerId ?? pointerId) === pointerId) {
      pointerId = null;
      clear();
    }
  };

  stickEl.addEventListener('pointerdown', down);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  return {
    dispose() {
      stickEl.removeEventListener('pointerdown', down);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    },
  };
}
