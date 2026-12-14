import { describe, expect, it } from 'vitest';
import {
  ALL_BREAKABLE_ASSETS,
  BREAKABLE_PROP_SPECS,
  createBreakablesState,
  isBreakableBroken,
  resolveCarBreakableCollisions,
} from '../src/game/breakables.js';
import { createCarOnSphere } from '../src/game/carModel.js';
import {
  CASH_CRATE_ASSETS,
  EXPLOSIVE_BARREL_ASSET,
  EXPLOSIVE_BARREL_BLAST_DAMAGE,
  EXPLOSIVE_BARREL_BLAST_RADIUS,
  applyHazardCarDamage,
  applyHazardHeartHit,
  detectShotBreakableHits,
  makeExplosiveBarrelProp,
  resolveChainExplosions,
} from '../src/game/hazards.js';
import { formatCauseOfDeath } from '../src/game/metaProgression.js';
import { generateChunkProps } from '../src/game/chunkProps.js';
import { ROAD_WIDTH, distanceToRoadSegment, generatePlanetLayout, isOnRoad } from '../src/game/planetGenerator.js';
import { createPlayerOnSphere } from '../src/game/player.js';
import { createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { CHUNKS_PER_FACE, chunkId, createTerrain } from '../src/game/terrain.js';
import { overlapsYardFootprint } from '../src/game/yard.js';
import {
  COIN_DROP_CHANCE,
  COIN_VALUES,
  ZOMBIE_KILL_XP,
  createProgressionState,
  xpForZombieKill,
} from '../src/game/progression.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import {
  BOMBER_BLAST_DAMAGE,
  BOMBER_BLAST_RADIUS,
  BOMBER_FUSE_PLAYER_HIT_RADIUS,
  BOMBER_FUSE_SECONDS,
  BOMBER_FUSE_TRIGGER_RADIUS,
  BOMBER_RAM_CAR_DAMAGE,
  SPITTER_CAR_DAMAGE,
  SPITTER_LANDING_RADIUS,
  SPITTER_STOP_RANGE,
  SPITTER_TELEGRAPH_SECONDS,
  ZOMBIE_CAP,
  ZOMBIE_TYPES,
  applyGunHitsToZombies,
  computeRadarBlips,
  createZombieSwarm,
  getActiveBomberFuses,
  getActiveSpitterTelegraphs,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import { createHud } from '../src/ui/hud.js';

const ORIGIN = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('5-type Zombie roster, intro gating, rewards, and Radar shapes (ticket #123)', () => {
  it('defines Walker, Runner, Spitter, Bomber, and Brute with exact stats, distinct tints, and Radar shapes', () => {
    expect(Object.keys(ZOMBIE_TYPES).sort()).toEqual([
      'bomber',
      'brute',
      'runner',
      'spitter',
      'walker',
    ]);

    expect(ZOMBIE_TYPES.spitter.speed).toBeCloseTo(2.4, 2);
    expect(ZOMBIE_TYPES.spitter.baseHealth).toBe(3);
    expect(ZOMBIE_TYPES.spitter.scale).toBeCloseTo(1.05, 2);
    expect(ZOMBIE_TYPES.spitter.rammable).toBe(true);
    expect(ZOMBIE_TYPES.spitter.radarColor).toBe('#a3e635');
    expect(ZOMBIE_TYPES.spitter.radarShape).toBe('diamond');

    expect(ZOMBIE_TYPES.bomber.speed).toBeCloseTo(3.2, 2);
    expect(ZOMBIE_TYPES.bomber.baseHealth).toBe(4);
    expect(ZOMBIE_TYPES.bomber.scale).toBeCloseTo(1.15, 2);
    expect(ZOMBIE_TYPES.bomber.rammable).toBe(false);
    expect(ZOMBIE_TYPES.bomber.radarColor).toBe('#fb923c');
    expect(ZOMBIE_TYPES.bomber.radarShape).toBe('starburst');

    const tints = new Set(Object.values(ZOMBIE_TYPES).map((z) => z.tint));
    const shapes = new Set(Object.values(ZOMBIE_TYPES).map((z) => z.radarShape));
    const colors = new Set(Object.values(ZOMBIE_TYPES).map((z) => z.radarColor));
    expect(tints.size).toBe(5);
    expect(shapes.size).toBe(5);
    expect(colors.size).toBe(5);
  });

  it('assigns exact XP, coin drop chances, Cash values, and cause-of-death labels for Spitter and Bomber', () => {
    expect(ZOMBIE_KILL_XP.spitter).toBe(8);
    expect(xpForZombieKill('spitter')).toBe(8);
    expect(COIN_DROP_CHANCE.spitter).toBeCloseTo(0.45, 5);
    expect(COIN_VALUES.spitter).toBe(5);

    expect(ZOMBIE_KILL_XP.bomber).toBe(12);
    expect(xpForZombieKill('bomber')).toBe(12);
    expect(COIN_DROP_CHANCE.bomber).toBeCloseTo(0.6, 5);
    expect(COIN_VALUES.bomber).toBe(8);

    expect(formatCauseOfDeath('spitter')).toMatch(/spitter/i);
    expect(formatCauseOfDeath('bomber')).toMatch(/bomber/i);
  });

  it('gates Spitter spawns at 90 s (1:30) and Bomber spawns at 135 s (2:15) while strictly respecting the 150-Zombie cap', () => {
    const collectTypesAt = (startRunTime) => {
      const swarm = createZombieSwarm(12345);
      swarm.runTime = startRunTime;
      const types = new Set();
      for (let i = 0; i < 180; i++) {
        const res = stepZombies(swarm, 0.05, {
          driving: true,
          car: { pos: ORIGIN, forward: FORWARD, vf: 0, vl: 0 },
          playerPos: ORIGIN,
          travelForward: FORWARD,
          horizonDist: 100,
        });
        for (const z of res.spawned) types.add(z.type);
        expect(swarm.zombies.length).toBeLessThanOrEqual(ZOMBIE_CAP);
        if (swarm.zombies.length > 80) swarm.zombies.length = 0;
        // Keep runTime pinned near startRunTime so we test exact intro window.
        swarm.runTime = startRunTime;
      }
      return types;
    };

    const beforeSpitter = collectTypesAt(85);
    expect(beforeSpitter.has('spitter')).toBe(false);
    expect(beforeSpitter.has('bomber')).toBe(false);

    const withSpitter = collectTypesAt(95);
    expect(withSpitter.has('spitter')).toBe(true);
    expect(withSpitter.has('bomber')).toBe(false);

    const withBomber = collectTypesAt(140);
    expect(withBomber.has('spitter')).toBe(true);
    expect(withBomber.has('bomber')).toBe(true);

    // Enforce strict 150-Zombie cap across all 5 archetypes.
    const capped = createZombieSwarm(77);
    const allTypes = ['walker', 'runner', 'spitter', 'bomber', 'brute'];
    for (let i = 0; i < ZOMBIE_CAP + 30; i++) {
      spawnZombie(capped, allTypes[i % allTypes.length], ORIGIN);
    }
    expect(capped.zombies.length).toBe(150);
  });

  it('projects Radar blips with distinct shapes and colors and draws distinct canvas geometry per Zombie type', () => {
    const swarm = createZombieSwarm(99);
    spawnZombie(swarm, 'walker', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 20 }, PLANET_RADIUS));
    spawnZombie(swarm, 'runner', moveOnSphere(ORIGIN, { x: 20, y: 0, z: 0 }, PLANET_RADIUS));
    spawnZombie(swarm, 'spitter', moveOnSphere(ORIGIN, { x: -20, y: 0, z: 0 }, PLANET_RADIUS));
    spawnZombie(swarm, 'bomber', moveOnSphere(ORIGIN, { x: 0, y: 0, z: -20 }, PLANET_RADIUS));
    spawnZombie(swarm, 'brute', moveOnSphere(ORIGIN, { x: 15, y: 0, z: 15 }, PLANET_RADIUS));

    const blips = computeRadarBlips(ORIGIN, FORWARD, swarm.zombies);
    expect(blips).toHaveLength(5);
    expect(new Set(blips.map((b) => b.shape)).size).toBe(5);
    expect(new Set(blips.map((b) => b.color)).size).toBe(5);

    const ops = [];
    const fakeCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      clearRect: () => {},
      beginPath: () => ops.push('beginPath'),
      closePath: () => ops.push('closePath'),
      arc: () => ops.push('arc'),
      moveTo: () => ops.push('moveTo'),
      lineTo: () => ops.push('lineTo'),
      rect: () => ops.push('rect'),
      fill: () => ops.push(`fill:${fakeCtx.fillStyle}`),
      stroke: () => ops.push('stroke'),
    };
    const fakeCanvas = { width: 120, height: 120, getContext: () => fakeCtx };
    const fakeDoc = { getElementById: (id) => (id === 'radar-canvas' ? fakeCanvas : null) };
    const hud = createHud({ doc: fakeDoc });
    hud.renderRadar(blips);

    expect(ops).toContain('fill:#a3e635');
    expect(ops).toContain('fill:#fb923c');
    expect(ops).toContain('rect');
  });
});

