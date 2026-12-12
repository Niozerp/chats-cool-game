import { describe, it, expect } from 'vitest';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
} from '../src/game/sphere.js';
import {
  ZOMBIE_BODY_RADIUS,
  ZOMBIE_PLAYER_MIN_DIST,
  ZOMBIE_CAR_MIN_DIST,
  ZOMBIE_CAP,
  RAM_MIN_SPEED,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import { createPlayerOnSphere } from '../src/game/player.js';
import { createCarOnSphere } from '../src/game/carModel.js';
import { createPlanet } from '../src/game/planet.js';
import { toYardLocal, isInsideYard } from '../src/game/yard.js';
import {
  PLAYER_HIT_RADIUS,
  CAR_CONTACT_RADIUS,
  BUILDING_RADIUS,
  TREE_RADIUS,
  querySolidObstacles,
  resolveCarObstacleCollision,
  stepPlayerHearts,
  stepCarDamage,
} from '../src/game/survival.js';

const DT = 1 / 60;
const ORIGIN = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('Zombie solid collision boundaries and Heart-hit pushback (ticket #78)', () => {
  it('stops Zombies at ~0.95 m from the player On foot while still triggering Heart hits within 1.1 m', () => {
    expect(ZOMBIE_PLAYER_MIN_DIST).toBeCloseTo(0.95, 2);
    expect(ZOMBIE_PLAYER_MIN_DIST).toBeLessThan(PLAYER_HIT_RADIUS);

    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const swarm = createZombieSwarm(101);
    const z = spawnZombie(swarm, 'runner', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 2.0 }, PLANET_RADIUS));
    const farCarPos = moveOnSphere(ORIGIN, { x: 40, y: 0, z: 0 }, PLANET_RADIUS);

    // Step long enough that without separation the Runner (7 m/s) would clip into player center.
    for (let i = 0; i < 60; i++) {
      stepZombies(swarm, DT, {
        driving: false,
        car: { pos: farCarPos, forward: FORWARD, vf: 0, vl: 0 },
        playerPos: player.pos,
        travelForward: FORWARD,
      });
    }

    const dist = greatCircleDistance(player.pos, z.pos, PLANET_RADIUS);
    expect(dist).toBeGreaterThanOrEqual(ZOMBIE_PLAYER_MIN_DIST - 1e-3);
    expect(dist).toBeLessThanOrEqual(PLAYER_HIT_RADIUS);

    // Heart hit still triggers cleanly at the contact ring.
    const heartRes = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
    expect(heartRes.hit).toBe(true);
    expect(player.hearts).toBe(4);
  });

  it('applies a short outward pushback impulse to attacking Zombies when dealing a Heart hit On foot', () => {
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const swarm = createZombieSwarm(102);
    const attacker = spawnZombie(swarm, 'runner', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 0.96 }, PLANET_RADIUS));
    const bystander = spawnZombie(swarm, 'walker', moveOnSphere(ORIGIN, { x: 8, y: 0, z: 0 }, PLANET_RADIUS));
    const farCarPos = moveOnSphere(ORIGIN, { x: 40, y: 0, z: 0 }, PLANET_RADIUS);

    const distBefore = greatCircleDistance(player.pos, attacker.pos, PLANET_RADIUS);
    const bystanderBefore = greatCircleDistance(player.pos, bystander.pos, PLANET_RADIUS);

    const heartRes = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
    expect(heartRes.hit).toBe(true);
    expect(player.hearts).toBe(4);

    // Step 0.25 s so the pushback impulse moves the attacker outward away from the player.
    for (let i = 0; i < 15; i++) {
      stepZombies(swarm, DT, {
        driving: false,
        car: { pos: farCarPos, forward: FORWARD, vf: 0, vl: 0 },
        playerPos: player.pos,
        travelForward: FORWARD,
      });
    }

    const distAfterPush = greatCircleDistance(player.pos, attacker.pos, PLANET_RADIUS);
    expect(distAfterPush).toBeGreaterThan(distBefore + 0.8);
    expect(distAfterPush).toBeGreaterThan(PLAYER_HIT_RADIUS);

    // Bystander outside hit radius was not pushed back; it kept approaching.
    expect(greatCircleDistance(player.pos, bystander.pos, PLANET_RADIUS)).toBeLessThan(bystanderBefore);

    // Once pushback expires, the attacker resumes chasing back to the contact ring.
    for (let i = 0; i < 60; i++) {
      stepZombies(swarm, DT, {
        driving: false,
        car: { pos: farCarPos, forward: FORWARD, vf: 0, vl: 0 },
        playerPos: player.pos,
        travelForward: FORWARD,
      });
    }
    const distAfterRecovery = greatCircleDistance(player.pos, attacker.pos, PLANET_RADIUS);
    expect(distAfterRecovery).toBeLessThan(distAfterPush);
    expect(distAfterRecovery).toBeGreaterThanOrEqual(ZOMBIE_PLAYER_MIN_DIST - 1e-3);
  });

  it('keeps Zombies outside the ~2.0 m Car hull when below ram speed or Brute, while preserving ram-kills and Car damage', () => {
    expect(ZOMBIE_CAR_MIN_DIST).toBeCloseTo(2.0, 2);
    expect(ZOMBIE_CAR_MIN_DIST).toBeLessThanOrEqual(CAR_CONTACT_RADIUS);

    // 1) Slow Car (< RAM_MIN_SPEED): Walker and Runner stop at >= 2.0 m and still damage the Car.
    const slowCar = createCarOnSphere(ORIGIN, FORWARD);
    slowCar.vf = 2.0;
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const slowSwarm = createZombieSwarm(201);
    const w = spawnZombie(slowSwarm, 'walker', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 2.5 }, PLANET_RADIUS));
    const r = spawnZombie(slowSwarm, 'runner', moveOnSphere(ORIGIN, { x: 2.5, y: 0, z: 0 }, PLANET_RADIUS));

    for (let i = 0; i < 60; i++) {
      stepZombies(slowSwarm, DT, {
        driving: true,
        car: slowCar,
        playerPos: ORIGIN,
        travelForward: FORWARD,
      });
    }
    expect(slowSwarm.zombies.length).toBe(2);
    expect(greatCircleDistance(slowCar.pos, w.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(ZOMBIE_CAR_MIN_DIST - 1e-3);
    expect(greatCircleDistance(slowCar.pos, r.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(ZOMBIE_CAR_MIN_DIST - 1e-3);
    const dmgRes = stepCarDamage(slowCar, player, slowSwarm.zombies, 0.5, { driving: true });
    expect(dmgRes.damage).toBeGreaterThan(0);

    // 2) Fast Car (>= RAM_MIN_SPEED): Walker and Runner are ram-killed cleanly, Brute survives outside 2.0 m.
    const fastCar = createCarOnSphere(ORIGIN, FORWARD);
    fastCar.vf = RAM_MIN_SPEED + 6;
    const fastSwarm = createZombieSwarm(202);
    spawnZombie(fastSwarm, 'walker', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 1.5 }, PLANET_RADIUS));
    spawnZombie(fastSwarm, 'runner', moveOnSphere(ORIGIN, { x: 1.2, y: 0, z: 0.6 }, PLANET_RADIUS));
    const brute = spawnZombie(fastSwarm, 'brute', moveOnSphere(ORIGIN, { x: -1.0, y: 0, z: 0.5 }, PLANET_RADIUS));

    const fastRes = stepZombies(fastSwarm, DT, {
      driving: true,
      car: fastCar,
      playerPos: ORIGIN,
      travelForward: FORWARD,
    });
    expect(fastRes.rammed.length).toBe(2);
    expect(fastSwarm.zombies).toEqual([brute]);
    expect(greatCircleDistance(fastCar.pos, brute.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(ZOMBIE_CAR_MIN_DIST - 1e-3);
    const bruteDmg = stepCarDamage(fastCar, player, fastSwarm.zombies, 0.5, { driving: true });
    expect(bruteDmg.damage).toBeGreaterThan(0);
  });

  it('collides Zombies with buildings, trees, Yard fences, and extra countryside solid props via the shared obstacle query', () => {
    const planet = createPlanet({ seed: 42 });
    const town = planet.layout.towns[0];
    const building = town.shops[0];
    const tree = town.trees[0];
    const yard = town.customers[0];

    // Shared solid-obstacle query returns buildings, trees, and extra countryside props.
    const rockPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 5 }, PLANET_RADIUS);
    const rock = { pos: rockPos, radius: 1.5, kind: 'rock' };
    const nearbyTownObs = querySolidObstacles(building.pos, 25, planet.layout, null, planet.radius);
    expect(nearbyTownObs.some((o) => o.kind === 'building')).toBe(true);
    const withRock = querySolidObstacles(ORIGIN, 20, null, [rock], PLANET_RADIUS);
    expect(withRock).toEqual([rock]);

    // 1) Building collision: Zombie chasing player on far side of building stays outside building radius.
    const bFrame = localFrame(building.pos, building.forward);
    const bZombieStart = moveOnSphere(
      building.pos,
      { x: bFrame.forward.x * (BUILDING_RADIUS + 2.5), y: bFrame.forward.y * (BUILDING_RADIUS + 2.5), z: bFrame.forward.z * (BUILDING_RADIUS + 2.5) },
      planet.radius,
    );
    const bPlayerPos = moveOnSphere(
      building.pos,
      { x: -bFrame.forward.x * (BUILDING_RADIUS + 4), y: -bFrame.forward.y * (BUILDING_RADIUS + 4), z: -bFrame.forward.z * (BUILDING_RADIUS + 4) },
      planet.radius,
    );
    const bSwarm = createZombieSwarm(301);
    const bZombie = spawnZombie(bSwarm, 'runner', bZombieStart);
    for (let i = 0; i < 60; i++) {
      stepZombies(bSwarm, DT, {
        driving: false,
        car: null,
        playerPos: bPlayerPos,
        layout: planet.layout,
        radius: planet.radius,
      });
    }
    expect(greatCircleDistance(building.pos, bZombie.pos, planet.radius))
      .toBeGreaterThanOrEqual(BUILDING_RADIUS + ZOMBIE_BODY_RADIUS - 1e-2);

    // 2) Tree collision: Zombie chasing player behind a tree cannot clip through the trunk.
    const tFrame = localFrame(tree.pos, tree.forward);
    const tZombieStart = moveOnSphere(
      tree.pos,
      { x: tFrame.forward.x * 2.5, y: tFrame.forward.y * 2.5, z: tFrame.forward.z * 2.5 },
      planet.radius,
    );
    const tPlayerPos = moveOnSphere(
      tree.pos,
      { x: -tFrame.forward.x * 4, y: -tFrame.forward.y * 4, z: -tFrame.forward.z * 4 },
      planet.radius,
    );
    const tSwarm = createZombieSwarm(302);
    const tZombie = spawnZombie(tSwarm, 'runner', tZombieStart);
    for (let i = 0; i < 60; i++) {
      stepZombies(tSwarm, DT, {
        driving: false,
        car: null,
        playerPos: tPlayerPos,
        layout: planet.layout,
        radius: planet.radius,
      });
    }
    expect(greatCircleDistance(tree.pos, tZombie.pos, planet.radius))
      .toBeGreaterThanOrEqual(TREE_RADIUS + ZOMBIE_BODY_RADIUS - 1e-2);

    // 3) Extra countryside solid prop (ticket #80 hook) blocks both Zombies and Car.
    const rZombieStart = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 2.0 }, PLANET_RADIUS);
    const rPlayerPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 10.0 }, PLANET_RADIUS);
    const rSwarm = createZombieSwarm(303);
    const rZombie = spawnZombie(rSwarm, 'runner', rZombieStart);
    for (let i = 0; i < 60; i++) {
      stepZombies(rSwarm, DT, {
        driving: false,
        car: null,
        playerPos: rPlayerPos,
        solidObstacles: [rock],
        radius: PLANET_RADIUS,
      });
    }
    expect(greatCircleDistance(rockPos, rZombie.pos, PLANET_RADIUS))
      .toBeGreaterThanOrEqual(rock.radius + ZOMBIE_BODY_RADIUS - 1e-2);

    const rockCar = createCarOnSphere(moveOnSphere(rockPos, { x: 0, y: 0, z: -1.0 }, PLANET_RADIUS), FORWARD);
    rockCar.vf = 10;
    const rockCarHit = resolveCarObstacleCollision(rockCar, { solidProps: [rock] }, PLANET_RADIUS);
    expect(rockCarHit.collided).toBe(true);
    expect(rockCarHit.kind).toBe('rock');

    // 4) Yard fence collision: Zombie outside a Yard's side fence cannot walk through it into the Yard.
    const yFrame = localFrame(yard.center, yard.forward);
    const outsideRight = moveOnSphere(
      yard.center,
      { x: yFrame.right.x * (yard.halfWidth + 2.5), y: yFrame.right.y * (yard.halfWidth + 2.5), z: yFrame.right.z * (yard.halfWidth + 2.5) },
      planet.radius,
    );
    const ySwarm = createZombieSwarm(304);
    const yZombie = spawnZombie(ySwarm, 'runner', outsideRight);
    for (let i = 0; i < 60; i++) {
      stepZombies(ySwarm, DT, {
        driving: false,
        car: null,
        playerPos: yard.center,
        layout: planet.layout,
        radius: planet.radius,
      });
    }
    expect(isInsideYard(yard, yZombie.pos, planet.radius)).toBe(false);
    expect(toYardLocal(yard, yZombie.pos, planet.radius).lx).toBeGreaterThanOrEqual(yard.halfWidth);
  });

  it('separates neighboring Zombies so crowds stay readable within the 150-Zombie budget', () => {
    const swarm = createZombieSwarm(401);
    const playerPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 30 }, PLANET_RADIUS);
    const farCarPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: -40 }, PLANET_RADIUS);

    // 1) Coincident Walkers split cleanly to at least 2 * ZOMBIE_BODY_RADIUS apart.
    const a = spawnZombie(swarm, 'walker', ORIGIN);
    const b = spawnZombie(swarm, 'walker', ORIGIN);
    for (let i = 0; i < 10; i++) {
      stepZombies(swarm, DT, {
        driving: false,
        car: { pos: farCarPos, forward: FORWARD, vf: 0, vl: 0 },
        playerPos,
        travelForward: FORWARD,
      });
    }
    const pairDist = greatCircleDistance(a.pos, b.pos, PLANET_RADIUS);
    expect(pairDist).toBeGreaterThanOrEqual(ZOMBIE_BODY_RADIUS * 2 - 0.05);

    // 2) Full 150-Zombie cap clustered near the player separates without collapsing and stays fast.
    const horde = createZombieSwarm(402);
    for (let i = 0; i < ZOMBIE_CAP; i++) {
      const angle = (i / ZOMBIE_CAP) * Math.PI * 2;
      const dist = 1.5 + (i % 6) * 0.4;
      const pos = moveOnSphere(
        ORIGIN,
        { x: Math.cos(angle) * dist, y: 0, z: Math.sin(angle) * dist },
        PLANET_RADIUS,
      );
      spawnZombie(horde, i % 10 === 0 ? 'brute' : 'walker', pos);
    }
    expect(horde.zombies.length).toBe(ZOMBIE_CAP);

    const t0 = performance.now();
    for (let i = 0; i < 30; i++) {
      stepZombies(horde, DT, {
        driving: false,
        car: { pos: farCarPos, forward: FORWARD, vf: 0, vl: 0 },
        playerPos: ORIGIN,
        travelForward: FORWARD,
      });
    }
    const elapsedMs = performance.now() - t0;

    // Every Zombie stays outside the player's On-foot ring and no pair collapses onto one point.
    let minPairDist = Infinity;
    for (let i = 0; i < horde.zombies.length; i++) {
      const zi = horde.zombies[i];
      expect(greatCircleDistance(ORIGIN, zi.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(ZOMBIE_PLAYER_MIN_DIST - 1e-3);
      for (let j = i + 1; j < horde.zombies.length; j++) {
        const d = greatCircleDistance(zi.pos, horde.zombies[j].pos, PLANET_RADIUS);
        if (d < minPairDist) minPairDist = d;
      }
    }
    expect(minPairDist).toBeGreaterThan(0.5);
    // 30 ticks at 150 Zombies should stay well under a modest budget (< 500 ms even on slow CI).
    expect(elapsedMs).toBeLessThan(500);
  });
});
