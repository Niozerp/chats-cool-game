import { describe, it, expect } from 'vitest';
import {
  PLANET_RADIUS,
  dot,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
  tangentDirection,
} from '../src/game/sphere.js';
import {
  ZOMBIE_TYPES,
  ZOMBIE_CAP,
  GRACE_PERIOD_SECONDS,
  RAM_MIN_SPEED,
  RADAR_RANGE,
  createZombieSwarm,
  spawnZombie,
  spawnRateForTime,
  healthScaleForTime,
  seedCustomerCrowd,
  stepZombies,
  resolveZombieTarget,
  applyGunHitsToZombies,
  computeRadarBlips,
} from '../src/game/zombies.js';
import { resolveGunAimOnSphere } from '../src/input/aim.js';
import {
  createGunState,
  stepGun,
  tryFireOnSphere,
  stepProjectilesOnSphere,
  detectHitsOnSphere,
} from '../src/game/gun.js';

describe('Zombie types and stats', () => {
  it('defines Walker, Runner, and Brute with distinct speed, toughness, and rammability', () => {
    expect(ZOMBIE_TYPES.walker.speed).toBeCloseTo(2, 1);
    expect(ZOMBIE_TYPES.runner.speed).toBeCloseTo(7, 1);
    expect(ZOMBIE_TYPES.brute.speed).toBeCloseTo(1.5, 1);

    // Runner is fastest and fragile; Walker is slow and weak; Brute is slowest and tough.
    expect(ZOMBIE_TYPES.runner.speed).toBeGreaterThan(ZOMBIE_TYPES.walker.speed);
    expect(ZOMBIE_TYPES.walker.speed).toBeGreaterThan(ZOMBIE_TYPES.brute.speed);
    expect(ZOMBIE_TYPES.brute.baseHealth).toBeGreaterThan(ZOMBIE_TYPES.walker.baseHealth);
    expect(ZOMBIE_TYPES.walker.baseHealth).toBeGreaterThanOrEqual(ZOMBIE_TYPES.runner.baseHealth);

    // Walker and Runner can be rammed; Brute cannot.
    expect(ZOMBIE_TYPES.walker.rammable).toBe(true);
    expect(ZOMBIE_TYPES.runner.rammable).toBe(true);
    expect(ZOMBIE_TYPES.brute.rammable).toBe(false);

    // Distinct scale and tint so one model family reads as three types.
    expect(ZOMBIE_TYPES.brute.scale).toBeGreaterThan(ZOMBIE_TYPES.walker.scale);
    expect(new Set([
      ZOMBIE_TYPES.walker.tint,
      ZOMBIE_TYPES.runner.tint,
      ZOMBIE_TYPES.brute.tint,
    ]).size).toBe(3);
  });

  it('caps live Zombies at ZOMBIE_CAP (150)', () => {
    expect(ZOMBIE_CAP).toBe(150);
    expect(GRACE_PERIOD_SECONDS).toBe(15);
    const swarm = createZombieSwarm(42);
    for (let i = 0; i < ZOMBIE_CAP + 25; i++) {
      spawnZombie(swarm, 'walker', { x: 0, y: 1, z: 0 });
    }
    expect(swarm.zombies.length).toBe(ZOMBIE_CAP);
  });
});

