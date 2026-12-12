// Regression tests for the reversed left/right controls bug.
// Camera convention (main.js follow camera): at yaw 0 the camera sits at
// -z looking toward +z, so SCREEN-RIGHT is world -x. A positive moveX/steer
// (player pressed right) must therefore turn the body toward world -x.
import { describe, it, expect } from 'vitest';
import { createPlayerState, stepPlayer } from '../src/game/player.js';
import { createCarState, stepCar } from '../src/game/carModel.js';

const DT = 1 / 60;

describe('screen-relative left/right (bug: controls reversed)', () => {
  it('on foot: moveX +1 (right) moves the player toward screen-right (-x)', () => {
    const p = createPlayerState(0, 0, 0);
    for (let i = 0; i < 120; i++) stepPlayer(p, { moveX: 1, moveZ: 0 }, DT, 0);
    expect(p.x).toBeLessThan(-1); // screen-right = -x
  });

  it('on foot: moveX -1 (left) moves the player toward screen-left (+x)', () => {
    const p = createPlayerState(0, 0, 0);
    for (let i = 0; i < 120; i++) stepPlayer(p, { moveX: -1, moveZ: 0 }, DT, 0);
    expect(p.x).toBeGreaterThan(1);
  });

  it('in car: steer +1 (right) turns the car toward screen-right (-x)', () => {
    const car = createCarState(0, 0, 0);
    for (let i = 0; i < 120; i++) stepCar(car, { throttle: 1, steer: 1 }, DT);
    // after turning, the car travels toward screen-right (-x)
    expect(car.x).toBeLessThan(-0.5);
  });

  it('in car: steer -1 (left) turns the car toward screen-left (+x)', () => {
    const car = createCarState(0, 0, 0);
    for (let i = 0; i < 120; i++) stepCar(car, { throttle: 1, steer: -1 }, DT);
    expect(car.x).toBeGreaterThan(0.5);
  });

  it('on foot: camera yaw rotates the whole input vector (forward stays forward at yaw 90)', () => {
    // At viewYaw=pi/2 the camera is at -x looking toward +x; forward (+z input)
    // must move the player toward +x (screen forward).
    const p = createPlayerState(0, 0, 0);
    for (let i = 0; i < 120; i++) stepPlayer(p, { moveX: 0, moveZ: 1 }, DT, Math.PI / 2);
    expect(p.x).toBeGreaterThan(1);
    // heading turns gradually (car-like movement), so a small +z drift
    // during the turn-in is expected; direction must still be dominated by +x
    expect(p.z).toBeLessThan(p.x);
  });
});
