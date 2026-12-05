// Desktop pointer-lock input backend: writes aim deltas and mouse fire into
// the same shared InputState as the touch and keyboard backends. WASD lives
// in the keyboard backend; this one owns the pointer-lock lifecycle.
// The element and document-like target are injected so it is headless-testable.

/**
 * @param {import('./input.js').InputState} state shared input state
 * @param {{ requestPointerLock?: Function, addEventListener?: Function, removeEventListener?: Function }} lockEl the canvas (click engages the lock)
 * @param {{ pointerLockElement?: Element | null, addEventListener?: Function, removeEventListener?: Function }} target document-like, for mousemove/pointerlockchange/mouseup
 * @returns {{ locked: Function, dispose: Function }}
 */
export function desktopBackend(state, lockEl, target = globalThis.document) {
  let locked = false;

  const syncLock = () => {
    const now = target.pointerLockElement === lockEl;
    if (locked && !now) {
      // Esc or focus loss released the pointer: stop firing immediately.
      state.fire = false;
    }
    locked = now;
  };

  const lockChange = () => syncLock();

  const mouseMove = (e) => {
    if (!locked) return;
    state.aimDX += e.movementX;
    state.aimDY += e.movementY;
  };

  // Click on the canvas or focus it: engage the lock when unlocked, click
  // fires when locked (ticket #10 criterion covers canvas focus too).
  // Touch presses on the canvas are the touch backend's world taps, never lock.
  const requestLock = () => {
    lockEl.requestPointerLock?.();
  };
  const canvasDown = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (!locked) {
      requestLock();
      return;
    }
    state.fire = true;
  };
  const canvasFocus = () => {
    if (!locked) requestLock();
  };
  const mouseUp = () => {
    state.fire = false;
  };

  lockEl.addEventListener('pointerdown', canvasDown);
  lockEl.addEventListener('focus', canvasFocus);
  target.addEventListener('pointerlockchange', lockChange);
  target.addEventListener('mousemove', mouseMove);
  target.addEventListener('mouseup', mouseUp);
  return {
    /** whether the pointer is currently locked */
    locked() {
      return locked;
    },
    dispose() {
      lockEl.removeEventListener('pointerdown', canvasDown);
      lockEl.removeEventListener('focus', canvasFocus);
      target.removeEventListener('pointerlockchange', lockChange);
      target.removeEventListener('mousemove', mouseMove);
      target.removeEventListener('mouseup', mouseUp);
    },
  };
}