describe('Spitter ranged telegraph, lobbed goo arc, and dodgeable landing ring (ticket #123)', () => {
  const DT = 1 / 60;

  it('stops at ~14 m, telegraphs a 2.2 m landing ring for 0.85 s, lobs goo, and deals 8 Car damage or 1 Heart On foot on impact', () => {
    expect(SPITTER_STOP_RANGE).toBe(14);
    expect(SPITTER_TELEGRAPH_SECONDS).toBeCloseTo(0.85, 5);
    expect(SPITTER_LANDING_RADIUS).toBeCloseTo(2.2, 5);
    expect(SPITTER_CAR_DAMAGE).toBe(8);

    const swarm = createZombieSwarm(201);
    const startPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 16 }, PLANET_RADIUS);
    const spitter = spawnZombie(swarm, 'spitter', startPos);
    const car = { pos: ORIGIN, forward: FORWARD, vf: 0, vl: 0, health: 100, maxHealth: 100, wrecked: false };

    // Step until Spitter reaches ~14 m and starts telegraphing.
    let startedTelegraph = false;
    for (let i = 0; i < 120; i++) {
      stepZombies(swarm, DT, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD });
      if (spitter.spitState === 'telegraph') {
        startedTelegraph = true;
        break;
      }
    }
    expect(startedTelegraph).toBe(true);
    expect(greatCircleDistance(spitter.pos, ORIGIN, PLANET_RADIUS)).toBeLessThanOrEqual(SPITTER_STOP_RANGE + 0.1);
    expect(greatCircleDistance(spitter.pos, ORIGIN, PLANET_RADIUS)).toBeGreaterThan(12.5);

    // While telegraphing, Spitter stays stationary and exposes a visible 2.2 m landing ring.
    const posAtTelegraph = { ...spitter.pos };
    const rings = getActiveSpitterTelegraphs(swarm);
    expect(rings).toHaveLength(1);
    expect(rings[0].radius).toBeCloseTo(2.2, 5);
    expect(greatCircleDistance(rings[0].pos, ORIGIN, PLANET_RADIUS)).toBeLessThan(0.01);

    // Advance 0.5 s (< 0.85 s): still telegraphing, no projectile launched yet.
    for (let i = 0; i < 30; i++) {
      stepZombies(swarm, DT, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD });
    }
    expect(spitter.spitState).toBe('telegraph');
    expect(swarm.gooProjectiles).toHaveLength(0);
    expect(greatCircleDistance(spitter.pos, posAtTelegraph, PLANET_RADIUS)).toBeLessThan(0.05);

    // Finish telegraph -> goo projectile launches with arc altitude and later impacts Car for 8 dmg.
    let sawGooInFlight = false;
    let carImpact = null;
    for (let i = 0; i < 120; i++) {
      const res = stepZombies(swarm, DT, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD });
      if (swarm.gooProjectiles.length > 0 && swarm.gooProjectiles[0].altitude > 1.0) {
        sawGooInFlight = true;
      }
      if (res.spitterCarHits.length > 0) {
        carImpact = res.spitterCarHits[0];
        break;
      }
    }
    expect(sawGooInFlight).toBe(true);
    expect(carImpact).not.toBeNull();
    expect(carImpact.damage).toBe(8);
  });

  it('allows dodging out of the 2.2 m landing ring to avoid all damage, and hits On-foot players who stay inside', () => {
    // Dodging On foot: move 4 m away during telegraph -> 0 hits.
    const dodgeSwarm = createZombieSwarm(202);
    spawnZombie(dodgeSwarm, 'spitter', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 12 }, PLANET_RADIUS));
    const farCar = { pos: moveOnSphere(ORIGIN, { x: 0, y: 0, z: -40 }, PLANET_RADIUS), forward: FORWARD, vf: 0, vl: 0 };
    // Trigger telegraph at ORIGIN.
    stepZombies(dodgeSwarm, DT, { driving: false, car: farCar, playerPos: ORIGIN, travelForward: FORWARD });
    const dodgedPos = moveOnSphere(ORIGIN, { x: 4.5, y: 0, z: 0 }, PLANET_RADIUS);
    let dodgedPlayerHits = 0;
    let impactsSeen = 0;
    for (let i = 0; i < 150; i++) {
      const res = stepZombies(dodgeSwarm, DT, {
        driving: false,
        car: farCar,
        playerPos: dodgedPos,
        travelForward: FORWARD,
      });
      dodgedPlayerHits += res.spitterPlayerHits.length;
      impactsSeen += res.gooImpacts.length;
      if (impactsSeen > 0) break;
    }
    expect(impactsSeen).toBe(1);
    expect(dodgedPlayerHits).toBe(0);

    // Staying inside ring On foot -> takes 1 Heart hit with attackerType 'spitter'.
    const hitSwarm = createZombieSwarm(203);
    spawnZombie(hitSwarm, 'spitter', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 12 }, PLANET_RADIUS));
    let playerHit = null;
    for (let i = 0; i < 150; i++) {
      const res = stepZombies(hitSwarm, DT, {
        driving: false,
        car: farCar,
        playerPos: ORIGIN,
        travelForward: FORWARD,
      });
      if (res.spitterPlayerHits.length > 0) {
        playerHit = res.spitterPlayerHits[0];
        break;
      }
    }
    expect(playerHit).not.toBeNull();
    expect(playerHit.attackerType).toBe('spitter');
  });

  it('cancels a Spitter telegraph cleanly when killed mid-windup and allows ram-killing Spitters', () => {
    const swarm = createZombieSwarm(204);
    const spitter = spawnZombie(swarm, 'spitter', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 10 }, PLANET_RADIUS));
    const car = { pos: ORIGIN, forward: FORWARD, vf: 0, vl: 0 };
    stepZombies(swarm, DT, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD });
    expect(spitter.spitState).toBe('telegraph');
    expect(getActiveSpitterTelegraphs(swarm)).toHaveLength(1);

    applyGunHitsToZombies(swarm, [spitter], 10);
    expect(swarm.zombies).toHaveLength(0);
    expect(getActiveSpitterTelegraphs(swarm)).toHaveLength(0);
    expect(swarm.gooProjectiles).toHaveLength(0);

    // Ramming a Spitter at >= RAM_MIN_SPEED kills it.
    const ramSwarm = createZombieSwarm(205);
    spawnZombie(ramSwarm, 'spitter', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 1.0 }, PLANET_RADIUS));
    const fastCar = { pos: ORIGIN, forward: FORWARD, vf: 15, vl: 0 };
    const res = stepZombies(ramSwarm, DT, { driving: true, car: fastCar, playerPos: ORIGIN, travelForward: FORWARD });
    expect(res.rammed).toHaveLength(1);
    expect(res.rammed[0].type).toBe('spitter');
  });
});

