import { describe, it, expect } from 'vitest';
import { createPlayerState, stepPlayer, clampToBounds, stepVertical, WALK_SPEED, HEALTH_MAX, GRAVITY, PLAYER_JUMP_SPEED } from '../src/player.js';
import { createInputState, keyboardBackend } from '../src/input.js';
import { createCarState, stepCar } from '../src/carModel.js';
import { fakeWindow } from './helpers.js';

describe('stepPlayer', () => {
  it('stays still with no input', () => {
    const p = createPlayerState();
    stepPlayer(p, createInputState(), 1 / 60);
    expect(p.x).toBe(0);
    expect(p.z).toBe(0);
  });

  it('moves forward at walk speed', () => {
    const p = createPlayerState();
    stepPlayer(p, { moveX: 0, moveZ: 1 }, 1, 0);
    expect(p.z).toBeCloseTo(WALK_SPEED);
    expect(p.x).toBeCloseTo(0);
  });

  it('moves backward', () => {
    const p = createPlayerState();
    stepPlayer(p, { moveX: 0, moveZ: -1 }, 1, 0);
    expect(p.z).toBeCloseTo(-WALK_SPEED);
  });

  it('strafes with cameraYaw 0 means screen-right, which is world -x', () => {
    const p = createPlayerState();
    stepPlayer(p, { moveX: 1, moveZ: 0 }, 1, 0);
    expect(p.x).toBeCloseTo(-WALK_SPEED);
    expect(p.z).toBeCloseTo(0);
  });

  it('rotates input by camera yaw (yaw 90deg: forward becomes +x)', () => {
    const p = createPlayerState();
    stepPlayer(p, { moveX: 0, moveZ: 1 }, 1, Math.PI / 2);
    expect(p.x).toBeCloseTo(WALK_SPEED);
    expect(p.z).toBeCloseTo(0, 5);
  });

  it('normalizes diagonal input so it is not faster', () => {
    const p1 = createPlayerState();
    stepPlayer(p1, { moveX: 1, moveZ: 1 }, 1, 0);
    const dist = Math.hypot(p1.x, p1.z);
    expect(dist).toBeCloseTo(WALK_SPEED);
  });

  it('turns heading toward movement direction over time, not instantly', () => {
    const p = createPlayerState(0, 0, Math.PI); // facing backwards
    stepPlayer(p, { moveX: 0, moveZ: 1 }, 0.01, 0);
    expect(Math.abs(p.heading - Math.PI)).toBeGreaterThan(0);
    expect(p.heading).toBeLessThan(Math.PI); // turned partway toward 0
  });

  it('settles on the exact target heading', () => {
    const p = createPlayerState(0, 0, Math.PI);
    for (let i = 0; i < 200; i++) stepPlayer(p, { moveX: 0, moveZ: 1 }, 1 / 60);
    expect(p.heading).toBeCloseTo(0, 5);
  });
});

describe('clampToBounds', () => {
  const bounds = { minX: -10, maxX: 10, minZ: -5, maxZ: 5 };

  it('clamps outside positions', () => {
    const p = createPlayerState(99, -99);
    clampToBounds(p, bounds);
    expect(p.x).toBe(10);
    expect(p.z).toBe(-5);
  });

  it('leaves inside positions alone', () => {
    const p = createPlayerState(3, -4);
    clampToBounds(p, bounds);
    expect(p.x).toBe(3);
    expect(p.z).toBe(-4);
  });
});

describe('keyboardBackend', () => {
  it('W drives forward through the shared state', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'KeyW' });
    expect(state.moveZ).toBe(1);
    win.fire('keyup', { code: 'KeyW' });
    expect(state.moveZ).toBe(0);
  });

  it('diagonal combines axes', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    expect(state.moveZ).toBe(1);
    expect(state.moveX).toBe(1);
  });

  it('arrow keys work too', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'ArrowLeft' });
    expect(state.moveX).toBe(-1);
  });

  it('blur clears held keys', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'KeyW' });
    win.fire('blur', {});
    expect(state.moveZ).toBe(0);
  });

  it('S reads as reverse through the shared state (ticket #13)', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'KeyS' });
    expect(state.moveZ).toBe(-1);
    win.fire('keyup', { code: 'KeyS' });
    expect(state.moveZ).toBe(0);
  });

  it('Up / Down arrows share the W / S mapping (ticket #13)', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'ArrowUp' });
    expect(state.moveZ).toBe(1);
    win.fire('keyup', { code: 'ArrowUp' });
    win.fire('keydown', { code: 'ArrowDown' });
    expect(state.moveZ).toBe(-1);
    win.fire('keyup', { code: 'ArrowDown' });
  });

  // Ticket #13: W must accelerate the car along its heading and S must
  // brake then reverse - the full keyboard -> moveZ -> throttle -> stepCar
  // sign convention in one test.
  it('W accelerates forward and S reverses through stepCar (ticket #13)', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    const dt = 1 / 60;
    const drive = (code, seconds) => {
      win.fire('keydown', { code });
      for (let i = 0; i < seconds / dt; i++) stepCar(car, { throttle: state.moveZ, steer: 0 }, dt);
      win.fire('keyup', { code });
    };
    const car = createCarState(0, 0, 0); // heading 0 faces +z
    drive('KeyW', 1);
    const forwardVz = car.vz;
    expect(forwardVz).toBeGreaterThan(1);
    drive('KeyS', 3); // brake through the forward speed, then reverse
    expect(car.vz).toBeLessThan(0);
    expect(Math.abs(car.vz)).toBeLessThan(forwardVz); // reverse cap is lower
  });
});

describe('health (ticket #6 HUD)', () => {
  it('spawns at full health', () => {
    const p = createPlayerState();
    expect(p.health).toBe(HEALTH_MAX);
    expect(HEALTH_MAX).toBe(3);
  });
  it('stepping preserves health', () => {
    const p = createPlayerState();
    stepPlayer(p, { moveX: 1, moveZ: 0 }, 0.1);
    expect(p.health).toBe(HEALTH_MAX);
  });
});

describe('stepVertical', () => {
  it('supports on-foot jumping and landing back at y=0', () => {
    const p = { x: 0, z: 0 };
    stepVertical(p, 1 / 60, { jumpPressed: true, isCar: false });
    expect(p.airborne).toBe(true);
    expect(p.justLaunched).toBe(true);
    expect(p.vy).toBeCloseTo(PLAYER_JUMP_SPEED - GRAVITY / 60, 1);
    for (let i = 0; i < 60; i++) stepVertical(p, 1 / 60, { isCar: false });
    expect(p.airborne).toBe(false);
    expect(p.y).toBe(0);
  });

  it('keeps a car grounded when jumpPressed is true', () => {
    const c = { x: 0, z: 0 };
    stepVertical(c, 1 / 60, { jumpPressed: true, isCar: true });
    expect(c.airborne).toBe(false);
    expect(c.y).toBe(0);
  });
});
