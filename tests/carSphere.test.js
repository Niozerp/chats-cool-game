import { describe, it, expect } from 'vitest';
import {
  createCarOnSphere,
  createFoundCarOnSphere,
  stepCarOnSphere,
  nearCarOnSphere,
  findNearestEnterableCar,
  exitPositionOnSphere,
  exitCarOnSphere,
  tryEnterCarOnSphere,
  BASE_CAR_STATS,
  CAR_VARIANTS,
  MAX_REVERSE,
  ENTER_RADIUS,
  OFF_ROAD_SPEED_FACTOR,
} from '../src/game/carModel.js';
import { createPlayerOnSphere, stepPlayerOnSphere } from '../src/game/player.js';
import {
  PLANET_RADIUS,
  PLANET_CIRCUMFERENCE,
  surfacePoint,
  greatCircleDistance,
  rotateInTangentPlane,
  localFrame,
  normalize,
} from '../src/game/sphere.js';

const DT = 1 / 60;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.hypot(a.x, a.y, a.z);

function run(seconds, car, input, stats = BASE_CAR_STATS) {
  const ticks = Math.round(seconds / DT);
  for (let i = 0; i < ticks; i++) stepCarOnSphere(car, input, DT, stats);
  return car;
}

describe('Car physics on the sphere (ticket #42)', () => {
  it('stays on the sphere surface at every heading and speed', () => {
    const startPositions = [
      { x: 0, y: 1, z: 0 },
      { x: 1, y: 0, z: 0 },
      normalize({ x: 1, y: -2, z: 3 }),
    ];
    const headings = [0, Math.PI / 4, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
    const maneuvers = [
      { throttle: 0, steer: 0, handbrake: false },
      { throttle: 1, steer: 0, handbrake: false },
      { throttle: 1, steer: 1, handbrake: false },
      { throttle: 1, steer: -0.7, handbrake: true },
      { throttle: -1, steer: 0.5, handbrake: false },
    ];

    for (const startPos of startPositions) {
      const baseFrame = localFrame(startPos);
      for (const h of headings) {
        const fwd = rotateInTangentPlane(baseFrame.forward, baseFrame.up, h);
        for (const inp of maneuvers) {
          const car = createCarOnSphere(startPos, fwd);
          run(2, car, inp);
          expect(len(car.pos)).toBeCloseTo(1, 9);
          expect(len(car.forward)).toBeCloseTo(1, 9);
          expect(dot(car.pos, car.forward)).toBeCloseTo(0, 9);
          const pt = surfacePoint(car.pos, PLANET_RADIUS);
          expect(len(pt)).toBeCloseTo(PLANET_RADIUS, 6);
        }
      }
    }
  });

  it('accelerates, brakes, and reverses in the local ground frame', () => {
    const car = createCarOnSphere();
    run(3, car, { throttle: 1, steer: 0 });
    expect(car.vf).toBeGreaterThan(14);
    expect(greatCircleDistance({ x: 0, y: 1, z: 0 }, car.pos)).toBeGreaterThan(30);

    run(2, car, { throttle: -1, steer: 0 });
    expect(car.vf).toBeLessThan(0);
    expect(car.vf).toBeGreaterThanOrEqual(-MAX_REVERSE - 1e-6);
  });

  it('steers right for positive steer and enters Drift with Handbrake', () => {
    const start = { x: 0, y: 1, z: 0 };
    const car = createCarOnSphere(start, { x: 0, y: 0, z: 1 });
    run(1.5, car, { throttle: 1, steer: 0 });
    run(0.4, car, { throttle: 1, steer: 1, handbrake: true });
    expect(car.drifting).toBe(true);
    // Right turn from north pole facing +z moves toward -x (screen-right).
    expect(car.forward.x).toBeLessThan(-0.1);
  });

  it('driving straight for one full circumference returns to the starting point', () => {
    const startPos = { x: 0, y: 1, z: 0 };
    const startFwd = { x: 0, y: 0, z: 1 };
    const car = createCarOnSphere(startPos, startFwd);
    // Reach steady cruise speed first.
    run(10, car, { throttle: 1, steer: 0 });
    const lapStartPos = { ...car.pos };
    const lapStartFwd = { ...car.forward };
    let traveled = 0;
    let prev = { ...car.pos };
    while (traveled < PLANET_CIRCUMFERENCE) {
      const remaining = PLANET_CIRCUMFERENCE - traveled;
      const stepDist = car.vf * DT;
      if (stepDist >= remaining) {
        stepCarOnSphere(car, { throttle: 1, steer: 0 }, remaining / car.vf);
        traveled += greatCircleDistance(prev, car.pos);
        break;
      }
      stepCarOnSphere(car, { throttle: 1, steer: 0 }, DT);
      traveled += greatCircleDistance(prev, car.pos);
      prev = { ...car.pos };
    }
    expect(greatCircleDistance(lapStartPos, car.pos)).toBeLessThan(0.5);
    expect(dot(lapStartFwd, car.forward)).toBeCloseTo(1, 4);
    expect(len(car.pos)).toBeCloseTo(1, 9);
  });

  it('computes nearCarOnSphere and exitPositionOnSphere on the surface', () => {
    const car = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    const spot = exitPositionOnSphere(car);
    expect(len(spot)).toBeCloseTo(1, 9);
    const dist = greatCircleDistance(car.pos, spot);
    expect(dist).toBeCloseTo(2, 4);
    expect(nearCarOnSphere({ pos: spot }, car, ENTER_RADIUS)).toBe(true);
    expect(nearCarOnSphere({ pos: { x: 0, y: -1, z: 0 } }, car)).toBe(false);
  });

  it('exiting parks the Car in place, clears motion, and places the player grounded On foot (ticket #44)', () => {
    const car = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    run(1.5, car, { throttle: 1, steer: 0 });
    run(0.3, car, { throttle: 1, steer: 1, handbrake: true });
    expect(car.vf).toBeGreaterThan(5);
    expect(car.drifting).toBe(true);
    const parkedPos = { ...car.pos };
    const parkedFwd = { ...car.forward };

    const player = createPlayerOnSphere();
    player.y = 1.4;
    player.vy = 3.2;
    player.airborne = true;
    player.pitch = 0.2;

    exitCarOnSphere(player, car, PLANET_RADIUS);
    expect(car.pos).toEqual(parkedPos);
    expect(car.forward).toEqual(parkedFwd);
    expect(car.vf).toBe(0);
    expect(car.vl).toBe(0);
    expect(car.drifting).toBe(false);

    expect(len(player.pos)).toBeCloseTo(1, 9);
    expect(dot(player.pos, player.forward)).toBeCloseTo(0, 9);
    expect(greatCircleDistance(car.pos, player.pos)).toBeCloseTo(2, 4);
    expect(player.y).toBe(0);
    expect(player.vy).toBe(0);
    expect(player.airborne).toBe(false);
    expect(player.pitch).toBe(0);

    // Moving away On foot leaves the parked Car where it was left, and entering fails until back in reach.
    stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 2, player.forward, PLANET_RADIUS);
    expect(car.pos).toEqual(parkedPos);
    expect(tryEnterCarOnSphere(player, car, PLANET_RADIUS)).toBe(false);

    // Returning within reach lets the player get back in and grounds any jump state.
    player.pos = exitPositionOnSphere(car, PLANET_RADIUS);
    player.y = 0.8;
    player.vy = 2;
    player.airborne = true;
    expect(tryEnterCarOnSphere(player, car, PLANET_RADIUS)).toBe(true);
    expect(player.y).toBe(0);
    expect(player.vy).toBe(0);
    expect(player.airborne).toBe(false);
    expect(car.pos).toEqual(parkedPos);
  });

  it('caps Off-road top speed at ~70% of Road speed and slows down when leaving a Road (ticket #45)', () => {
    expect(OFF_ROAD_SPEED_FACTOR).toBeCloseTo(0.7, 2);
    for (const stats of [BASE_CAR_STATS, CAR_VARIANTS.fast, CAR_VARIANTS.heavy, CAR_VARIANTS.drifty]) {
      const roadCar = createCarOnSphere();
      const offRoadCar = createCarOnSphere();
      for (let i = 0; i < 600; i++) {
        stepCarOnSphere(roadCar, { throttle: 1, steer: 0 }, DT, stats, PLANET_RADIUS, null, { onRoad: true });
        stepCarOnSphere(offRoadCar, { throttle: 1, steer: 0 }, DT, stats, PLANET_RADIUS, null, { onRoad: false });
      }
      expect(roadCar.vf).toBeCloseTo(stats.maxSpeed, 2);
      expect(offRoadCar.vf).toBeCloseTo(stats.maxSpeed * OFF_ROAD_SPEED_FACTOR, 2);
      expect(offRoadCar.vf / roadCar.vf).toBeCloseTo(0.7, 2);
    }

    // Leaving a Road at full speed smoothly brings speed down to the Off-road cap.
    const car = createCarOnSphere();
    for (let i = 0; i < 400; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0 }, DT, BASE_CAR_STATS, PLANET_RADIUS, null, { onRoad: true });
    }
    expect(car.vf).toBeCloseTo(BASE_CAR_STATS.maxSpeed, 2);
    for (let i = 0; i < 60; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0 }, DT, BASE_CAR_STATS, PLANET_RADIUS, null, { onRoad: false });
    }
    expect(car.vf).toBeCloseTo(BASE_CAR_STATS.maxSpeed * OFF_ROAD_SPEED_FACTOR, 2);
  });

  it('lets the player exit one Car, enter a Found Car, and leaves the old Car parked in place (ticket #45)', () => {
    const starter = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    // Place the Found Car 6 m away so player must walk from Starter Car to Found Car.
    const frame = localFrame(starter.pos, starter.forward);
    const found = createFoundCarOnSphere({
      id: 'found-0',
      archetype: 'fast',
      pos: normalize({
        x: starter.pos.x + (frame.forward.x * 6) / PLANET_RADIUS,
        y: starter.pos.y + (frame.forward.y * 6) / PLANET_RADIUS,
        z: starter.pos.z + (frame.forward.z * 6) / PLANET_RADIUS,
      }),
      forward: frame.forward,
    });
    expect(found.archetype).toBe('fast');
    expect(found.stats).toBe(CAR_VARIANTS.fast);

    const cars = [starter, found];
    const player = createPlayerOnSphere(starter.pos, starter.forward);
    const starterParkedPos = { ...starter.pos };
    exitCarOnSphere(player, starter, PLANET_RADIUS);
    expect(findNearestEnterableCar(player, cars, ENTER_RADIUS, PLANET_RADIUS)).toBe(starter);

    // Move beside the Found Car: nearest enterable switches to the Found Car.
    player.pos = exitPositionOnSphere(found, PLANET_RADIUS);
    const nearest = findNearestEnterableCar(player, cars, ENTER_RADIUS, PLANET_RADIUS);
    expect(nearest).toBe(found);
    expect(tryEnterCarOnSphere(player, nearest, PLANET_RADIUS)).toBe(true);

    // Drive the Found Car away; the Starter Car stays parked where it was left.
    run(1, found, { throttle: 1, steer: 0 }, found.stats);
    expect(greatCircleDistance(starterParkedPos, found.pos)).toBeGreaterThan(5);
    expect(starter.pos).toEqual(starterParkedPos);
  });
});
