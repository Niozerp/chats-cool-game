import { describe, it, expect } from 'vitest';
import { createTouchState, touchBackend, touchToCommands } from '../src/touchControls.js';
import { fakeWindow } from './helpers.js';

function fakeStick() {
  // 120x120 stick centered at (60,60) on a fake viewport at (0,0)
  const listeners = new Map();
  return {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

describe('touchBackend', () => {
  // stick center is at (60,60); radius 50 = full deflection
  function drag(stick, win, clientX, clientY) {
    stick.fire('pointerdown', { clientX, clientY, preventDefault: () => {} });
    win.fire('pointermove', { clientX, clientY });
  }

  it('center of stick is neutral', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    touchBackend(state, stick, win);
    drag(stick, win, 60, 60);
    expect(state.moveX).toBe(0);
    expect(state.moveZ).toBe(0);
  });

  it('drag up drives forward', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    touchBackend(state, stick, win);
    drag(stick, win, 60, 10);
    expect(state.moveZ).toBe(1);
    expect(state.moveX).toBe(0);
  });

  it('drag right drives right at analog magnitude', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    touchBackend(state, stick, win);
    drag(stick, win, 85, 60);
    expect(state.moveX).toBeCloseTo(0.5);
    expect(state.moveZ).toBe(0);
  });

  it('clamps overshoot to full deflection', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    touchBackend(state, stick, win);
    drag(stick, win, 60, 500);
    expect(state.moveZ).toBe(-1);
  });

  it('pointerup clears input', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    touchBackend(state, stick, win);
    drag(stick, win, 60, 10);
    expect(state.moveZ).toBe(1);
    win.fire('pointerup', {});
    expect(state.moveZ).toBe(0);
  });

  it('moves without a prior pointerdown do nothing', () => {
    const state = createTouchState();
    const win = fakeWindow();
    touchBackend(state, fakeStick(), win);
    win.fire('pointermove', { clientX: 60, clientY: 10 });
    expect(state.moveZ).toBe(0);
  });
});

describe('touchToCommands mapping', () => {
  it('maps TouchState into shared game commands', () => {
    const state = createTouchState();
    state.moveX = 0.5;
    state.moveZ = 0.8;
    state.aimActive = true;
    state.aimSeen = true;
    state.aimYaw = 1.2;
    state.fireTouch = true;
    state.action = true;
    state.jump = true;

    const cmd = touchToCommands(state);
    expect(cmd.drive).toEqual({ throttle: 0.8, steer: 0.5, handbrake: false });
    expect(cmd.walk).toEqual({ moveX: 0.5, moveZ: 0.8 });
    expect(cmd.aimPoint).toBeNull();
    expect(cmd.aimYaw).toBe(1.2);
    expect(cmd.aimActive).toBe(true);
    expect(cmd.fire).toBe(true);
    expect(cmd.action).toBe(true);
    expect(cmd.jump).toBe(true);
  });

  it('leaves aimYaw null before the aim stick has been touched', () => {
    const state = createTouchState();
    const cmd = touchToCommands(state);
    expect(cmd.aimYaw).toBeNull();
    expect(cmd.aimActive).toBe(false);
    expect(cmd.fire).toBe(false);
  });
});
