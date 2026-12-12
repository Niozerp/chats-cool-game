import { describe, it, expect } from 'vitest';
import {
  ARCHETYPE_ORDER,
  BASE_CAR_STATS,
  CAR_VARIANTS,
  carStatsForOwned,
  createCarState,
  stepCar,
  clampCarToBounds,
  nearCar,
  exitPosition,
  ENTER_RADIUS,
} from '../src/game/carModel.js';

const DT = 1 / 60;

function run(seconds, car, input) {
  const ticks = Math.round(seconds / DT);
  for (let i = 0; i < ticks; i++) stepCar(car, input, DT);
  return car;
}

describe('createCarState', () => {
  it('starts at rest with the given pose', () => {
    const car = createCarState(3, -4, Math.PI / 2);
    expect(car.x).toBe(3);
    expect(car.z).toBe(-4);
    expect(car.heading).toBe(Math.PI / 2);
    expect(car.vx).toBe(0);
    expect(car.vz).toBe(0);
    expect(car.drifting).toBe(false);
  });
});

describe('deterministic stepping', () => {
  it('same inputs produce identical poses', () => {
    const a = run(2, createCarState(0, 0, 0), { throttle: 1, steer: 0.4 });
    const b = run(2, createCarState(0, 0, 0), { throttle: 1, steer: 0.4 });
    expect(a.x).toBe(b.x);
    expect(a.z).toBe(b.z);
    expect(a.heading).toBe(b.heading);
    expect(a.vx).toBe(b.vx);
    expect(a.vz).toBe(b.vz);
  });

  it('varied input sequences also replay identically', () => {
    const inputs = [
      { throttle: 1, steer: 0 },
      { throttle: 1, steer: -0.8 },
      { throttle: 0.3, steer: 0.6 },
      { throttle: -1, steer: 0 },
    ];
    const drive = () => {
      const car = createCarState(1, 1, 0.5);
      for (const inp of inputs) run(1, car, inp);
      return car;
    };
    const a = drive();
    const b = drive();
    expect(a.x).toBe(b.x);
    expect(a.z).toBe(b.z);
    expect(a.heading).toBe(b.heading);
  });
});

describe('acceleration and coasting', () => {
  it('throttle moves the car along its heading', () => {
    const car = createCarState(0, 0, 0); // heading 0 faces +z
    run(1, car, { throttle: 1, steer: 0 });
    expect(car.z).toBeGreaterThan(1);
    expect(car.x).toBeCloseTo(0, 5);
  });

  it('reaches a top speed instead of accelerating forever', () => {
    const car = run(30, createCarState(0, 0, 0), { throttle: 1, steer: 0 });
    const speed = Math.hypot(car.vx, car.vz);
    expect(speed).toBeLessThanOrEqual(23);
    expect(speed).toBeGreaterThan(15);
  });

  it('coasts to a stop when input releases', () => {
    const car = run(2, createCarState(0, 0, 0), { throttle: 1, steer: 0 });
    const speedBefore = Math.hypot(car.vx, car.vz);
    run(10, car, { throttle: 0, steer: 0 });
    const speedAfter = Math.hypot(car.vx, car.vz);
    expect(speedBefore).toBeGreaterThan(1);
    expect(speedAfter).toBeLessThan(0.05);
  });

  it('reverses more slowly than it drives forward', () => {
    const fwd = run(1.5, createCarState(0, 0, 0), { throttle: 1, steer: 0 });
    const rev = run(1.5, createCarState(0, 0, 0), { throttle: -1, steer: 0 });
    const fwdDist = Math.abs(fwd.z);
    const revDist = Math.abs(rev.z);
    expect(revDist).toBeLessThan(fwdDist);
    expect(revDist).toBeGreaterThan(0.2);
  });
});

