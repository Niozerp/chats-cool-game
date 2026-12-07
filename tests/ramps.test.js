import { describe, it, expect } from 'vitest';
import { rampElevationAt, stepVertical, PLAYER_JUMP_SPEED } from '../src/ramps.js';

describe('ramps and vertical physics', () => {
  const ramp = { x: 0, z: 20, width: 5, length: 8, height: 2.4, dirZ: 1 };

  it('computes smooth ramp elevation from bottom to lip', () => {
    expect(rampElevationAt(ramp, 0, 16).surfaceY).toBeCloseTo(0);
    expect(rampElevationAt(ramp, 0, 20).surfaceY).toBeCloseTo(1.2);
    expect(rampElevationAt(ramp, 0, 24).surfaceY).toBeCloseTo(2.4);
    expect(rampElevationAt(ramp, 5, 20).onRamp).toBe(false);
  });

  it('launches a car into the air when cresting a ramp at speed', () => {
    const car = { x: 0, z: 23.5, y: 2.25, vy: 0, airborne: false, wasOnRamp: true };
    car.z = 24.5; // just past lip
    stepVertical(car, [ramp], 1 / 60, { speed: 15, isCar: true });
    expect(car.airborne).toBe(true);
    expect(car.justLaunched).toBe(true);
    expect(car.vy).toBeGreaterThan(5);
  });

  it('supports on-foot jumping and landing back at y=0', () => {
    const p = { x: 0, z: 0 };
    stepVertical(p, [], 1 / 60, { jumpPressed: true, isCar: false });
    expect(p.airborne).toBe(true);
    expect(p.vy).toBeCloseTo(PLAYER_JUMP_SPEED - 22 / 60, 1);
    for (let i = 0; i < 60; i++) stepVertical(p, [], 1 / 60, { isCar: false });
    expect(p.airborne).toBe(false);
    expect(p.y).toBe(0);
  });
});
