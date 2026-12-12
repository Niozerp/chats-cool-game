import { describe, it, expect } from 'vitest';
import {
  createTouchState,
  touchBackend,
  handbrakeButtonBackend,
  touchToCommands,
} from '../src/input/touchControls.js';
import { createCarState, stepCar } from '../src/game/carModel.js';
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
    state.handbrake = true;
    state.aimActive = true;
    state.aimSeen = true;
    state.aimYaw = 1.2;
    state.fireTouch = true;
    state.action = true;
    state.jump = true;

    const cmd = touchToCommands(state);
    expect(cmd.drive).toEqual({ throttle: 0.8, steer: 0.5, handbrake: true });
    expect(cmd.walk).toEqual({ moveX: 0.5, moveZ: 0.8 });
    expect(cmd.aimPoint).toBeNull();
    expect(cmd.aimYaw).toBe(1.2);
    expect(cmd.aimActive).toBe(true);
    expect(cmd.fire).toBe(true);
    expect(cmd.action).toBe(true);
    expect(cmd.jump).toBe(true);
  });

  it('leaves aimYaw null when the aim stick is not active so nearest-target can take over', () => {
    const state = createTouchState();
    expect(touchToCommands(state).aimYaw).toBeNull();
    // After aiming and releasing, aimActive is false and aimYaw returns to null.
    state.aimSeen = true;
    state.aimYaw = 2.4;
    state.aimActive = false;
    const cmd = touchToCommands(state);
    expect(cmd.aimYaw).toBeNull();
    expect(cmd.aimActive).toBe(false);
    expect(cmd.fire).toBe(false);
  });
});

describe('handbrakeButtonBackend (ticket #41)', () => {
  it('holds the Handbrake while pressed, stays multi-touch safe, and releases on pointerup or blur', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const btn = fakeStick();
    const changes = [];
    let activity = 0;
    const handle = handbrakeButtonBackend(state, btn, win, {
      onActivity: () => { activity++; },
      onChange: (active) => changes.push(active),
    });

    btn.fire('pointerdown', { pointerId: 4, preventDefault: () => {} });
    expect(state.handbrake).toBe(true);
    expect(activity).toBe(1);
    expect(changes).toEqual([true]);

    // Another finger releasing does not drop the Handbrake.
    win.fire('pointerup', { pointerId: 9 });
    expect(state.handbrake).toBe(true);

    // Same finger releasing clears the Handbrake.
    win.fire('pointerup', { pointerId: 4 });
    expect(state.handbrake).toBe(false);
    expect(changes).toEqual([true, false]);

    // Window blur clears a held Handbrake.
    btn.fire('pointerdown', { pointerId: 5, preventDefault: () => {} });
    expect(state.handbrake).toBe(true);
    win.fire('blur', {});
    expect(state.handbrake).toBe(false);
    handle.dispose();
  });

  it('holding DRIFT while steering at speed starts a Drift in stepCar', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    const driftBtn = fakeStick();
    touchBackend(state, stick, win);
    handbrakeButtonBackend(state, driftBtn, win);

    const car = createCarState(0, 0, 0);
    const dt = 1 / 60;
    // Accelerate forward with the left stick.
    stick.fire('pointerdown', { clientX: 60, clientY: 10, pointerId: 1, preventDefault: () => {} });
    for (let i = 0; i < 90; i++) stepCar(car, touchToCommands(state).drive, dt);
    expect(car.drifting).toBe(false);

    // Hold DRIFT with a second finger and steer right with the left stick.
    driftBtn.fire('pointerdown', { pointerId: 2, preventDefault: () => {} });
    win.fire('pointermove', { clientX: 110, clientY: 10, pointerId: 1 });
    let drifted = false;
    for (let i = 0; i < 60; i++) {
      stepCar(car, touchToCommands(state).drive, dt);
      if (car.drifting) drifted = true;
    }
    expect(drifted).toBe(true);
  });

  it('ignores rejected pointers via acceptPointer without mutating Touch state', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const stick = fakeStick();
    const driftBtn = fakeStick();
    let activity = 0;
    const touchOnly = (e) => e.pointerType === 'touch';
    touchBackend(state, stick, win, { acceptPointer: touchOnly, onActivity: () => { activity++; } });
    handbrakeButtonBackend(state, driftBtn, win, { acceptPointer: touchOnly, onActivity: () => { activity++; } });

    stick.fire('pointerdown', { clientX: 60, clientY: 10, pointerId: 1, pointerType: 'mouse', preventDefault: () => {} });
    driftBtn.fire('pointerdown', { pointerId: 2, pointerType: 'mouse', preventDefault: () => {} });
    expect(state.moveZ).toBe(0);
    expect(state.handbrake).toBe(false);
    expect(activity).toBe(0);
  });
});