describe('steering', () => {
  it('turns when moving, steer +1 turns toward screen-right (heading decreases)', () => {
    const right = run(1, createCarState(0, 0, 0), { throttle: 1, steer: 1 });
    const left = run(1, createCarState(0, 0, 0), { throttle: 1, steer: -1 });
    expect(right.heading).toBeLessThan(-0.1);
    expect(left.heading).toBeGreaterThan(0.1);
  });

  it('barely turns when stationary', () => {
    const car = run(1, createCarState(0, 0, 0), { throttle: 0, steer: 1 });
    expect(Math.abs(car.heading)).toBeLessThan(0.01);
  });

  it('steering while reversing turns the nose the other way', () => {
    const car = createCarState(0, 0, 0);
    run(0.5, car, { throttle: -1, steer: 1 });
    expect(car.heading).toBeGreaterThan(0);
  });
});

describe('drift / slip', () => {
  it('hard steering at speed breaks grip into a drift', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 }); // build speed
    run(0.5, car, { throttle: 1, steer: 1 }); // yank the wheel
    expect(car.drifting).toBe(true);
  });

  it('a drifting car slides: velocity points away from the nose', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.3, car, { throttle: 1, steer: 1 });
    const speed = Math.hypot(car.vx, car.vz);
    const velocityDir = Math.atan2(car.vx, car.vz);
    const slip = Math.abs(velocityDir - car.heading);
    expect(speed).toBeGreaterThan(5);
    expect(slip).toBeGreaterThan(0.05); // nose rotated ahead of travel
  });

  it('gentle steering at the same speed stays gripped', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.5, car, { throttle: 1, steer: 0.15 });
    expect(car.drifting).toBe(false);
  });

  it('releases the drift and recovers grip when the wheel straightens', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.5, car, { throttle: 1, steer: 1 });
    expect(car.drifting).toBe(true);
    run(2, car, { throttle: 0.3, steer: 0 });
    expect(car.drifting).toBe(false);
    // velocity has realigned with the nose
    const slip = Math.abs(Math.atan2(car.vx, car.vz) - car.heading);
    expect(slip).toBeLessThan(0.1);
  });

  it('stopping the car clears the drift state', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.5, car, { throttle: 1, steer: 1 });
    run(4, car, { throttle: -1, steer: 0 });
    expect(car.drifting).toBe(false);
  });
});

describe('handbrake', () => {
  it('holding the handbrake at speed starts a drift even under gentle steering', () => {
    const gripped = createCarState(0, 0, 0);
    const braked = createCarState(0, 0, 0);
    run(1.2, gripped, { throttle: 1, steer: 0 });
    run(1.2, braked, { throttle: 1, steer: 0 });
    run(0.4, gripped, { throttle: 1, steer: 0.15, handbrake: false });
    run(0.4, braked, { throttle: 1, steer: 0.15, handbrake: true });
    expect(gripped.drifting).toBe(false);
    expect(braked.drifting).toBe(true);
  });

  it('holding the handbrake cuts grip so lateral slip is larger than without it', () => {
    const normal = createCarState(0, 0, 0);
    const hb = createCarState(0, 0, 0);
    run(1.2, normal, { throttle: 1, steer: 0 });
    run(1.2, hb, { throttle: 1, steer: 0 });
    run(0.4, normal, { throttle: 1, steer: 0.4, handbrake: false });
    run(0.4, hb, { throttle: 1, steer: 0.4, handbrake: true });
    const slipOf = (c) => Math.abs(c.vx * Math.cos(c.heading) - c.vz * Math.sin(c.heading));
    expect(slipOf(hb)).toBeGreaterThan(slipOf(normal));
  });

  it('releasing the handbrake restores grip and exits the drift', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.4, car, { throttle: 1, steer: 0.4, handbrake: true });
    expect(car.drifting).toBe(true);
    run(1.5, car, { throttle: 1, steer: 0, handbrake: false });
    expect(car.drifting).toBe(false);
    const lateral = Math.abs(car.vx * Math.cos(car.heading) - car.vz * Math.sin(car.heading));
    expect(lateral).toBeLessThan(0.2);
  });

  it('holding the handbrake while stationary does not start a drift', () => {
    const car = createCarState(0, 0, 0);
    run(0.5, car, { throttle: 0, steer: 1, handbrake: true });
    expect(car.drifting).toBe(false);
  });

  it('holding the handbrake while driving straight with no lateral slide does not drift', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.4, car, { throttle: 1, steer: 0, handbrake: true });
    expect(car.drifting).toBe(false);
  });

  it('coasting to a stop while still holding the handbrake clears the drift state', () => {
    const car = createCarState(0, 0, 0);
    run(1.2, car, { throttle: 1, steer: 0 });
    run(0.4, car, { throttle: 1, steer: 0.4, handbrake: true });
    expect(car.drifting).toBe(true);
    run(10, car, { throttle: 0, steer: 0, handbrake: true });
    expect(Math.hypot(car.vx, car.vz)).toBeLessThan(0.1);
    expect(car.drifting).toBe(false);
  });
});

