// Touch aim backend (ticket #33): a floating twin-stick on the right half of
// the screen. The stick appears wherever the thumb lands; while held it
// writes the analog aim vector into TouchInputState (screen space,
// x right+, y down+, length <= 1) and sets fireTouch once deflection passes
// the fire deadzone. A separate pointerId makes it multi-touch safe next to
// the movement stick. Visual placement is delegated via callbacks so the
// stick math stays headless-testable.

/** Deflection at or above which the aim stick fires. Below it: aim only. */
export const AIM_FIRE_DEADZONE = 0.25;

/**
 * @param {import('./touchControls.js').TouchInputState} state Touch backend state
 * @param {HTMLElement} zoneEl element covering the aim half of the screen
 * @param {{ addEventListener?: Function, removeEventListener?: Function }} target window for move/up
 * @param {{ radius?: number, onPlace?: Function, onMove?: Function, onEnd?: Function, onActivity?: Function }} opts
 *   radius: px of travel treated as full deflection (default 50).
 *   onPlace(x, y), onMove(dx, dy), onEnd(): stick visual hooks (screen px,
 *   dx/dy clamped knob offset in px).
 * @returns {{ dispose: Function }}
 */
export function aimStickBackend(state, zoneEl, target = globalThis, opts = {}) {
  const radius = opts.radius ?? 50;
  const doc = opts.document ?? target?.document ?? globalThis.document ?? null;
  let pointerId = null;

  const setFromPoint = (clientX, clientY) => {
    let dx = (clientX - originX) / radius;
    let dy = (clientY - originY) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    state.aimVecX = dx || 0;
    state.aimVecY = dy || 0;
    state.aimActive = true;
    state.aimYaw = Math.atan2(state.aimVecX, -state.aimVecY);
    state.aimSeen = true;
    state.fireTouch = Math.hypot(state.aimVecX, state.aimVecY) >= AIM_FIRE_DEADZONE;
    opts.onMove?.(state.aimVecX * radius, state.aimVecY * radius);
  };

  let originX = 0;
  let originY = 0;

  const reset = () => {
    const wasActive = pointerId !== null || state.aimActive || state.fireTouch;
    pointerId = null;
    state.aimVecX = 0;
    state.aimVecY = 0;
    state.aimActive = false;
    state.fireTouch = false;
    if (wasActive) opts.onEnd?.();
  };

  const down = (e) => {
    if (opts.acceptPointer && !opts.acceptPointer(e)) return;
    if (pointerId !== null) return; // one aim stick at a time
    e.preventDefault();
    if (e.pointerType === 'mouse') e.stopPropagation?.();
    pointerId = e.pointerId ?? 'down';
    if (e.pointerId != null && typeof zoneEl.setPointerCapture === 'function') {
      try { zoneEl.setPointerCapture(e.pointerId); } catch {}
    }
    originX = e.clientX;
    originY = e.clientY;
    opts.onPlace?.(originX, originY);
    setFromPoint(e.clientX, e.clientY);
    opts.onActivity?.();
  };
  const move = (e) => {
    if (pointerId !== null && (e.pointerId ?? pointerId) === pointerId) setFromPoint(e.clientX, e.clientY);
  };
  const up = (e) => {
    if (pointerId === null || (e.pointerId ?? pointerId) !== pointerId) return;
    reset();
  };
  const onVisibilityChange = () => {
    if (!doc || doc.hidden !== false || doc.visibilityState === 'hidden') {
      reset();
    }
  };

  zoneEl.addEventListener('pointerdown', down);
  zoneEl.addEventListener('lostpointercapture', up);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  target.addEventListener('blur', reset);
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (target !== doc && typeof target.addEventListener === 'function') {
    target.addEventListener('visibilitychange', onVisibilityChange);
  }
  return {
    reset,
    dispose() {
      zoneEl.removeEventListener('pointerdown', down);
      zoneEl.removeEventListener('lostpointercapture', up);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('blur', reset);
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (target !== doc && typeof target.removeEventListener === 'function') {
        target.removeEventListener('visibilitychange', onVisibilityChange);
      }
      reset();
    },
  };
}
