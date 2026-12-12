import { describe, it, expect } from 'vitest';
import { createPlanet } from '../src/game/planet.js';
import { createCarOnSphere } from '../src/game/carModel.js';
import {
  createBreakablesState,
  isBreakableBroken,
  resolveCarBreakableCollisions,
  countActiveBreakables,
} from '../src/game/breakables.js';
import { createProgressionState } from '../src/game/progression.js';
import {
  CAR_OBSTACLE_BODY_RADIUS,
  querySolidObstacles,
  resolveCarObstacleCollision,
} from '../src/game/survival.js';
import {
  ZOMBIE_BODY_RADIUS,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import {
  greatCircleDistance,
  localFrame,
  moveOnSphere,
} from '../src/game/sphere.js';
import {
  CHUNK_LOAD_RADIUS,
  CHUNK_DROP_RADIUS,
  CHUNKS_PER_FACE,
  chunkCenter,
  chunkId,
} from '../src/game/terrain.js';
import {
  createChunkPropStream,
  getChunkProps,
  syncChunkPropStream,
  updateChunkPropStreamForPos,
  collectActiveChunkProps,
  queryChunkSolidObstacles,
  queryChunkBreakables,
  clearChunkPropStream,
} from '../src/game/chunkPropStream.js';

function findOpenChunkId(planet) {
  for (let face = 0; face < 6; face++) {
    for (let iy = 0; iy < CHUNKS_PER_FACE; iy++) {
      for (let ix = 0; ix < CHUNKS_PER_FACE; ix++) {
        const id = chunkId(face, ix, iy);
        const stream = createChunkPropStream({
          seed: planet.seed,
          layout: planet.layout,
          terrain: planet.terrain,
          radius: planet.radius,
        });
        const rec = getChunkProps(stream, id);
        if (
          rec.solidProps.length >= 4 &&
          rec.breakableProps.length >= 2 &&
          rec.clutterProps.length >= 4
        ) {
          return id;
        }
      }
    }
  }
  throw new Error('Could not find an open chunk with solid, breakable, and clutter props');
}

describe('Chunk prop streaming & spatial lookup (ticket #89)', () => {
  it('caches deterministic chunk props, tracks active chunks, and queries only nearby active solid props', () => {
    const planet = createPlanet({ seed: 8901 });
    const stream = createChunkPropStream({
      seed: planet.seed,
      layout: planet.layout,
      terrain: planet.terrain,
      radius: planet.radius,
    });

    const openId = findOpenChunkId(planet);
    const center = chunkCenter(openId, CHUNKS_PER_FACE);

    // Syncing active ring around center activates the chunk and caches its props.
    const firstSync = updateChunkPropStreamForPos(stream, center);
    expect(firstSync.changed).toBe(true);
    expect(stream.activeChunkIds.has(openId)).toBe(true);
    expect(stream.activeChunkIds.size).toBeGreaterThanOrEqual(10);

    // Re-syncing at the same position is a no-op (no unnecessary rebuilds).
    const secondSync = updateChunkPropStreamForPos(stream, center);
    expect(secondSync.changed).toBe(false);

    // Cached chunk record is reused on repeated getChunkProps calls.
    const recA = getChunkProps(stream, openId);
    const recB = getChunkProps(stream, openId);
    expect(recA).toBe(recB);

    // Chunk-local solid query finds solid props near a solid prop and never returns clutter.
    const sampleSolid = recA.solidProps[0];
    const nearCar = queryChunkSolidObstacles(stream, sampleSolid.pos, 2.3, planet.radius);
    expect(nearCar.some((o) => o.id === sampleSolid.id)).toBe(true);
    expect(nearCar.every((o) => o.solid === true)).toBe(true);

    // Far-away antipodal position returns zero obstacles from the active ring.
    const antipode = { x: -center.x, y: -center.y, z: -center.z };
    const farQuery = queryChunkSolidObstacles(stream, antipode, 25, planet.radius);
    expect(farQuery).toHaveLength(0);

    // Larger Zombie-range query (180 m) covers nearby active chunks cleanly.
    const nearZombies = queryChunkSolidObstacles(stream, center, 180, planet.radius);
    expect(nearZombies.length).toBeGreaterThanOrEqual(recA.solidProps.length);
    for (const obs of nearZombies) {
      expect(obs.solid).toBe(true);
      expect(
        greatCircleDistance(center, obs.pos, planet.radius),
      ).toBeLessThanOrEqual(180 + obs.radius + 1.0);
    }

    // Moving beyond CHUNK_DROP_RADIUS unloads openId from activeChunkIds.
    const frame = localFrame(center);
    const farAway = moveOnSphere(
      center,
      {
        x: frame.forward.x * (CHUNK_DROP_RADIUS + 200),
        y: frame.forward.y * (CHUNK_DROP_RADIUS + 200),
        z: frame.forward.z * (CHUNK_DROP_RADIUS + 200),
      },
      planet.radius,
    );
    const moveSync = updateChunkPropStreamForPos(stream, farAway);
    expect(moveSync.changed).toBe(true);
    expect(stream.activeChunkIds.has(openId)).toBe(false);
    expect(queryChunkSolidObstacles(stream, sampleSolid.pos, 2.3, planet.radius)).toHaveLength(0);

    // Clear resets active chunks and cache.
    clearChunkPropStream(stream);
    expect(stream.activeChunkIds.size).toBe(0);
    expect(stream.cache.size).toBe(0);
    expect(CHUNK_LOAD_RADIUS).toBe(360);
    expect(CHUNK_DROP_RADIUS).toBe(440);
    expect(typeof syncChunkPropStream).toBe('function');
    expect(typeof collectActiveChunkProps).toBe('function');
    expect(typeof queryChunkBreakables).toBe('function');
  });

  it('blocks Car and Zombies on solid chunk props via querySolidObstacles while letting both pass through ground clutter', () => {
    const planet = createPlanet({ seed: 8902 });
    const stream = createChunkPropStream({
      seed: planet.seed,
      layout: planet.layout,
      terrain: planet.terrain,
      radius: planet.radius,
    });
    planet.layout.chunkPropStream = stream;

    const openId = findOpenChunkId(planet);
    const center = chunkCenter(openId, CHUNKS_PER_FACE);
    updateChunkPropStreamForPos(stream, center);
    const rec = getChunkProps(stream, openId);

    const solidProp = rec.solidProps[0];
    const clutterProp = rec.clutterProps.find((clutter) =>
      rec.solidProps.every(
        (s) =>
          greatCircleDistance(clutter.pos, s.pos, planet.radius) >
          s.radius + CAR_OBSTACLE_BODY_RADIUS + 3.0,
      ),
    );
    expect(solidProp).toBeDefined();
    expect(clutterProp).toBeDefined();

    // querySolidObstacles returns the solid chunk prop and omits ground clutter.
    const foundNearSolid = querySolidObstacles(
      solidProp.pos,
      CAR_OBSTACLE_BODY_RADIUS + 0.5,
      planet.layout,
      null,
      planet.radius,
    );
    expect(foundNearSolid.some((o) => o.id === solidProp.id)).toBe(true);

    const foundNearClutter = querySolidObstacles(
      clutterProp.pos,
      CAR_OBSTACLE_BODY_RADIUS + 0.5,
      planet.layout,
      null,
      planet.radius,
    );
    expect(foundNearClutter.some((o) => o.id === clutterProp.id)).toBe(false);

    // Car is pushed outside solidProp.radius + CAR_OBSTACLE_BODY_RADIUS.
    const sFrame = localFrame(solidProp.pos, solidProp.forward);
    const carStart = moveOnSphere(
      solidProp.pos,
      {
        x: sFrame.right.x * (solidProp.radius * 0.5),
        y: sFrame.right.y * (solidProp.radius * 0.5),
        z: sFrame.right.z * (solidProp.radius * 0.5),
      },
      planet.radius,
    );
    const car = createCarOnSphere(carStart, {
      x: -sFrame.right.x,
      y: -sFrame.right.y,
      z: -sFrame.right.z,
    });
    car.vf = 15;
    const solidHit = resolveCarObstacleCollision(car, planet.layout, planet.radius);
    expect(solidHit.collided).toBe(true);
    expect(greatCircleDistance(car.pos, solidProp.pos, planet.radius)).toBeGreaterThanOrEqual(
      solidProp.radius + CAR_OBSTACLE_BODY_RADIUS - 0.02,
    );

    // Car passes straight through non-solid ground clutter with zero collision or slowdown.
    const clutterCar = createCarOnSphere(clutterProp.pos, clutterProp.forward);
    clutterCar.vf = 18;
    const clutterHit = resolveCarObstacleCollision(clutterCar, planet.layout, planet.radius);
    expect(clutterHit.collided).toBe(false);
    expect(clutterCar.vf).toBe(18);
    expect(greatCircleDistance(clutterCar.pos, clutterProp.pos, planet.radius)).toBeCloseTo(0, 6);

    // Zombie chasing across a solid chunk prop is kept outside solidProp.radius + ZOMBIE_BODY_RADIUS.
    const swarm = createZombieSwarm(8902);
    const zStart = moveOnSphere(
      solidProp.pos,
      {
        x: sFrame.forward.x * (solidProp.radius + ZOMBIE_BODY_RADIUS + 0.4),
        y: sFrame.forward.y * (solidProp.radius + ZOMBIE_BODY_RADIUS + 0.4),
        z: sFrame.forward.z * (solidProp.radius + ZOMBIE_BODY_RADIUS + 0.4),
      },
      planet.radius,
    );
    const zTarget = moveOnSphere(
      solidProp.pos,
      { x: -sFrame.forward.x * 12, y: -sFrame.forward.y * 12, z: -sFrame.forward.z * 12 },
      planet.radius,
    );
    const zSolid = spawnZombie(swarm, 'runner', zStart);
    for (let step = 0; step < 30; step++) {
      stepZombies(swarm, 0.05, {
        targetPos: zTarget,
        playerPos: zTarget,
        driving: false,
        layout: planet.layout,
        radius: planet.radius,
        spawnEnabled: false,
      });
    }
    expect(greatCircleDistance(zSolid.pos, solidProp.pos, planet.radius)).toBeGreaterThanOrEqual(
      solidProp.radius + ZOMBIE_BODY_RADIUS - 0.02,
    );

    // Zombie chasing across non-solid ground clutter passes right over it.
    const cFrame = localFrame(clutterProp.pos, clutterProp.forward);
    const zcStart = moveOnSphere(
      clutterProp.pos,
      { x: cFrame.forward.x * 2.4, y: cFrame.forward.y * 2.4, z: cFrame.forward.z * 2.4 },
      planet.radius,
    );
    const zcTarget = moveOnSphere(
      clutterProp.pos,
      { x: -cFrame.forward.x * 4, y: -cFrame.forward.y * 4, z: -cFrame.forward.z * 4 },
      planet.radius,
    );
    const clutterSwarm = createZombieSwarm(8902);
    const zClutter = spawnZombie(clutterSwarm, 'runner', zcStart);
    let minClutterDist = Infinity;
    for (let step = 0; step < 24; step++) {
      stepZombies(clutterSwarm, 0.05, {
        targetPos: zcTarget,
        playerPos: zcTarget,
        driving: false,
        layout: planet.layout,
        radius: planet.radius,
        spawnEnabled: false,
      });
      const d = greatCircleDistance(zClutter.pos, clutterProp.pos, planet.radius);
      if (d < minClutterDist) minClutterDist = d;
    }
    expect(minClutterDist).toBeLessThan(0.5);
  });

  it('shatters chunk breakables on Car impact, drops Cash coins on crates, and persists broken state across chunk unload/reload', () => {
    const planet = createPlanet({ seed: 8903 });
    const stream = createChunkPropStream({
      seed: planet.seed,
      layout: planet.layout,
      terrain: planet.terrain,
      radius: planet.radius,
    });

    // Find an open chunk that has at least one crate breakable.
    let targetChunkId = null;
    let targetCrate = null;
    for (let face = 0; face < 6 && !targetCrate; face++) {
      for (let iy = 0; iy < CHUNKS_PER_FACE && !targetCrate; iy++) {
        for (let ix = 0; ix < CHUNKS_PER_FACE && !targetCrate; ix++) {
          const id = chunkId(face, ix, iy);
          const rec = getChunkProps(stream, id);
          const crate = rec.breakableProps.find((b) => b.kind === 'crate');
          if (crate) {
            targetChunkId = id;
            targetCrate = crate;
          }
        }
      }
    }
    expect(targetChunkId).not.toBeNull();
    expect(targetCrate).toBeDefined();

    const center = chunkCenter(targetChunkId, CHUNKS_PER_FACE);
    updateChunkPropStreamForPos(stream, center);

    const breakablesState = createBreakablesState([], planet.seed);
    const progression = createProgressionState(planet.seed);

    const beforeCollect = collectActiveChunkProps(stream, breakablesState);
    expect(beforeCollect.breakableProps.some((b) => b.id === targetCrate.id)).toBe(true);
    const initialCount = countActiveBreakables(breakablesState, beforeCollect.breakableProps);
    expect(initialCount).toBe(beforeCollect.breakableProps.length);

    // Car hits the chunk crate -> shatters, minimal slowdown, drops Cash coin, records ID.
    const car = createCarOnSphere(targetCrate.pos, targetCrate.forward);
    car.vf = 18;
    const hit = resolveCarBreakableCollisions(car, breakablesState, {
      planetRadius: planet.radius,
      progression,
      chunkPropStream: stream,
      coinDropChance: 1,
    });

    expect(hit.broken.some((b) => b.prop.id === targetCrate.id)).toBe(true);
    expect(hit.coinsSpawned.some((c) => c.propId === targetCrate.id)).toBe(true);
    expect(progression.coins.length).toBeGreaterThanOrEqual(1);
    expect(isBreakableBroken(breakablesState, targetCrate.id)).toBe(true);
    expect(car.vf).toBeLessThan(18);
    expect(car.vf).toBeGreaterThan(15);

    // countActiveBreakables stays non-negative even when breakablesState.props is empty.
    const afterHitCollect = collectActiveChunkProps(stream, breakablesState);
    expect(afterHitCollect.breakableProps.some((b) => b.id === targetCrate.id)).toBe(false);
    expect(countActiveBreakables(breakablesState, afterHitCollect.breakableProps)).toBe(
      afterHitCollect.breakableProps.length,
    );

    // Stream the chunk OUT (far away) and clear cache to force fresh deterministic regeneration.
    const antipode = { x: -center.x, y: -center.y, z: -center.z };
    updateChunkPropStreamForPos(stream, antipode);
    expect(stream.activeChunkIds.has(targetChunkId)).toBe(false);
    stream.cache.delete(targetChunkId);

    // Stream the chunk BACK IN during the same Run.
    updateChunkPropStreamForPos(stream, center);
    expect(stream.activeChunkIds.has(targetChunkId)).toBe(true);

    // The shattered crate remains omitted from active render batch and does not re-trigger.
    const reloadedCollect = collectActiveChunkProps(stream, breakablesState);
    expect(reloadedCollect.breakableProps.some((b) => b.id === targetCrate.id)).toBe(false);

    const brokenCountBefore = breakablesState.brokenCount;
    const revisitCar = createCarOnSphere(targetCrate.pos, targetCrate.forward);
    revisitCar.vf = 18;
    const revisitHit = resolveCarBreakableCollisions(revisitCar, breakablesState, {
      planetRadius: planet.radius,
      progression,
      chunkPropStream: stream,
      coinDropChance: 1,
    });
    expect(revisitHit.broken.some((b) => b.prop.id === targetCrate.id)).toBe(false);
    expect(breakablesState.brokenCount).toBe(brokenCountBefore);
    expect(revisitCar.vf).toBe(18);
  });
});