describe('Bomber unrammable ram blast and 0.75 s On-foot fuse telegraph (ticket #123)', () => {
  const DT = 1 / 60;

  it('is unrammable: ramming detonates the Bomber with 28 Car damage + bump and queues a 6 m / 8 dmg blast', () => {
    expect(BOMBER_RAM_CAR_DAMAGE).toBe(28);
    expect(BOMBER_BLAST_RADIUS).toBe(6);
    expect(BOMBER_BLAST_DAMAGE).toBe(8);

    const swarm = createZombieSwarm(301);
    const bomberPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 1.5 }, PLANET_RADIUS);
    const bomber = spawnZombie(swarm, 'bomber', bomberPos);
    const car = { pos: ORIGIN, forward: FORWARD, vf: 16, vl: 0, health: 100, maxHealth: 100, wrecked: false };

    const res = stepZombies(swarm, DT, {
      driving: true,
      car,
      playerPos: ORIGIN,
      travelForward: FORWARD,
    });

    expect(res.rammed).toHaveLength(0);
    expect(swarm.zombies).not.toContain(bomber);
    expect(res.bomberDetonations).toHaveLength(1);
    expect(res.bomberDetonations[0].cause).toBe('car-ram');
    expect(res.bomberDetonations[0].carDamage).toBe(28);
    expect(res.bomberDetonations[0].radius).toBe(6);
    expect(res.bomberDetonations[0].damage).toBe(8);
    // Car receives an outward bump slowing/rebounding its forward speed.
    expect(car.vf).toBeLessThan(16);
  });

  it('triggers a 0.75 s pulsing fuse telegraph On foot, hitting for 1 Heart if player stays inside and missing if player dodges', () => {
    expect(BOMBER_FUSE_SECONDS).toBeCloseTo(0.75, 5);
    expect(BOMBER_FUSE_TRIGGER_RADIUS).toBeGreaterThan(2.0);
    expect(BOMBER_FUSE_PLAYER_HIT_RADIUS).toBeGreaterThanOrEqual(3.0);

    const farCar = { pos: moveOnSphere(ORIGIN, { x: 0, y: 0, z: -40 }, PLANET_RADIUS), forward: FORWARD, vf: 0, vl: 0 };

    // Player stays in place -> fuse runs for 0.75 s then hits for 1 Heart.
    const hitSwarm = createZombieSwarm(302);
    const bomber = spawnZombie(hitSwarm, 'bomber', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 2.5 }, PLANET_RADIUS));
    stepZombies(hitSwarm, DT, { driving: false, car: farCar, playerPos: ORIGIN, travelForward: FORWARD });
    expect(bomber.fuseActive).toBe(true);
    expect(getActiveBomberFuses(hitSwarm)).toHaveLength(1);

    // After 0.5 s (< 0.75 s), Bomber has NOT detonated yet.
    for (let i = 0; i < 30; i++) {
      const r = stepZombies(hitSwarm, DT, { driving: false, car: farCar, playerPos: ORIGIN, travelForward: FORWARD });
      expect(r.bomberDetonations).toHaveLength(0);
    }
    expect(hitSwarm.zombies).toContain(bomber);

    // Finish the 0.75 s fuse -> detonates with playerHit = true.
    let det = null;
    for (let i = 0; i < 30; i++) {
      const r = stepZombies(hitSwarm, DT, { driving: false, car: farCar, playerPos: ORIGIN, travelForward: FORWARD });
      if (r.bomberDetonations.length > 0) {
        det = r.bomberDetonations[0];
        break;
      }
    }
    expect(det).not.toBeNull();
    expect(det.cause).toBe('fuse');
    expect(det.playerHit).toBe(true);
    expect(det.attackerType).toBe('bomber');
    expect(hitSwarm.zombies).toHaveLength(0);

    // Player sprints away during the 0.75 s fuse -> 0 Heart hit.
    const dodgeSwarm = createZombieSwarm(303);
    spawnZombie(dodgeSwarm, 'bomber', moveOnSphere(ORIGIN, { x: 0, y: 0, z: 2.5 }, PLANET_RADIUS));
    stepZombies(dodgeSwarm, DT, { driving: false, car: farCar, playerPos: ORIGIN, travelForward: FORWARD });
    const safePos = moveOnSphere(ORIGIN, { x: 6, y: 0, z: 0 }, PLANET_RADIUS);
    let dodgeDet = null;
    for (let i = 0; i < 60; i++) {
      const r = stepZombies(dodgeSwarm, DT, { driving: false, car: farCar, playerPos: safePos, travelForward: FORWARD });
      if (r.bomberDetonations.length > 0) {
        dodgeDet = r.bomberDetonations[0];
        break;
      }
    }
    expect(dodgeDet).not.toBeNull();
    expect(dodgeDet.playerHit).toBe(false);
  });
});

