import { describe, it, expect } from 'vitest';
import {
  PROJECTILE_SPEED,
  PROJECTILE_RANGE,
  carVelocityOnSphere,
  createGunState,
  tryFireOnSphere,
  tryFireVolleyOnSphere,
  stepProjectilesOnSphere,
  detectHitsOnSphere,
} from '../src/game/gun.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import { CAR_VARIANTS, createCarOnSphere } from '../src/game/carModel.js';
import { GUN_TIERS, applyCarGear, GEAR_MAX_TIER, getGearModifiers } from '../src/game/shop.js';
import { applyCarSpeedPerk, createProgressionState, PERK_MAX_LEVEL, getPerkModifiers } from '../src/game/progression.js';

const NORTH = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('Swept Gun projectiles — speed, inheritance, range, and hit detection (ticket #77)', () => {
  it('defaults to 70 m/s (faster than any maxed Car) and supports per-Gun speeds from 55 to 110 m/s', () => {
    expect(PROJECTILE_SPEED).toBe(70);

    // Compute the fastest possible upgraded Car speed (Fast Runner + max Engine Gear + max Car Speed Perk).
    const maxGear = getGearModifiers({ gear: { engine: GEAR_MAX_TIER, tires: 0, armor: 0, cateringBag: 0 } });
    const prog = createProgressionState(1);
    prog.perks.carSpeed = PERK_MAX_LEVEL;
    const maxCarStats = applyCarSpeedPerk(applyCarGear(CAR_VARIANTS.fast, maxGear), getPerkModifiers(prog));
    expect(PROJECTILE_SPEED).toBeGreaterThan(maxCarStats.maxSpeed);

    // Default shot travels 70 m/s.
    const gunDefault = createGunState();
    const defaultShots = tryFireVolleyOnSphere(gunDefault, NORTH, FORWARD);
    stepProjectilesOnSphere(defaultShots, 0.1, PLANET_RADIUS);
    expect(greatCircleDistance(NORTH, defaultShots[0].pos, PLANET_RADIUS)).toBeCloseTo(7.0, 3);

    // Slow per-Gun speed (55 m/s) and fast per-Gun speed (110 m/s).
    const gunSlow = createGunState();
    const slowShots = tryFireVolleyOnSphere(gunSlow, NORTH, FORWARD, { speed: 55 });
    stepProjectilesOnSphere(slowShots, 0.1, PLANET_RADIUS);
    expect(greatCircleDistance(NORTH, slowShots[0].pos, PLANET_RADIUS)).toBeCloseTo(5.5, 3);

    const gunFast = createGunState();
    const fastShots = tryFireVolleyOnSphere(gunFast, NORTH, FORWARD, { speed: 110 });
    stepProjectilesOnSphere(fastShots, 0.1, PLANET_RADIUS);
    expect(greatCircleDistance(NORTH, fastShots[0].pos, PLANET_RADIUS)).toBeCloseTo(11.0, 3);

    // Single-shot helper also uses 70 m/s default.
    const gunSingle = createGunState();
    const singleShot = tryFireOnSphere(gunSingle, NORTH, FORWARD);
    stepProjectilesOnSphere([singleShot], 0.1, PLANET_RADIUS);
    expect(greatCircleDistance(NORTH, singleShot.pos, PLANET_RADIUS)).toBeCloseTo(7.0, 3);
  });

  it('adds max(0, dot(carVelocity, shotDir)) when firing from a moving Car', () => {
    const car = createCarOnSphere(NORTH, FORWARD);
    car.vf = 40; // moving +z at 40 m/s
    car.vl = 0;
    const carVel = carVelocityOnSphere(car);
    expect(carVel.z).toBeCloseTo(40, 6);
    expect(carVel.x).toBeCloseTo(0, 6);

    // Shooting straight ahead: speed = 70 + 40 = 110 m/s -> 11 m in 0.1 s.
    const gFwd = createGunState();
    const fwdShots = tryFireVolleyOnSphere(gFwd, NORTH, FORWARD, { carVelocity: carVel });
    expect(fwdShots[0].speed).toBeCloseTo(110, 4);
    stepProjectilesOnSphere(fwdShots, 0.1, PLANET_RADIUS);
    expect(greatCircleDistance(NORTH, fwdShots[0].pos, PLANET_RADIUS)).toBeCloseTo(11.0, 3);

    // Shooting straight backward: dot = -40 -> clamped to 0, speed stays 70 m/s.
    const gBack = createGunState();
    const backShots = tryFireVolleyOnSphere(gBack, NORTH, { x: 0, y: 0, z: -1 }, { carVelocity: carVel });
    expect(backShots[0].speed).toBeCloseTo(70, 4);

    // Shooting perpendicular (+x): dot = 0, speed stays 70 m/s.
    const gSide = createGunState();
    const sideShots = tryFireVolleyOnSphere(gSide, NORTH, { x: 1, y: 0, z: 0 }, { carVelocity: carVel });
    expect(sideShots[0].speed).toBeCloseTo(70, 4);

    // Shooting at 60 degrees off forward: adds 40 * cos(60 deg) = 20 m/s -> 90 m/s.
    const gDiag = createGunState();
    const diagDir = { x: Math.sin(Math.PI / 3), y: 0, z: Math.cos(Math.PI / 3) };
    const diagShots = tryFireVolleyOnSphere(gDiag, NORTH, diagDir, { carVelocity: carVel });
    expect(diagShots[0].speed).toBeCloseTo(90, 4);

    // Drifting Car with lateral velocity (vl > 0 moves left, i.e. -right = +x at NORTH with FORWARD=+z).
    const driftCar = createCarOnSphere(NORTH, FORWARD);
    driftCar.vf = 0;
    driftCar.vl = 20;
    const driftVel = carVelocityOnSphere(driftCar);
    // At NORTH (0,1,0) with forward (0,0,1): right = forward x up = (-1,0,0), so -right = (+1,0,0).
    expect(driftVel.x).toBeCloseTo(20, 6);
    const gDrift = createGunState();
    const driftShots = tryFireVolleyOnSphere(gDrift, NORTH, { x: 1, y: 0, z: 0 }, { carVelocity: driftVel });
    expect(driftShots[0].speed).toBeCloseTo(90, 4);
  });

  it('expires projectiles by travel distance in meters (base 60 m, per-Gun range, and Perk multiplier)', () => {
    expect(PROJECTILE_RANGE).toBe(60);

    // Fast 110 m/s shot with 60 m range is still alive at 55 m (0.5 s) and expires past 60 m (0.6 s).
    const gFast = createGunState();
    const fastShots = tryFireVolleyOnSphere(gFast, NORTH, FORWARD, { speed: 110, range: 60 });
    expect(fastShots[0].remainingRange).toBeCloseTo(60, 4);
    stepProjectilesOnSphere(fastShots, 0.5, PLANET_RADIUS);
    expect(fastShots).toHaveLength(1);
    expect(greatCircleDistance(NORTH, fastShots[0].pos, PLANET_RADIUS)).toBeCloseTo(55, 2);
    stepProjectilesOnSphere(fastShots, 0.1, PLANET_RADIUS);
    expect(fastShots).toHaveLength(0);

    // Slow 55 m/s shot with 60 m range is still alive at 55 m (1.0 s) and expires past 60 m (1.2 s).
    const gSlow = createGunState();
    const slowShots = tryFireVolleyOnSphere(gSlow, NORTH, FORWARD, { speed: 55, range: 60 });
    stepProjectilesOnSphere(slowShots, 1.0, PLANET_RADIUS);
    expect(slowShots).toHaveLength(1);
    stepProjectilesOnSphere(slowShots, 0.2, PLANET_RADIUS);
    expect(slowShots).toHaveLength(0);

    // Gun catalog tiers define meter-based range and 55-110 m/s speed.
    const byId = Object.fromEntries(GUN_TIERS.map((g) => [g.id, g]));
    expect(byId.dart.range).toBe(60);
    expect(byId.scatter.range).toBeLessThan(byId.dart.range);
    expect(byId.heavy.range).toBeGreaterThan(byId.dart.range);
    for (const gunDef of GUN_TIERS) {
      expect(gunDef.speed).toBeGreaterThanOrEqual(55);
      expect(gunDef.speed).toBeLessThanOrEqual(110);
    }

    // Passing both Gun definition (with range + rangeMultiplier) and shotRangeMultiplier Perk
    // scales range once without double-applying rangeMultiplier.
    const gScatter = createGunState();
    const scatterShots = tryFireVolleyOnSphere(gScatter, NORTH, FORWARD, {
      ...byId.scatter,
      shotRangeMultiplier: 1.5,
    });
    expect(scatterShots[0].remainingRange).toBeCloseTo(byId.scatter.range * 1.5, 4);
  });

  it('catches point-blank Zombies between body origin and muzzle on the first tick', () => {
    const bodyPos = NORTH;
    const muzzlePos = moveOnSphere(NORTH, { x: 0, y: 0, z: 0.73 }, PLANET_RADIUS);
    const pointBlankZombie = { id: 1, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 0.3 }, PLANET_RADIUS) };

    const gun = createGunState();
    const shots = tryFireVolleyOnSphere(gun, muzzlePos, FORWARD, { originPos: bodyPos });
    // Even after stepping 1/10 s (7 m ahead of muzzle, ~7.4 m past the Zombie), swept hit catches it.
    stepProjectilesOnSphere(shots, 0.1, PLANET_RADIUS);
    const { hits, remaining } = detectHitsOnSphere(shots, [pointBlankZombie], 1.0, PLANET_RADIUS);
    expect(hits.map((h) => h.id)).toEqual([1]);
    expect(remaining).toHaveLength(0);
  });

  it('sweeps fast trajectories without tunneling, hits earliest target first, and ignores off-segment targets', () => {
    const gun = createGunState();
    const shots = tryFireVolleyOnSphere(gun, NORTH, FORWARD, { speed: 110, range: 60 });
    // Step 0.1 s -> shot sweeps from 0 m to 11 m in a single tick.
    stepProjectilesOnSphere(shots, 0.1, PLANET_RADIUS);

    const behind = { id: 10, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: -2.0 }, PLANET_RADIUS) };
    const offSide = { id: 11, pos: moveOnSphere(NORTH, { x: 2.0, y: 0, z: 5.0 }, PLANET_RADIUS) };
    const beyond = { id: 12, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 14.0 }, PLANET_RADIUS) };
    const early = { id: 1, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 3.0 }, PLANET_RADIUS) };
    const late = { id: 2, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 8.5 }, PLANET_RADIUS) };

    // Targets outside the swept segment are missed.
    const missRes = detectHitsOnSphere(shots, [behind, offSide, beyond], 1.0, PLANET_RADIUS);
    expect(missRes.hits).toHaveLength(0);
    expect(missRes.remaining).toHaveLength(1);

    // Put `late` before `early` in the array: swept detection still hits `early` (closer to segment start).
    const hitRes = detectHitsOnSphere(shots, [late, early], 1.0, PLANET_RADIUS);
    expect(hitRes.hits.map((h) => h.id)).toEqual([1]);
    expect(hitRes.remaining).toHaveLength(0);
  });

  it('advances prevPos each tick so tick 2 only sweeps [pos_1, pos_2]', () => {
    const gun = createGunState();
    const shots = tryFireVolleyOnSphere(gun, NORTH, FORWARD, { speed: 100, range: 60 });
    // Tick 1: 0 m -> 10 m
    stepProjectilesOnSphere(shots, 0.1, PLANET_RADIUS);
    // Tick 2: 10 m -> 20 m
    stepProjectilesOnSphere(shots, 0.1, PLANET_RADIUS);

    const zAtOrigin = { id: 1, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 2.0 }, PLANET_RADIUS) };
    const zOnTick2 = { id: 2, pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 15.0 }, PLANET_RADIUS) };

    const res = detectHitsOnSphere(shots, [zAtOrigin, zOnTick2], 1.0, PLANET_RADIUS);
    expect(res.hits.map((h) => h.id)).toEqual([2]);
    expect(res.remaining).toHaveLength(0);
  });
});