describe('Spawning, grace period, horizon bias, and Run-time scaling', () => {
  const origin = { x: 0, y: 1, z: 0 };
  const forward = { x: 0, y: 0, z: 1 };

  it('spawns nothing during the 15 second grace period', () => {
    const swarm = createZombieSwarm(7);
    expect(spawnRateForTime(0)).toBe(0);
    expect(spawnRateForTime(14.9)).toBe(0);
    for (let i = 0; i < 14 * 60; i++) {
      stepZombies(swarm, 1 / 60, {
        driving: true,
        car: { pos: origin, forward, vf: 0, vl: 0 },
        playerPos: origin,
        travelForward: forward,
        horizonDist: 100,
      });
    }
    expect(swarm.zombies.length).toBe(0);
  });

  it('spawns past the horizon and biases spawns toward the direction of travel', () => {
    const swarm = createZombieSwarm(101);
    swarm.runTime = GRACE_PERIOD_SECONDS + 1;
    const horizonDist = 110;
    const spawned = [];
    for (let i = 0; i < 200; i++) {
      const res = stepZombies(swarm, 0.25, {
        driving: true,
        car: { pos: origin, forward, vf: 0, vl: 0 },
        playerPos: origin,
        travelForward: forward,
        horizonDist,
      });
      for (const z of res.spawned) spawned.push({ pos: { ...z.pos } });
      // Keep swarm below cap so we measure pure spawn placement.
      if (swarm.zombies.length > 60) swarm.zombies.length = 0;
    }
    expect(spawned.length).toBeGreaterThanOrEqual(40);

    const frame = localFrame(origin, forward);
    let aheadCount = 0;
    for (const z of spawned) {
      const dist = greatCircleDistance(origin, z.pos, PLANET_RADIUS);
      expect(dist).toBeGreaterThan(horizonDist);
      const dir = tangentDirection(origin, z.pos);
      if (dir && dot(dir, frame.forward) > 0) aheadCount++;
    }
    expect(aheadCount / spawned.length).toBeGreaterThan(0.6);
  });

  it('scales spawn rate and Zombie health up with Run time', () => {
    expect(spawnRateForTime(20)).toBeGreaterThan(0);
    expect(spawnRateForTime(180)).toBeGreaterThan(spawnRateForTime(20));
    expect(healthScaleForTime(0)).toBe(1);
    expect(healthScaleForTime(300)).toBeGreaterThan(healthScaleForTime(30));

    const early = createZombieSwarm(5);
    early.runTime = 20;
    const late = createZombieSwarm(5);
    late.runTime = 300;
    const zEarly = spawnZombie(early, 'walker', origin, { healthScale: healthScaleForTime(early.runTime) });
    const zLate = spawnZombie(late, 'walker', origin, { healthScale: healthScaleForTime(late.runTime) });
    expect(zLate.maxHealth).toBeGreaterThan(zEarly.maxHealth);
  });

  it('seeds a crowd around each Customer home once', () => {
    const swarm = createZombieSwarm(11);
    const customer = {
      id: 'cust-1',
      gatePos: moveOnSphere(origin, { x: 0, y: 0, z: 30 }, PLANET_RADIUS),
      doorPos: moveOnSphere(origin, { x: 0, y: 0, z: 45 }, PLANET_RADIUS),
    };
    const first = seedCustomerCrowd(swarm, customer);
    expect(first.length).toBeGreaterThanOrEqual(4);
    for (const z of first) {
      expect(greatCircleDistance(customer.gatePos, z.pos, PLANET_RADIUS)).toBeLessThan(30);
    }
    const second = seedCustomerCrowd(swarm, customer);
    expect(second.length).toBe(0);
  });

  it('still seeds a full Customer crowd when the swarm is already at ZOMBIE_CAP', () => {
    const swarm = createZombieSwarm(21);
    const farPos = moveOnSphere(origin, { x: 0, y: 0, z: -200 }, PLANET_RADIUS);
    for (let i = 0; i < ZOMBIE_CAP; i++) spawnZombie(swarm, 'walker', farPos);
    expect(swarm.zombies.length).toBe(ZOMBIE_CAP);
    const customer = {
      id: 'cust-cap',
      gatePos: moveOnSphere(origin, { x: 0, y: 0, z: 30 }, PLANET_RADIUS),
    };
    const seeded = seedCustomerCrowd(swarm, customer);
    expect(seeded.length).toBeGreaterThanOrEqual(6);
    expect(swarm.zombies.length).toBe(ZOMBIE_CAP);
  });
});