describe('Shared idempotent BFS chain-explosion queue, player-safe barrels, and shootable Cash crates (ticket #123)', () => {
  it('resolves cyclic Bomber <-> Barrel <-> Bomber chain explosions in one tick with zero infinite loops, double-kills, or double-rewards', () => {
    expect(EXPLOSIVE_BARREL_ASSET).toBe('barrel');
    expect(EXPLOSIVE_BARREL_BLAST_RADIUS).toBe(7);
    expect(EXPLOSIVE_BARREL_BLAST_DAMAGE).toBe(12);

    const swarm = createZombieSwarm(401);
    const p0 = ORIGIN;
    const p1 = moveOnSphere(ORIGIN, { x: 4, y: 0, z: 0 }, PLANET_RADIUS);
    const p2 = moveOnSphere(ORIGIN, { x: 8, y: 0, z: 0 }, PLANET_RADIUS);
    const p3 = moveOnSphere(ORIGIN, { x: 12, y: 0, z: 0 }, PLANET_RADIUS);
    const pFar = moveOnSphere(ORIGIN, { x: 30, y: 0, z: 0 }, PLANET_RADIUS);

    const bomberA = spawnZombie(swarm, 'bomber', p0);
    const walkerMid = spawnZombie(swarm, 'walker', moveOnSphere(ORIGIN, { x: 2, y: 0, z: 0 }, PLANET_RADIUS));
    const bomberB = spawnZombie(swarm, 'bomber', p2);
    const bruteNear = spawnZombie(swarm, 'brute', p3);
    const safeWalker = spawnZombie(swarm, 'walker', pFar);

    const barrel1 = makeExplosiveBarrelProp('hb-1', p1, FORWARD);
    const barrel2 = makeExplosiveBarrelProp('hb-2', moveOnSphere(ORIGIN, { x: 10, y: 0, z: 0 }, PLANET_RADIUS), FORWARD);
    const breakables = createBreakablesState([barrel1, barrel2], 401);

    // Kill bomberA by Gun shot first, then feed its blast into resolveChainExplosions.
    const gunRes = applyGunHitsToZombies(swarm, [bomberA], 10);
    expect(gunRes.killed.map((z) => z.id)).toEqual([bomberA.id]);

    const chain = resolveChainExplosions({
      initialBlasts: [
        {
          pos: bomberA.pos,
          radius: BOMBER_BLAST_RADIUS,
          damage: BOMBER_BLAST_DAMAGE,
          source: 'bomber',
          sourceId: bomberA.id,
        },
      ],
      swarm,
      breakablesState: breakables,
      initialDeadZombieIds: new Set(gunRes.killed.map((z) => z.id)),
      radius: PLANET_RADIUS,
    });

    // Every barrel and chained Bomber detonates exactly once; Brute at 12 m takes barrel2's 12 dmg and dies once.
    expect(chain.explodedBarrels.map((b) => b.id).sort()).toEqual(['hb-1', 'hb-2']);
    expect(isBreakableBroken(breakables, 'hb-1')).toBe(true);
    expect(isBreakableBroken(breakables, 'hb-2')).toBe(true);

    const allKilled = [...gunRes.killed, ...chain.killed];
    const killedIds = allKilled.map((z) => z.id);
    expect(new Set(killedIds).size).toBe(killedIds.length);
    expect(killedIds).toContain(bomberA.id);
    expect(killedIds).toContain(walkerMid.id);
    expect(killedIds).toContain(bomberB.id);
    expect(killedIds).toContain(bruteNear.id);
    expect(killedIds).not.toContain(safeWalker.id);
    expect(swarm.killedCount).toBe(4);
    expect(swarm.zombies.map((z) => z.id)).toEqual([safeWalker.id]);
  });

  it('detonates explosive barrels ONLY on player shot or Car ram, blasts Zombies for 12 dmg in 7 m, and deals 0 self-damage to Car and On-foot player', () => {
    const barrel = makeExplosiveBarrelProp('hb-safe', ORIGIN, FORWARD);
    const breakables = createBreakablesState([barrel], 402);
    const swarm = createZombieSwarm(402);
    // Zombie walking right over the barrel NEVER triggers it.
    const nearbyBrute = spawnZombie(swarm, 'brute', moveOnSphere(ORIGIN, { x: 5, y: 0, z: 0 }, PLANET_RADIUS));
    const farWalker = spawnZombie(swarm, 'walker', moveOnSphere(ORIGIN, { x: 10, y: 0, z: 0 }, PLANET_RADIUS));
    stepZombies(swarm, 1 / 60, {
      driving: false,
      car: { pos: moveOnSphere(ORIGIN, { x: 0, y: 0, z: -30 }, PLANET_RADIUS), forward: FORWARD, vf: 0, vl: 0 },
      playerPos: ORIGIN,
      travelForward: FORWARD,
    });
    expect(isBreakableBroken(breakables, 'hb-safe')).toBe(false);

    // Player ramming the barrel detonates it with 0 Car damage and 0 Heart loss.
    const car = createCarOnSphere(ORIGIN, FORWARD);
    car.vf = 14;
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const startCarHp = car.health;
    const startHearts = player.hearts;

    const ramRes = resolveCarBreakableCollisions(car, breakables, { planetRadius: PLANET_RADIUS });
    expect(ramRes.broken).toHaveLength(1);
    expect(ramRes.broken[0].prop.explosive).toBe(true);
    expect(car.health).toBe(startCarHp);

    const chain = resolveChainExplosions({
      initialBlasts: ramRes.broken
        .filter((h) => h.prop.explosive)
        .map((h) => ({
          pos: h.prop.pos,
          radius: h.prop.blastRadius,
          damage: h.prop.blastDamage,
          source: 'barrel',
          sourceId: h.prop.id,
        })),
      swarm,
      breakablesState: breakables,
      radius: PLANET_RADIUS,
    });
    expect(chain.killed.map((z) => z.id)).toContain(nearbyBrute.id);
    expect(swarm.zombies.map((z) => z.id)).toEqual([farWalker.id]);
    expect(car.health).toBe(startCarHp);
    expect(player.hearts).toBe(startHearts);
  });

  it('registers crate-wide and drops Cash coins when Cash crates are shot or rammed, and detonates explosive barrels when shot', () => {
    expect(CASH_CRATE_ASSETS).toEqual(['crate-small', 'crate-medium', 'crate-wide']);
    expect(ALL_BREAKABLE_ASSETS).toContain('crate-wide');
    expect(BREAKABLE_PROP_SPECS['crate-wide'].canDropCoin).toBe(true);

    const cratePos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 6 }, PLANET_RADIUS);
    const barrelPos = moveOnSphere(ORIGIN, { x: 10, y: 0, z: 6 }, PLANET_RADIUS);
    const cashCrate = {
      id: 'cash-crate-1',
      kind: 'crate',
      asset: 'crate-wide',
      pos: cratePos,
      forward: FORWARD,
      radius: 1.15,
      scale: 1.6,
      solid: false,
      breakable: true,
      coinDropChance: 1.0,
      coinValue: 5,
    };
    const barrel = makeExplosiveBarrelProp('hb-shot', barrelPos, FORWARD);
    const breakables = createBreakablesState([cashCrate, barrel], 403);
    const prog = createProgressionState(403);

    const shotAtCrate = {
      pos: moveOnSphere(cratePos, { x: 0, y: 0, z: 1 }, PLANET_RADIUS),
      prevPos: moveOnSphere(cratePos, { x: 0, y: 0, z: -2 }, PLANET_RADIUS),
      damage: 1,
    };
    const shotAtBarrel = {
      pos: moveOnSphere(barrelPos, { x: 0, y: 0, z: 1 }, PLANET_RADIUS),
      prevPos: moveOnSphere(barrelPos, { x: 0, y: 0, z: -2 }, PLANET_RADIUS),
      damage: 1,
    };

    const hitRes = detectShotBreakableHits([shotAtCrate, shotAtBarrel], breakables, {
      progression: prog,
      planetRadius: PLANET_RADIUS,
    });
    expect(hitRes.broken).toHaveLength(2);
    expect(hitRes.coinsSpawned).toHaveLength(1);
    expect(prog.coins).toHaveLength(1);
    expect(hitRes.initialBlasts).toHaveLength(1);
    expect(hitRes.initialBlasts[0].radius).toBe(7);
    expect(hitRes.initialBlasts[0].damage).toBe(12);
    expect(hitRes.remaining).toHaveLength(0);

    // Hazard Car & Heart damage helpers respect wrecking at 0 HP and On-foot grace window.
    const car = createCarOnSphere(ORIGIN, FORWARD);
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const carHit = applyHazardCarDamage(car, player, 28, PLANET_RADIUS);
    expect(carHit.damage).toBe(28);
    expect(car.health).toBe(car.maxHealth - 28);
    expect(carHit.wrecked).toBe(false);

    const heartHit = applyHazardHeartHit(player, 'spitter');
    expect(heartHit.hit).toBe(true);
    expect(player.hearts).toBe(player.maxHearts - 1);
    // Grace window blocks immediate repeat hit.
    const blocked = applyHazardHeartHit(player, 'bomber');
    expect(blocked.hit).toBe(false);

    // Quick Dash Rank 3 / Wreck eject invuln (playerInvulnTimer > 0) also prevents hazard Heart loss.
    player.hitGraceTimer = 0;
    player.playerInvulnTimer = 0.35;
    const heartsBeforeInvuln = player.hearts;
    expect(applyHazardHeartHit(player, 'spitter').hit).toBe(false);
    expect(applyHazardHeartHit(player, 'bomber').hit).toBe(false);
    expect(applyHazardHeartHit(player, 'boss').hit).toBe(false);
    expect(player.hearts).toBe(heartsBeforeInvuln);
    // Once playerInvulnTimer expires, hazard damage applies normally.
    player.playerInvulnTimer = 0;
    expect(applyHazardHeartHit(player, 'boss').hit).toBe(true);
    expect(player.hearts).toBe(heartsBeforeInvuln - 1);
  });
});

