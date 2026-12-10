// Touch input backend: a virtual stick element the player drags; it writes
// analog values into the same shared InputState as the keyboard backend.
// The element is injected so the stick math is testable headlessly.
// Pointer identity (ticket #33): moves and releases only apply to the
// pointer that pressed the stick, so the aim stick on the other half of the
// screen can be used at the same time (multi-touch).

/**
 * @param {import('./input.js').InputState} state shared input state
 * @param {HTMLElement} stickEl the draggable knob area (position: relative)
 * @param {{ addEventListener?: Function, removeEventListener?: Function }} target window for pointerup
 * @returns {{ dispose: Function }}
 */
export function touchBackend(state, stickEl, target = globalThis) {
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
