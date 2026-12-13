import { describe, it, expect } from 'vitest';
import {
  createDesktopState,
  desktopBackend,
  stepDesktopState,
  desktopToCommands,
  intersectGroundPlane,
} from '../src/input/desktopControls.js';
import { createCarState, stepCar } from '../src/game/carModel.js';
import { fakeWindow } from './helpers.js';

function fakeCanvas(rect = { left: 0, top: 0, width: 800, height: 600 }) {
  const listeners = new Map();
  return {
    listeners,
    getBoundingClientRect: () => rect,
    requestPointerLock() {},
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

const DT = 1 / 60;

describe('desktopBackend keys and state', () => {
  it('W and ArrowUp throttle forward; S and ArrowDown brake/reverse', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const canvas = fakeCanvas();
    const backend = desktopBackend(state, canvas, win);

    win.fire('keydown', { code: 'KeyW' });
    expect(state.throttle).toBe(1);
    win.fire('keyup', { code: 'KeyW' });
    expect(state.throttle).toBe(0);

    win.fire('keydown', { code: 'ArrowUp' });
    expect(state.throttle).toBe(1);
    win.fire('keyup', { code: 'ArrowUp' });

    win.fire('keydown', { code: 'KeyS' });
    expect(state.throttle).toBe(-1);
    win.fire('keyup', { code: 'KeyS' });

    win.fire('keydown', { code: 'ArrowDown' });
    expect(state.throttle).toBe(-1);
    win.fire('keyup', { code: 'ArrowDown' });
    expect(state.throttle).toBe(0);

    backend.dispose();
  });

  it('A, D and Left/Right arrows set steerTarget', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);

    win.fire('keydown', { code: 'KeyA' });
    expect(state.steerTarget).toBe(-1);
    win.fire('keyup', { code: 'KeyA' });

    win.fire('keydown', { code: 'KeyD' });
    expect(state.steerTarget).toBe(1);
    win.fire('keyup', { code: 'KeyD' });

    win.fire('keydown', { code: 'ArrowLeft' });
    expect(state.steerTarget).toBe(-1);
    win.fire('keyup', { code: 'ArrowLeft' });

    win.fire('keydown', { code: 'ArrowRight' });
    expect(state.steerTarget).toBe(1);
    win.fire('keyup', { code: 'ArrowRight' });
    expect(state.steerTarget).toBe(0);
  });

  it('Space holds the Handbrake and releases it', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);

    win.fire('keydown', { code: 'Space' });
    expect(state.handbrake).toBe(true);
    win.fire('keyup', { code: 'Space' });
    expect(state.handbrake).toBe(false);
  });

  it('E triggers one-shot enter/exit action and ignores key repeat', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);

    win.fire('keydown', { code: 'KeyE', repeat: false });
    expect(state.action).toBe(true);
    state.action = false;
    win.fire('keydown', { code: 'KeyE', repeat: true });
    expect(state.action).toBe(false);
  });

  it('blur clears held keys, steer ramp, and handbrake', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);

    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    win.fire('keydown', { code: 'Space' });
    for (let i = 0; i < 15; i++) stepDesktopState(state, DT);
    expect(state.steer).toBeGreaterThan(0.5);

    win.fire('blur', {});
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(state.steer).toBe(0);
    expect(state.handbrake).toBe(false);
  });

  it('never requests pointer lock on canvas click or focus', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const canvas = fakeCanvas();
    let lockCalls = 0;
    canvas.requestPointerLock = () => { lockCalls++; };
    desktopBackend(state, canvas, win);

    canvas.fire('pointerdown', { pointerType: 'mouse' });
    canvas.fire('focus', {});
    expect(lockCalls).toBe(0);
  });
});

describe('desktop steering ramp', () => {
  it('key taps steer smoothly through the ramp instead of snapping to full lock', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);

    win.fire('keydown', { code: 'KeyD' });
    stepDesktopState(state, DT);
    stepDesktopState(state, DT);
    expect(state.steer).toBeGreaterThan(0);
    expect(state.steer).toBeLessThan(0.5);

    // Holding reaches full lock quickly
    for (let i = 0; i < 30; i++) stepDesktopState(state, DT);
    expect(state.steer).toBe(1);

    // Releasing ramps smoothly back to zero
    win.fire('keyup', { code: 'KeyD' });
    stepDesktopState(state, DT);
    expect(state.steer).toBeGreaterThan(0);
    expect(state.steer).toBeLessThan(1);
    for (let i = 0; i < 30; i++) stepDesktopState(state, DT);
    expect(state.steer).toBe(0);
  });

  it('W accelerates forward, S brakes then reverses through stepCar', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    desktopBackend(state, fakeCanvas(), win);
    const car = createCarState(0, 0, 0);

    const drive = (code, seconds) => {
      win.fire('keydown', { code });
      for (let i = 0; i < seconds / DT; i++) {
        stepDesktopState(state, DT);
        stepCar(car, desktopToCommands(state).drive, DT);
      }
      win.fire('keyup', { code });
    };

    drive('KeyW', 1);
    const forwardVz = car.vz;
    expect(forwardVz).toBeGreaterThan(1);
    drive('KeyS', 3);
    expect(car.vz).toBeLessThan(0);
    expect(Math.abs(car.vz)).toBeLessThan(forwardVz);
  });
});