describe('Targeting rules and movement speed', () => {
  const origin = { x: 0, y: 1, z: 0 };
  const forward = { x: 0, y: 0, z: 1 };

  it('targets the player On foot and ignores an empty Car parked closer', () => {
    const playerPos = moveOnSphere(origin, { x: 0, y: 0, z: 40 }, PLANET_RADIUS);
    const emptyCarPos = moveOnSphere(origin, { x: 0, y: 0, z: -10 }, PLANET_RADIUS);
    expect(resolveZombieTarget({ driving: false, playerPos, carPos: emptyCarPos })).toEqual(playerPos);

    const swarm = createZombieSwarm(1);
    const z = spawnZombie(swarm, 'walker', origin);
    const distToPlayerBefore = greatCircleDistance(z.pos, playerPos, PLANET_RADIUS);
    const distToCarBefore = greatCircleDistance(z.pos, emptyCarPos, PLANET_RADIUS);
    stepZombies(swarm, 1.0, {
      driving: false,
      car: { pos: emptyCarPos, forward, vf: 0, vl: 0 },
      playerPos,
      travelForward: forward,
      horizonDist: 100,
    });
    const distToPlayerAfter = greatCircleDistance(z.pos, playerPos, PLANET_RADIUS);
    const distToCarAfter = greatCircleDistance(z.pos, emptyCarPos, PLANET_RADIUS);
    expect(distToPlayerAfter).toBeLessThan(distToPlayerBefore);
    expect(distToCarAfter).toBeGreaterThan(distToCarBefore);
  });

  it('targets the Car while the player is inside it', () => {
    const carPos = moveOnSphere(origin, { x: 0, y: 0, z: 30 }, PLANET_RADIUS);
    const stalePlayerPos = moveOnSphere(origin, { x: 0, y: 0, z: -30 }, PLANET_RADIUS);
    expect(resolveZombieTarget({ driving: true, playerPos: stalePlayerPos, carPos })).toEqual(carPos);

    const swarm = createZombieSwarm(2);
    const z = spawnZombie(swarm, 'walker', origin);
    const before = greatCircleDistance(z.pos, carPos, PLANET_RADIUS);
    stepZombies(swarm, 1.0, {
      driving: true,
      car: { pos: carPos, forward, vf: 0, vl: 0 },
      playerPos: stalePlayerPos,
      travelForward: forward,
      horizonDist: 100,
    });
    expect(greatCircleDistance(z.pos, carPos, PLANET_RADIUS)).toBeLessThan(before);
  });

  it('moves Walker, Runner, and Brute at their specified speeds', () => {
    const target = moveOnSphere(origin, { x: 0, y: 0, z: 50 }, PLANET_RADIUS);
    const farCarPos = moveOnSphere(origin, { x: 0, y: 0, z: -30 }, PLANET_RADIUS);
    const wStart = moveOnSphere(origin, { x: -10, y: 0, z: 0 }, PLANET_RADIUS);
    const rStart = origin;
    const bStart = moveOnSphere(origin, { x: 10, y: 0, z: 0 }, PLANET_RADIUS);
    const swarm = createZombieSwarm(3);
    const w = spawnZombie(swarm, 'walker', wStart);
    const r = spawnZombie(swarm, 'runner', rStart);
    const b = spawnZombie(swarm, 'brute', bStart);

    stepZombies(swarm, 1.0, {
      driving: false,
      car: { pos: farCarPos, forward, vf: 0, vl: 0 },
      playerPos: target,
      travelForward: forward,
      horizonDist: 100,
    });

    expect(greatCircleDistance(wStart, w.pos, PLANET_RADIUS)).toBeCloseTo(ZOMBIE_TYPES.walker.speed, 1);
    expect(greatCircleDistance(rStart, r.pos, PLANET_RADIUS)).toBeCloseTo(ZOMBIE_TYPES.runner.speed, 1);
    expect(greatCircleDistance(bStart, b.pos, PLANET_RADIUS)).toBeCloseTo(ZOMBIE_TYPES.brute.speed, 1);
  });
});