describe('World placement clearances for explosive barrels & Cash crate clusters and simulation wiring (ticket #123)', () => {
  it('places explosive barrels in Town outskirts & countryside and Cash crate clusters in countryside clear of Roads, Yards, gates, and sibling props', () => {
    const terrainA = createTerrain(12301, PLANET_RADIUS);
    const terrainB = createTerrain(12301, PLANET_RADIUS);
    const layoutA = generatePlanetLayout(12301, terrainA, PLANET_RADIUS);
    const layoutB = generatePlanetLayout(12301, terrainB, PLANET_RADIUS);

    expect(Array.isArray(layoutA.explosiveBarrels)).toBe(true);
    expect(Array.isArray(layoutA.cashCrateClusters)).toBe(true);
    expect(Array.isArray(layoutA.hazardProps)).toBe(true);
    expect(layoutA.explosiveBarrels.length).toBeGreaterThanOrEqual(20);
    expect(layoutA.cashCrateClusters.length).toBeGreaterThanOrEqual(8);
    expect(layoutA.hazardProps).toEqual(layoutB.hazardProps);

    const barrelZones = new Set(layoutA.explosiveBarrels.map((b) => b.zone));
    expect(barrelZones.has('town-outskirts')).toBe(true);
    expect(barrelZones.has('countryside')).toBe(true);

    const crateAssetsSeen = new Set();
    for (const cluster of layoutA.cashCrateClusters) {
      expect(cluster.crates.length).toBeGreaterThanOrEqual(2);
      for (const c of cluster.crates) {
        crateAssetsSeen.add(c.asset);
        expect(CASH_CRATE_ASSETS).toContain(c.asset);
        expect(c.kind).toBe('crate');
      }
    }
    expect(crateAssetsSeen.has('crate-wide')).toBe(true);

    for (const prop of layoutA.hazardProps) {
      expect(isOnRoad(layoutA, prop.pos, PLANET_RADIUS)).toBe(false);
      for (const road of layoutA.roads) {
        const d = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
        expect(d).toBeGreaterThanOrEqual(ROAD_WIDTH * 0.5 + prop.radius + 1.5);
      }
      for (const c of layoutA.customers) {
        expect(overlapsYardFootprint(c, prop.pos, prop.radius + 1.5, PLANET_RADIUS)).toBe(false);
        expect(greatCircleDistance(prop.pos, c.gatePos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          prop.radius + 8.0,
        );
      }
      for (const fc of layoutA.foundCars) {
        expect(greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          prop.radius + 6.0,
        );
      }
      for (const fg of layoutA.foundGuns) {
        expect(greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          prop.radius + 5.0,
        );
      }
      for (const sp of layoutA.solidProps) {
        expect(greatCircleDistance(prop.pos, sp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          prop.radius + sp.radius + 1.0,
        );
      }
      for (const bp of layoutA.breakableProps) {
        expect(greatCircleDistance(prop.pos, bp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          prop.radius + bp.radius + 0.5,
        );
      }
    }

    // Streamed chunk props also stay clear of layout.hazardProps.
    const sampleBarrel = layoutA.explosiveBarrels.find((b) => b.zone === 'countryside');
    expect(sampleBarrel).toBeDefined();
    for (let face = 0; face < 6; face++) {
      const chunk = generateChunkProps(12301, chunkId(face, Math.floor(CHUNKS_PER_FACE / 2), Math.floor(CHUNKS_PER_FACE / 2)), layoutA, terrainA);
      for (const p of chunk.props) {
        for (const h of layoutA.hazardProps) {
          expect(greatCircleDistance(p.pos, h.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
            p.radius + h.radius + 0.3,
          );
        }
      }
    }
  });

  it('wires Spitter hits, Bomber ram/shot chains, player-safe barrels, and shootable Cash crates end-to-end in createSimulation', () => {
    const state = createRunState({ seed: 12302 });
    const events = { explosions: [], kills: [], smashes: [], heartLosses: [] };
    const feedback = createFeedbackRouter([
      {
        onExplosion: (e) => events.explosions.push(e),
        onZombieKilled: (e) => events.kills.push(e),
        onBreakableSmash: (e) => events.smashes.push(e),
        onHeartLoss: (e) => events.heartLosses.push(e),
      },
    ]);
    const sim = createSimulation({ state, feedback, storage: null });
    sim.applyPlanet();
    state.menu.screen = 'playing';

    const idleCmd = {
      drive: { throttle: 0, brake: 0, steer: 0, handbrake: false },
      walk: { moveX: 0, moveZ: 0 },
      jump: false,
      action: false,
      aimPoint: null,
      aimYaw: null,
      aimActive: false,
      fire: false,
    };

    // 1. Shoot an explosive barrel near a Bomber + Walker -> both die once, 0 Car self-damage.
    const carPos = state.activeCar.pos;
    const carFwd = state.activeCar.forward;
    const bPos = moveOnSphere(carPos, { x: carFwd.x * 5, y: carFwd.y * 5, z: carFwd.z * 5 }, PLANET_RADIUS);
    const testBarrel = makeExplosiveBarrelProp('sim-test-barrel', bPos, carFwd);
    state.breakablesState.props.push(testBarrel);

    const bomber = spawnZombie(state.zombieSwarm, 'bomber', moveOnSphere(bPos, { x: carFwd.x * 3, y: carFwd.y * 3, z: carFwd.z * 3 }, PLANET_RADIUS));
    const walker = spawnZombie(state.zombieSwarm, 'walker', moveOnSphere(bPos, { x: carFwd.x * 7, y: carFwd.y * 7, z: carFwd.z * 7 }, PLANET_RADIUS));
    state.shots.push({
      pos: moveOnSphere(bPos, { x: carFwd.x * 0.5, y: carFwd.y * 0.5, z: carFwd.z * 0.5 }, PLANET_RADIUS),
      prevPos: moveOnSphere(bPos, { x: -carFwd.x * 1.5, y: -carFwd.y * 1.5, z: -carFwd.z * 1.5 }, PLANET_RADIUS),
      dir: carFwd,
      speed: 70,
      remainingRange: 40,
      damage: 1,
    });

    const carHpBeforeBarrel = state.activeCar.health;
    sim.stepSimulation(idleCmd, 1 / 60, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });

    expect(isBreakableBroken(state.breakablesState, 'sim-test-barrel')).toBe(true);
    expect(state.activeCar.health).toBe(carHpBeforeBarrel);
    expect(events.explosions.length).toBeGreaterThanOrEqual(2);
    const killIds = events.kills.map((k) => k.zombie.id);
    expect(new Set(killIds).size).toBe(killIds.length);
    expect(killIds).toContain(bomber.id);
    expect(killIds).toContain(walker.id);

    // 2. Ramming a Bomber deals 28 Car health damage.
    const ramBomber = spawnZombie(
      state.zombieSwarm,
      'bomber',
      moveOnSphere(state.activeCar.pos, { x: carFwd.x * 1.2, y: carFwd.y * 1.2, z: carFwd.z * 1.2 }, PLANET_RADIUS),
    );
    state.activeCar.vf = 14;
    const hpBeforeRam = state.activeCar.health;
    sim.stepSimulation(idleCmd, 1 / 60, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(state.activeCar.health).toBe(hpBeforeRam - 28);
    expect(state.zombieSwarm.zombies).not.toContain(ramBomber);

    // 3. Shooting a Cash crate works even when no Zombies are alive and spawns a coin.
    state.zombieSwarm.zombies.length = 0;
    const cPos = moveOnSphere(state.activeCar.pos, { x: carFwd.x * 6, y: carFwd.y * 6, z: carFwd.z * 6 }, PLANET_RADIUS);
    state.breakablesState.props.push({
      id: 'sim-test-cash-crate',
      kind: 'crate',
      asset: 'crate-wide',
      pos: cPos,
      forward: carFwd,
      radius: 1.15,
      scale: 1.6,
      solid: false,
      breakable: true,
      coinDropChance: 1.0,
      coinValue: 5,
    });
    const coinsBefore = state.progression.coins.length;
    state.shots.push({
      pos: moveOnSphere(cPos, { x: carFwd.x * 0.5, y: carFwd.y * 0.5, z: carFwd.z * 0.5 }, PLANET_RADIUS),
      prevPos: moveOnSphere(cPos, { x: -carFwd.x * 1.5, y: -carFwd.y * 1.5, z: -carFwd.z * 1.5 }, PLANET_RADIUS),
      dir: carFwd,
      speed: 70,
      remainingRange: 40,
      damage: 1,
    });
    sim.stepSimulation(idleCmd, 1 / 60, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(isBreakableBroken(state.breakablesState, 'sim-test-cash-crate')).toBe(true);
    expect(state.progression.coins.length).toBe(coinsBefore + 1);

    // 4. Spitter lobbed goo impacts Car for 8 damage inside createSimulation.
    state.activeCar.vf = 0;
    state.activeCar.vl = 0;
    const spitterPos = moveOnSphere(state.activeCar.pos, { x: carFwd.x * 12, y: carFwd.y * 12, z: carFwd.z * 12 }, PLANET_RADIUS);
    spawnZombie(state.zombieSwarm, 'spitter', spitterPos);
    const hpBeforeSpit = state.activeCar.health;
    for (let i = 0; i < 120; i++) {
      sim.stepSimulation(idleCmd, 1 / 60, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
      if (state.activeCar.health < hpBeforeSpit) break;
    }
    expect(state.activeCar.health).toBe(hpBeforeSpit - 8);

    // 5. Bomber On-foot 0.75 s fuse deals 1 Heart inside createSimulation.
    state.zombieSwarm.zombies.length = 0;
    state.zombieSwarm.gooProjectiles.length = 0;
    state.driving = false;
    state.player.pos = moveOnSphere(state.activeCar.pos, { x: carFwd.x * 5.0, y: carFwd.y * 5.0, z: carFwd.z * 5.0 }, PLANET_RADIUS);
    state.player.hitGraceTimer = 0;
    const heartsBeforeFuse = state.player.hearts;
    spawnZombie(
      state.zombieSwarm,
      'bomber',
      moveOnSphere(state.player.pos, { x: carFwd.x * 2.5, y: carFwd.y * 2.5, z: carFwd.z * 2.5 }, PLANET_RADIUS),
    );
    for (let i = 0; i < 70; i++) {
      sim.stepSimulation(idleCmd, 1 / 60, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
      if (state.player.hearts < heartsBeforeFuse) break;
    }
    expect(state.player.hearts).toBe(heartsBeforeFuse - 1);
    expect(state.lastHitByZombieType).toBe('bomber');
  });
});