describe('desktop cursor tracking and ground raycast', () => {
  it('tracks mouse pointer NDC on the canvas and ignores touch pointers', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const canvas = fakeCanvas({ left: 0, top: 0, width: 800, height: 600 });
    desktopBackend(state, canvas, win);

    // Center of canvas -> NDC (0, 0)
    win.fire('pointermove', { clientX: 400, clientY: 300, pointerType: 'mouse' });
    expect(state.cursorNdcX).toBeCloseTo(0);
    expect(state.cursorNdcY).toBeCloseTo(0);
    expect(state.cursorMoved).toBe(true);

    // Touch move must not overwrite desktop cursor
    win.fire('pointermove', { clientX: 0, clientY: 0, pointerType: 'touch' });
    expect(state.cursorNdcX).toBeCloseTo(0);
    expect(state.cursorNdcY).toBeCloseTo(0);

    // Top-right corner -> NDC (1, 1)
    win.fire('pointermove', { clientX: 800, clientY: 0, pointerType: 'mouse' });
    expect(state.cursorNdcX).toBeCloseTo(1);
    expect(state.cursorNdcY).toBeCloseTo(1);
  });

  it('intersectGroundPlane projects a downward ray onto y = 0', () => {
    const hit = intersectGroundPlane({ x: 0, y: 10, z: -10 }, { x: 0, y: -1, z: 1 }, 0);
    expect(hit).toEqual({ x: 0, z: 0 });

    const angled = intersectGroundPlane({ x: 4, y: 8, z: -6 }, { x: 0.5, y: -2, z: 1 }, 0);
    expect(angled.x).toBeCloseTo(6);
    expect(angled.z).toBeCloseTo(-2);
  });

  it('intersectGroundPlane returns null for horizontal or upward rays', () => {
    expect(intersectGroundPlane({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 1 }, 0)).toBeNull();
    expect(intersectGroundPlane({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 1 }, 0)).toBeNull();
  });
});

describe('desktopToCommands mapping', () => {
  it('maps desktop state into shared commands with continuous fire and no fire button', () => {
    const state = createDesktopState();
    state.throttle = 1;
    state.steerTarget = 1;
    state.steer = 0.4;
    state.handbrake = true;
    state.action = true;
    state.aimPoint = { x: 5, z: 12 };

    const cmd = desktopToCommands(state);
    expect(cmd.drive).toEqual({ throttle: 1, steer: 0.4, handbrake: true });
    expect(cmd.walk).toEqual({ moveX: 1, moveZ: 1 });
    expect(cmd.aimPoint).toEqual({ x: 5, z: 12 });
    expect(cmd.aimActive).toBe(true);
    expect(cmd.fire).toBe(true);
    expect(cmd.action).toBe(true);
    expect(cmd.jump).toBe(false);
  });

  it('fires continuously even before the cursor has moved', () => {
    const state = createDesktopState();
    const cmd = desktopToCommands(state);
    expect(cmd.fire).toBe(true);
    expect(cmd.aimPoint).toBeNull();
    expect(cmd.aimActive).toBe(false);
  });
});

describe('desktopBackend activity signal (ticket #41)', () => {
  it('reports activity on keydown and mouse click, not on mouse move or touch pointer', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    let activity = 0;
    desktopBackend(state, fakeCanvas(), win, { onActivity: () => { activity++; } });

    win.fire('pointermove', { clientX: 200, clientY: 150, pointerType: 'mouse' });
    expect(activity).toBe(0);

    win.fire('pointerdown', { pointerType: 'touch' });
    expect(activity).toBe(0);

    win.fire('pointerdown', { pointerType: 'mouse' });
    expect(activity).toBe(1);

    win.fire('keydown', { code: 'KeyW' });
    expect(activity).toBe(2);
  });
});