describe('Ramming, Gun kills, nearest-target rule, and Radar', () => {
  const origin = { x: 0, y: 1, z: 0 };
  const forward = { x: 0, y: 0, z: 1 };

  it('rams Walkers and Runners above RAM_MIN_SPEED with a small speed loss, and ignores below threshold', () => {
    expect(RAM_MIN_SPEED).toBe(8);

    // Below threshold: Walker survives.
    const slowSwarm = createZombieSwarm(10);
    spawnZombie(slowSwarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 1 }, PLANET_RADIUS));
    const slowCar = { pos: origin, forward, vf: 6.5, vl: 0 };
    const slowRes = stepZombies(slowSwarm, 1 / 60, {
      driving: true,
      car: slowCar,
      playerPos: origin,
      travelForward: forward,
    });
    expect(slowRes.rammed.length).toBe(0);
    expect(slowSwarm.zombies.length).toBe(1);
    expect(slowCar.vf).toBe(6.5);

    // Above threshold: Walker and Runner die and Car loses a small amount of speed.
    const fastSwarm = createZombieSwarm(11);
    spawnZombie(fastSwarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 1 }, PLANET_RADIUS));
    spawnZombie(fastSwarm, 'runner', moveOnSphere(origin, { x: 0.5, y: 0, z: 0.5 }, PLANET_RADIUS));
    const fastCar = { pos: origin, forward, vf: 14, vl: 0 };
    const fastRes = stepZombies(fastSwarm, 1 / 60, {
      driving: true,
      car: fastCar,
      playerPos: origin,
      travelForward: forward,
    });
    expect(fastRes.rammed.length).toBe(2);
    expect(fastSwarm.zombies.length).toBe(0);
    expect(fastCar.vf).toBeLessThan(14);
    expect(fastCar.vf).toBeGreaterThan(8);
  });

  it('stops ramming mid-tick once speed loss drops the Car below RAM_MIN_SPEED', () => {
    const swarm = createZombieSwarm(22);
    spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 0.5 }, PLANET_RADIUS));
    spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0.5, y: 0, z: 0.5 }, PLANET_RADIUS));
    spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: -0.5, y: 0, z: 0.5 }, PLANET_RADIUS));
    // Just above RAM_MIN_SPEED: first hit drops speed below 8 m/s.
    const car = { pos: origin, forward, vf: 8.2, vl: 0 };
    const res = stepZombies(swarm, 1 / 60, {
      driving: true,
      car,
      playerPos: origin,
      travelForward: forward,
    });
    expect(res.rammed.length).toBe(1);
    expect(swarm.zombies.length).toBe(2);
    expect(car.vf).toBeLessThan(RAM_MIN_SPEED);
  });

  it('does not ram-kill a Brute even at high speed', () => {
    const swarm = createZombieSwarm(12);
    const brute = spawnZombie(swarm, 'brute', moveOnSphere(origin, { x: 0, y: 0, z: 1 }, PLANET_RADIUS));
    const car = { pos: origin, forward, vf: 18, vl: 0 };
    const res = stepZombies(swarm, 1 / 60, {
      driving: true,
      car,
      playerPos: origin,
      travelForward: forward,
    });
    expect(res.rammed.length).toBe(0);
    expect(swarm.zombies).toContain(brute);
    expect(brute.health).toBe(brute.maxHealth);
  });

  it('kills Zombies with Gun shots and targets the nearest Zombie when nothing is aimed', () => {
    const swarm = createZombieSwarm(13);
    const near = spawnZombie(swarm, 'runner', moveOnSphere(origin, { x: 10, y: 0, z: 0 }, PLANET_RADIUS));
    const far = spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 35 }, PLANET_RADIUS));
    const gun = createGunState();
    const shots = [];
    const body = { pos: origin, forward };
    const idleCmd = { aimPoint: null, aimYaw: null, aimActive: false, fire: false };

    const aim = resolveGunAimOnSphere(idleCmd, body, origin, swarm.zombies, forward, PLANET_RADIUS);
    expect(aim.source).toBe('nearest');
    expect(aim.fire).toBe(true);
    expect(aim.targetPos).toEqual(near.pos);

    const shot = tryFireOnSphere(gun, origin, aim.dir);
    expect(shot).not.toBeNull();
    shots.push(shot);

    const killed = [];
    for (let i = 0; i < 60 && killed.length === 0; i++) {
      stepGun(gun, 1 / 60);
      stepProjectilesOnSphere(shots, 1 / 60, PLANET_RADIUS);
      const { hits, remaining } = detectHitsOnSphere(shots, swarm.zombies, 1.0, PLANET_RADIUS);
      shots.length = 0;
      shots.push(...remaining);
      if (hits.length > 0) {
        killed.push(...applyGunHitsToZombies(swarm, hits).killed);
      }
    }
    expect(killed.map((z) => z.id)).toContain(near.id);
    expect(swarm.zombies).not.toContain(near);
    expect(swarm.zombies).toContain(far);
    expect(swarm.killedCount).toBe(1);
  });

  it('projects nearby Zombies onto the Radar ring and omits Zombies past RADAR_RANGE', () => {
    const swarm = createZombieSwarm(14);
    const ahead = spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 45 }, PLANET_RADIUS));
    const frame = localFrame(origin, forward);
    const rightPos = moveOnSphere(
      origin,
      { x: frame.right.x * 30, y: frame.right.y * 30, z: frame.right.z * 30 },
      PLANET_RADIUS,
    );
    const rightZ = spawnZombie(swarm, 'runner', rightPos);
    const tooFar = spawnZombie(swarm, 'brute', moveOnSphere(origin, { x: 0, y: 0, z: RADAR_RANGE + 35 }, PLANET_RADIUS));

    const blips = computeRadarBlips(origin, forward, swarm.zombies, { range: RADAR_RANGE, radius: PLANET_RADIUS });
    expect(blips.length).toBe(2);
    const aheadBlip = blips.find((b) => b.id === ahead.id);
    const rightBlip = blips.find((b) => b.id === rightZ.id);
    expect(blips.find((b) => b.id === tooFar.id)).toBeUndefined();

    expect(aheadBlip.nx).toBeCloseTo(0, 1);
    expect(aheadBlip.ny).toBeLessThan(-0.4);
    expect(rightBlip.nx).toBeGreaterThan(0.25);
    expect(rightBlip.ny).toBeCloseTo(0, 1);
  });

  it('prevents double-killing a Zombie hit by both direct shot and splash blast in the same tick and respects per-shot damage', () => {
    const swarm = createZombieSwarm(99);
    const z1 = spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 10 }, PLANET_RADIUS));
    const z2 = spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 2, y: 0, z: 10 }, PLANET_RADIUS));
    const z3 = spawnZombie(swarm, 'brute', moveOnSphere(origin, { x: -2, y: 0, z: 10 }, PLANET_RADIUS));

    // Two Splash Launcher shots arriving in the same tick:
    // shot A hits z1 directly (and splashes z2); shot B hits z2 directly (and splashes z1).
    const shotA = {
      pos: z1.pos,
      prevPos: moveOnSphere(z1.pos, { x: 0, y: 0, z: -2 }, PLANET_RADIUS),
      damage: 2.5,
      splashRadius: 5.5,
      splashDamage: 2.0,
    };
    const shotB = {
      pos: z2.pos,
      prevPos: moveOnSphere(z2.pos, { x: 0, y: 0, z: -2 }, PLANET_RADIUS),
      damage: 2.5,
      splashRadius: 5.5,
      splashDamage: 2.0,
    };
    // A weak Dart shot in flight (damage 1) hitting the Brute in the same tick
    const dartShot = {
      pos: z3.pos,
      prevPos: moveOnSphere(z3.pos, { x: 0, y: 0, z: -2 }, PLANET_RADIUS),
      damage: 1,
      splashRadius: 0,
    };

    const { hits, hitDetails, splashHits } = detectHitsOnSphere(
      [shotA, shotB, dartShot],
      swarm.zombies,
      1.0,
      PLANET_RADIUS,
    );
    expect(hits.length).toBe(3);
    expect(hitDetails.length).toBe(3);
    expect(splashHits.some((sh) => sh.target.id === z1.id)).toBe(true);
    expect(splashHits.some((sh) => sh.target.id === z2.id)).toBe(true);

    // Apply direct hits with per-shot damage, then splash hits in the same tick.
    const directRes = applyGunHitsToZombies(swarm, hitDetails);
    const splashRes = applyGunHitsToZombies(swarm, splashHits);
    const totalKilled = [...directRes.killed, ...splashRes.killed];

    // z1 and z2 each die at most once (never double-killed by splash after direct kill).
    expect(totalKilled.filter((z) => z.id === z1.id).length).toBe(1);
    expect(totalKilled.filter((z) => z.id === z2.id).length).toBe(1);
    expect(swarm.killedCount).toBe(2);

    // Brute took dartShot's 1 damage (not Splash Launcher's 2.5) + splash damage from z1/z2.
    // Brute started at 12 HP: 12 - 1 (dart) - 2 (z1 splash) - 2 (z2 splash) = 7 HP.
    expect(z3.health).toBe(7);
  });
});
