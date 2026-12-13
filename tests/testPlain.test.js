import { describe, it, expect } from 'vitest';
import { createTestPlain, plainDebugLine } from '../src/game/testPlain.js';
import { createPlayerState, stepPlayer } from '../src/game/player.js';
import { createCarState, stepCar, clampCarToBounds, nearCar, ENTER_RADIUS } from '../src/game/carModel.js';

const inside = (bounds, p) =>
  p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ;

// Walk the player toward the Car for up to `seconds` with today's on-foot
// step, at camera yaw 0 (screen-forward is world +z, screen-right is world -x).
function walkToward(player, car, seconds) {
  const dt = 1 / 60;
  for (let t = 0; t < seconds && !nearCar(player, car); t += dt) {
    const dx = car.x - player.x;
    const dz = car.z - player.z;
    const len = Math.hypot(dx, dz);
    stepPlayer(player, { moveX: -dx / len, moveZ: dz / len }, dt, 0);
  }
}

describe('the test plain (ticket #38)', () => {
  it('spawns the player On foot inside the plain, with the Car parked a short walk away', () => {
    const plain = createTestPlain();
    expect(inside(plain.bounds, plain.playerSpawn)).toBe(true);
    expect(inside(plain.bounds, plain.carSpawn)).toBe(true);
    // Far enough that getting in takes a real walk, near enough to find at once.
    const walk = Math.hypot(plain.carSpawn.x - plain.playerSpawn.x, plain.carSpawn.z - plain.playerSpawn.z);
    expect(walk).toBeGreaterThan(ENTER_RADIUS);
    expect(walk).toBeLessThan(10);
  });

  it('lets the player walk to the Car: stepping toward it brings it into enter range', () => {
    const plain = createTestPlain();
    const player = createPlayerState(plain.playerSpawn.x, plain.playerSpawn.z, 0);
    const car = createCarState(plain.carSpawn.x, plain.carSpawn.z, 0);
    expect(nearCar(player, car)).toBe(false);
    walkToward(player, car, 5);
    expect(nearCar(player, car)).toBe(true);
  });

  it('holds the Car: full throttle toward any edge never takes it off the plain', () => {
    const plain = createTestPlain();
    for (const heading of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
      const car = createCarState(plain.carSpawn.x, plain.carSpawn.z, heading);
      for (let t = 0; t < 60; t += 1 / 60) {
        stepCar(car, { throttle: 1, steer: 0 }, 1 / 60);
        clampCarToBounds(car, plain.bounds);
      }
      expect(inside(plain.bounds, car)).toBe(true);
    }
  });

  it('places placeholder targets inside the plain and clear of the spawns (ticket #41)', () => {
    const plain = createTestPlain();
    expect(Array.isArray(plain.targets)).toBe(true);
    expect(plain.targets.length).toBeGreaterThanOrEqual(3);
    for (const t of plain.targets) {
      expect(inside(plain.bounds, t)).toBe(true);
      expect(Math.hypot(t.x - plain.playerSpawn.x, t.z - plain.playerSpawn.z)).toBeGreaterThan(5);
      expect(Math.hypot(t.x - plain.carSpawn.x, t.z - plain.carSpawn.z)).toBeGreaterThan(5);
    }
  });
});

describe("the plain's debug line (ticket #38: the only HUD)", () => {
  it('reads On foot with the position', () => {
    expect(plainDebugLine({ driving: false, x: 0, z: -12.34 })).toBe('On foot · x 0.0 · z -12.3');
  });

  it('reads Driving with the position and speed', () => {
    expect(plainDebugLine({ driving: true, x: 3.21, z: 40, speed: 12.96 })).toBe(
      'Driving · x 3.2 · z 40.0 · 13.0 m/s',
    );
  });

  it('never prints a negative zero', () => {
    expect(plainDebugLine({ driving: true, x: -1e-12, z: -0.04, speed: -0.001 })).toBe(
      'Driving · x 0.0 · z 0.0 · 0.0 m/s',
    );
  });
});
