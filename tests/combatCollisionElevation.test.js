import { describe, expect, it, vi } from 'vitest';
import { detectHitsOnSphere, HIT_RADIUS } from '../src/game/gun.js';
import {
  detectShotBreakableHits,
  makeExplosiveBarrelProp,
  resolveChainExplosions,
} from '../src/game/hazards.js';
import {
  BOSS_BODY_RADIUS,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
  ZOMBIE_BODY_RADIUS,
} from '../src/game/zombies.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
} from '../src/game/sphere.js';

const NORTH = { x: 0, y: 1, z: 0 };

function offset(origin, rightMeters, forwardMeters, radius = PLANET_RADIUS) {
  const frame = localFrame(origin);
  return moveOnSphere(
    origin,
    {
      x: frame.right.x * rightMeters + frame.forward.x * forwardMeters,
      y: frame.right.y * rightMeters + frame.forward.y * forwardMeters,
      z: frame.right.z * rightMeters + frame.forward.z * forwardMeters,
    },
    radius,
  );
}

describe('Combat, zombie, and hazard collision fixes', () => {
  describe('1. Elevation-aware & scale-aware projectile hits (gun.js)', () => {
    it('isolates Story 2/3 shots from ground zombies and vice versa', () => {
      const start = offset(NORTH, 0, -5);
      const end = offset(NORTH, 0, 5);
      const groundZombie = { id: 1, type: 'walker', scale: 1, pos: NORTH, y: 0 };
      const elevatedZombie = { id: 2, type: 'walker', scale: 1, pos: NORTH, y: 4.5 };

      const highShot = { pos: end, prevPos: start, elevationOffset: 4.5, damage: 2 };
      const highRes = detectHitsOnSphere([highShot], [groundZombie], HIT_RADIUS);
      expect(highRes.hits).toHaveLength(0);
      expect(highRes.remaining).toHaveLength(1);

      const groundShot = { pos: end, prevPos: start, elevationOffset: 0, damage: 2 };
      const groundRes = detectHitsOnSphere([groundShot], [elevatedZombie], HIT_RADIUS);
      expect(groundRes.hits).toHaveLength(0);

      const matchedRes = detectHitsOnSphere([highShot], [elevatedZombie], HIT_RADIUS);
      expect(matchedRes.hits).toHaveLength(1);
      expect(matchedRes.hits[0].id).toBe(2);
    });

    it('isolates splash damage by vertical elevation', () => {
      const start = offset(NORTH, 0, -5);
      const end = offset(NORTH, 0, 5);
      const primary = { id: 1, type: 'walker', scale: 1, pos: NORTH, y: 0 };
      const groundNeighbor = { id: 2, type: 'walker', scale: 1, pos: offset(NORTH, 2, 0), y: 0 };
      const roofNeighbor = { id: 3, type: 'walker', scale: 1, pos: offset(NORTH, 2, 0), y: 5.0 };
      const shot = { pos: end, prevPos: start, elevationOffset: 0, splashRadius: 5, splashDamage: 3 };

      const res = detectHitsOnSphere([shot], [primary, groundNeighbor, roofNeighbor], HIT_RADIUS);
      expect(res.hits).toHaveLength(1);
      expect(res.splashHits.map((h) => h.target.id)).toEqual([2]);
    });

    it('scales projectile hit radius for Brutes (1.55x) and Bosses (2.4x)', () => {
      const start = offset(NORTH, 0, -5);
      const end = offset(NORTH, 0, 5);
      const shot = { pos: end, prevPos: start, elevationOffset: 0 };

      const walkerAt14 = { id: 1, type: 'walker', scale: 1.0, pos: offset(NORTH, 1.4, 0) };
      const bruteAt14 = { id: 2, type: 'brute', scale: 1.55, pos: offset(NORTH, 1.4, 0) };
      const bossAt21 = { id: 3, type: 'boss', isBoss: true, scale: 2.4, pos: offset(NORTH, 2.1, 0) };

      expect(detectHitsOnSphere([shot], [walkerAt14], HIT_RADIUS).hits).toHaveLength(0);
      expect(detectHitsOnSphere([shot], [bruteAt14], HIT_RADIUS).hits).toHaveLength(1);
      expect(detectHitsOnSphere([shot], [bossAt21], HIT_RADIUS).hits).toHaveLength(1);
    });
  });

  describe('2. Elevation-aware & swept breakable projectile hits (hazards.js)', () => {
    it('skips ground breakables when shot is elevated above clearance', () => {
      const barrel = makeExplosiveBarrelProp('barrel-1', NORTH);
      const breakablesState = { props: [barrel], brokenIds: new Set(), _rand: () => 0.5 };
      const highShot = {
        prevPos: offset(NORTH, 0, -4),
        pos: offset(NORTH, 0, 4),
        elevationOffset: 4.0,
      };

      const res = detectShotBreakableHits([highShot], breakablesState);
      expect(res.broken).toHaveLength(0);
      expect(res.detonatedBarrels).toHaveLength(0);
      expect(res.remaining).toHaveLength(1);
    });

    it('queries chunkPropStream along swept [prevPos, pos] segment for fast shots', () => {
      const midPos = offset(NORTH, 0, 7);
      const barrel = makeExplosiveBarrelProp('chunk-barrel-1', midPos);
      const breakablesState = { props: [], brokenIds: new Set(), _rand: () => 0.5 };
      const queryBreakables = vi.fn((center, radius) => {
        return greatCircleDistance(center, barrel.pos, PLANET_RADIUS) <= radius ? [barrel] : [];
      });

      const fastShot = {
        prevPos: NORTH,
        pos: offset(NORTH, 0, 14),
        elevationOffset: 0,
      };

      const res = detectShotBreakableHits([fastShot], breakablesState, {
        chunkPropStream: { queryBreakables },
      });
      expect(queryBreakables).toHaveBeenCalledTimes(1);
      const [, queriedRadius] = queryBreakables.mock.calls[0];
      expect(queriedRadius).toBeGreaterThanOrEqual(10);
      expect(res.detonatedBarrels.map((b) => b.id)).toEqual(['chunk-barrel-1']);
    });
  });

  describe('3. Swept zombie ramming (zombies.js)', () => {
    it('rams a zombie along the swept car segment so high-speed cars do not tunnel past', () => {
      const swarm = createZombieSwarm(42);
      const z = spawnZombie(swarm, 'walker', offset(NORTH, 0, 5));
      const frame = localFrame(NORTH);
      const car = {
        pos: offset(NORTH, 0, 10),
        forward: frame.forward,
        vf: 45,
        vl: 0,
        elevationOffset: 0,
      };

      const events = stepZombies(swarm, 0.016, {
        driving: true,
        car,
        prevCarPos: NORTH,
        playerPos: car.pos,
      });

      expect(events.rammed.map((r) => r.id)).toContain(z.id);
      expect(swarm.zombies).toHaveLength(0);
    });
  });

  describe('4. Elevation-aware & scale-aware zombie separation (zombies.js)', () => {
    it('does not push ground zombies away from an elevated car or player', () => {
      const swarm = createZombieSwarm(7);
      const startPos = offset(NORTH, 0.4, 0);
      const z = spawnZombie(swarm, 'brute', startPos);
      z.speed = 0;

      const car = { pos: NORTH, forward: localFrame(NORTH).forward, vf: 0, vl: 0, elevationOffset: 4.5 };
      stepZombies(swarm, 0.016, {
        driving: true,
        car,
        playerPos: NORTH,
      });
      expect(greatCircleDistance(z.pos, NORTH, PLANET_RADIUS)).toBeCloseTo(0.4, 2);

      stepZombies(swarm, 0.016, {
        driving: false,
        car: null,
        playerPos: NORTH,
        playerElevation: 4.5,
      });
      expect(greatCircleDistance(z.pos, NORTH, PLANET_RADIUS)).toBeCloseTo(0.4, 2);
    });

    it('scales obstacle separation radius for Brutes and Bosses', () => {
      const swarm = createZombieSwarm(11);
      const obsPos = NORTH;
      const obsRadius = 2.0;
      const brute = spawnZombie(swarm, 'brute', offset(NORTH, 2.2, 0));
      brute.speed = 0;
      const boss = spawnZombie(swarm, 'boss', offset(NORTH, 0, 2.2));
      boss.speed = 0;

      stepZombies(swarm, 0.016, {
        driving: false,
        car: null,
        playerPos: offset(NORTH, 0, 40),
        solidObstacles: [{ pos: obsPos, radius: obsRadius }],
      });

      expect(greatCircleDistance(brute.pos, obsPos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
        obsRadius + ZOMBIE_BODY_RADIUS * brute.scale - 1e-3,
      );
      expect(greatCircleDistance(boss.pos, obsPos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
        obsRadius + BOSS_BODY_RADIUS - 1e-3,
      );
    });
  });

  describe('5. Elevation-aware Spitter goo, Bomber fuse, and chain explosions', () => {
    it('does not trigger or hit an elevated player with a ground Bomber fuse', () => {
      const swarm = createZombieSwarm(19);
      const bomber = spawnZombie(swarm, 'bomber', offset(NORTH, 1.0, 0));
      bomber.speed = 0;

      const events = stepZombies(swarm, 0.1, {
        driving: false,
        car: null,
        playerPos: NORTH,
        playerElevation: 4.5,
      });
      expect(bomber.fuseActive).toBe(false);
      expect(events.bomberDetonations).toHaveLength(0);

      // Even if fuse was already active, detonation does not hit elevated player
      bomber.fuseActive = true;
      bomber.fuseTimer = 0.01;
      const detEvents = stepZombies(swarm, 0.05, {
        driving: false,
        car: null,
        playerPos: NORTH,
        playerElevation: 4.5,
      });
      expect(detEvents.bomberDetonations).toHaveLength(1);
      expect(detEvents.bomberDetonations[0].playerHit).toBe(false);
    });

    it('does not hit an elevated car or player with ground Spitter goo', () => {
      const swarm = createZombieSwarm(23);
      swarm.gooProjectiles.push({
        id: 1,
        spitterId: 1,
        startPos: offset(NORTH, 0, 5),
        targetPos: NORTH,
        pos: NORTH,
        elapsed: 0.59,
        duration: 0.6,
        radius: 2.2,
        carDamage: 8,
        arcHeight: 4.2,
        altitude: 0.1,
        elevationOffset: 0,
      });

      const carEvents = stepZombies(swarm, 0.05, {
        driving: true,
        car: { pos: NORTH, forward: localFrame(NORTH).forward, vf: 0, vl: 0, elevationOffset: 4.5 },
        playerPos: NORTH,
      });
      expect(carEvents.gooImpacts).toHaveLength(1);
      expect(carEvents.spitterCarHits).toHaveLength(0);
    });

    it('isolates chain explosions by vertical elevation', () => {
      const swarm = createZombieSwarm(29);
      const groundWalker = spawnZombie(swarm, 'walker', offset(NORTH, 2, 0));
      groundWalker.y = 0;
      const elevatedWalker = spawnZombie(swarm, 'walker', offset(NORTH, 2, 0));
      elevatedWalker.y = 4.5;

      const res = resolveChainExplosions({
        initialBlasts: [{ pos: NORTH, radius: 6, damage: 10, source: 'barrel', elevationOffset: 0 }],
        swarm,
      });
      expect(res.killed.map((z) => z.id)).toEqual([groundWalker.id]);
      expect(swarm.zombies.map((z) => z.id)).toEqual([elevatedWalker.id]);
    });
  });
});
