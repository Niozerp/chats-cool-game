// Logic layer: one shared input interface both backends write into.
// moveX: strafe (-1 left .. 1 right), moveZ: forward (-1 back .. 1 forward).
// Values are analog so the touch stick can feed partial deflection.
// action: one-shot edge flag (enter/exit car); consumers must reset it.
// Aim-stick fields (ticket #33): aimVecX/aimVecY are the analog aim vector
// in screen space (x right+, y down+), length <= 1; aimActive is true while
// the stick is held; fireTouch is true while deflection passes the fire
// deadzone. Consumers OR fireTouch with fire.

/**
 * @typedef {{
 *   moveX: number, moveZ: number, action: boolean, fire: boolean,
 *   jump: boolean, aimDX: number, aimDY: number,
 *   aimVecX: number, aimVecY: number, aimActive: boolean, fireTouch: boolean
 * }} InputState
 * @returns {InputState}
 */
export function createInputState() {
  return {
    moveX: 0, moveZ: 0, action: false, fire: false, jump: false,
    aimDX: 0, aimDY: 0, aimVecX: 0, aimVecY: 0, aimActive: false, fireTouch: false,
  };
}

/**
 * Desktop keyboard backend. Listens on window; writes into the shared state.
 * @param {InputState} state
 * @param {{ addEventListener?: Function, removeEventListener?: Function }} target window-like
 */
export function keyboardBackend(state, target = globalThis) {
  const held = new Set();
  const apply = () => {
    const left = held.has('KeyA') || held.has('ArrowLeft');
    const right = held.has('KeyD') || held.has('ArrowRight');
    const fwd = held.has('KeyW') || held.has('ArrowUp');
    const back = held.has('KeyS') || held.has('ArrowDown');
    state.moveX = (right ? 1 : 0) - (left ? 1 : 0);
    state.moveZ = (fwd ? 1 : 0) - (back ? 1 : 0);
    state.fire = held.has('Space') || held.has('KeyF');
  };
  const down = (e) => {
    held.add(e.code);
    if (e.code === 'KeyE') state.action = true;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyQ') state.jump = true;
    apply();
  };
  const up = (e) => {
    held.delete(e.code);
    apply();
  };
  const blur = () => {
    held.clear();
    apply();
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', blur);
  return {
    /** release listeners */
    dispose() {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', blur);
    },
  };
}