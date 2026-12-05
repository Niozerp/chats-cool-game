import { describe, it, expect } from 'vitest';
import { createInputState } from '../src/input.js';
import { touchBackend } from '../src/touchControls.js';

function fakeStick(clientX, clientY) {
  // 120x120 stick centered at (60,60) on a fake viewport at (0,0)
  return {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
    addEventListener: () => {},
    removeEventListener: () => {},
    _cx: clientX,
    _cy: clientY,
  };
}

function fakeWindow() {
  const listeners = new Map();
  return {
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

describe('touchBackend', () => {
  // stick center is at (60,60); radius 50 = full deflection
  it('center of stick is neutral', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 60, buttons: 1 });
    expect(state.moveX).toBe(0);
    expect(state.moveZ).toBe(0);
  });

  it('drag up drives forward', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 10, buttons: 1 });
    expect(state.moveZ).toBe(1);
    expect(state.moveX).toBe(0);
  });

  it('drag right drives right at analog magnitude', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 85, clientY: 60, buttons: 1 });
    expect(state.moveX).toBeCloseTo(0.5);
    expect(state.moveZ).toBe(0);
  });

  it('clamps overshoot to full deflection', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 500, buttons: 1 });
    expect(state.moveZ).toBe(-1);
  });

  it('pointerup clears input', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 10, buttons: 1 });
    expect(state.moveZ).toBe(1);
    win.fire('pointerup', {});
    expect(state.moveZ).toBe(0);
  });

  it('moves without buttons held do nothing', () => {
    const state = createInputState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 10, buttons: 0, pressure: 0 });
    expect(state.moveZ).toBe(0);
  });
});