describe('bounds', () => {
  it('clamps position and kills velocity into the wall', () => {
    const car = createCarState(0, 0, 0);
    run(3, car, { throttle: 1, steer: 0 });
    clampCarToBounds(car, { minX: -10, maxX: 10, minZ: -20, maxZ: 5 });
    expect(car.z).toBe(5);
    expect(car.vz).toBe(0);
  });
});

describe('enter / exit', () => {
  it('nearCar is true inside the enter radius', () => {
    const car = createCarState(4, 6, 0);
    expect(nearCar({ x: 4.5, z: 6 }, car)).toBe(true);
    expect(nearCar({ x: 4, z: 6 + ENTER_RADIUS + 0.5 }, car)).toBe(false);
  });

  it('exitPosition puts the player beside the car, outside the hull', () => {
    const car = createCarState(3, 4, Math.PI / 2); // facing +x, so left side is +z
    const p = exitPosition(car);
    const dist = Math.hypot(p.x - car.x, p.z - car.z);
    expect(dist).toBeGreaterThanOrEqual(1.5);
    expect(dist).toBeLessThanOrEqual(3);
  });

  it('exitPosition works for any heading', () => {
    for (const heading of [0, 1.2, 2.5, -1.7, Math.PI]) {
      const car = createCarState(0, 0, heading);
      const p = exitPosition(car);
      const dist = Math.hypot(p.x, p.z);
      expect(dist).toBeGreaterThanOrEqual(1.5);
    }
  });
});

describe('car stat variants', () => {
  it('variants exist only for the archetypes in ARCHETYPE_ORDER', () => {
    expect(Object.keys(CAR_VARIANTS).sort()).toEqual([...ARCHETYPE_ORDER].sort());
  });

  it('owning nothing drives the base stats', () => {
    expect(carStatsForOwned(0)).toBe(BASE_CAR_STATS);
  });

  it('carStatsForOwned maps counts to archetypes in order and clamps at the last', () => {
    expect(carStatsForOwned(1).archetype).toBe('fast');
    expect(carStatsForOwned(2).archetype).toBe('heavy');
    expect(carStatsForOwned(3).archetype).toBe('drifty');
    expect(carStatsForOwned(4).archetype).toBe('ram');
    expect(carStatsForOwned(5).archetype).toBe('turbo');
    expect(carStatsForOwned(6).archetype).toBe('turbo');
  });

  it('stepCar honors variant stats', () => {
    const base = createCarState(0, 0, 0);
    const fast = createCarState(0, 0, 0);
    const input = { throttle: 1, steer: 0 };
    for (let i = 0; i < 120; i++) {
      stepCar(base, input, DT);
      stepCar(fast, input, DT, carStatsForOwned(1));
    }
    expect(Math.hypot(fast.vx, fast.vz)).toBeGreaterThan(Math.hypot(base.vx, base.vz));
    expect(Math.hypot(fast.vx, fast.vz)).toBeGreaterThan(BASE_CAR_STATS.maxSpeed * 0.9);
  });
});
