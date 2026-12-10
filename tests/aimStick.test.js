import { describe, it, expect } from 'vitest';
import { createInputState } from '../src/input.js';
import { aimStickBackend, AIM_FIRE_DEADZONE } from '../src/aimStick.js';
import { touchBackend } from '../src/touchControls.js';
import { fakeWindow } from './helpers.js';

function fakeZone(clientX, clientY) {
  const listeners = new Map();
  return {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 400 }),
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

describe('aimStickBackend', () => {
  function press(zone, win, clientX, clientY, pointerId = 1) {
    zone.fire('pointerdown', { clientX, clientY, pointerId, preventDefault: () => {} });
    win.fire('pointermove', { clientX, clientY, pointerId });
  }

  it('aim from the touch point: up aims forward', () => {
    const state = createInputState();
    const win = fakeWindow();
    const zone = fakeZone();
    aimStickBackend(state, zone, win);
    press(zone, win, 100, 200, 0); // place
    win.fire('pointermove', { clientX: 100, clientY: 150, pointerId: 0 });
    expect(state.aimActive).toBe(true);
    expect(state.aimVecX).toBeCloseTo(0);
    expect(state.aimVecY).toBeCloseTo(-1); // screen up
  });

  it('fires past the deadzone, aims only below it', () => {
    const state = createInputState();
    const win = fakeWindow();
    const zone = fakeZone();
    aimStickBackend(state, zone, win);
    press(zone, win, 100, 200, 0);
    win.fire('pointermove', { clientX: 110, clientY: 200, pointerId: 0 }); // 0.2 deflection
    expect(state.fireTouch).toBe(false);
    win.fire('pointermove', { clientX: 115, clientY: 200, pointerId: 0 }); // 0.3 deflection
    expect(state.fireTouch).toBe(true);
    expect(AIM_FIRE_DEADZONE).toBe(0.25);
  });

  it('release clears the vector and fire, aimActive goes false', () => {
    const state = createInputState();
    const win = fakeWindow();
    const zone = fakeZone();
    aimStickBackend(state, zone, win);
    press(zone, win, 100, 150, 0);
    win.fire('pointerup', { pointerId: 0 });
    expect(state.aimActive).toBe(false);
    expect(state.fireTouch).toBe(false);
    expect(state.aimVecX).toBe(0);
    expect(state.aimVecY).toBe(0);
  });

  it('ignores a second pointer so the move stick does not disturb aim', () => {
    const state = createInputState();
    const win = fakeWindow();
    const zone = fakeZone();
    aimStickBackend(state, zone, win);
    press(zone, win, 100, 200, 0);
    win.fire('pointermove', { clientX: 100, clientY: 150, pointerId: 0 }); // aim forward
    win.fire('pointermove', { clientX: 180, clientY: 320, pointerId: 7 }); // another finger
    expect(state.aimVecX).toBeCloseTo(0);
    expect(state.aimVecY).toBeCloseTo(-1);
  });

  it('visual hooks: place, move, end fire with px offsets', () => {
    const state = createInputState();
    const win = fakeWindow();
    const zone = fakeZone();
    const calls = [];
    aimStickBackend(state, zone, win, {
      onPlace: (x, y) => calls.push(['place', x, y]),
      onMove: (dx, dy) => calls.push(['move', dx, dy]),
      onEnd: () => calls.push(['end']),
    });
    press(zone, win, 100, 200, 0);
    win.fire('pointermove', { clientX: 110, clientY: 200, pointerId: 0 });
    win.fire('pointerup', { pointerId: 0 });
    expect(calls[0]).toEqual(['place', 100, 200]);
    expect(calls).toContainEqual(['move', 10, 0]);
    expect(calls[calls.length - 1]).toEqual(['end']);
  });
});

describe('multi-touch move + aim (ticket #33)', () => {
  it('the move stick ignores the aim pointer and vice versa', () => {
    const state = createInputState();
    const win = fakeWindow();
    const moveStick = fakeZone(); // reused shape: any element works
    const zone = fakeZone();
    touchBackend(state, moveStick, win);
    aimStickBackend(state, zone, win);
    // Move stick pressed with pointer 3 (its center), dragged up.
    moveStick.fire('pointerdown', { clientX: 100, clientY: 200, pointerId: 3, preventDefault: () => {} });
    win.fire('pointermove', { clientX: 100, clientY: 150, pointerId: 3 });
    // Aim stick pressed with pointer 0, dragged right past the deadzone.
    zone.fire('pointerdown', { clientX: 300, clientY: 200, pointerId: 0, preventDefault: () => {} });
    win.fire('pointermove', { clientX: 350, clientY: 200, pointerId: 0 });
    expect(state.moveZ).toBe(1);
    expect(state.fireTouch).toBe(true);
    // Releasing the aim pointer must not clear movement.
    win.fire('pointerup', { pointerId: 0 });
    expect(state.moveZ).toBe(1);
    // Releasing the move pointer clears movement.
    win.fire('pointerup', { pointerId: 3 });
    expect(state.moveZ).toBe(0);
  });
});
