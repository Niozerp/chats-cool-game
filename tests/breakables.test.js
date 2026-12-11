import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  BREAKABLE_PROP_ASSETS,
  ALL_BREAKABLE_ASSETS,
  BREAKABLE_PROP_SPECS,
  BREAKABLE_CAR_HIT_RADIUS,
  CRATE_COIN_DROP_CHANCE,
  CRATE_COIN_VALUE,
  createBreakablesState,
  isBreakableBroken,
  getActiveBreakables,
  resolveCarBreakableCollisions,
} from '../src/breakables.js';
import { createAssetIndex } from '../src/assetIndex.js';
import { PLANET_RADIUS, greatCircleDistance, localFrame, moveOnSphere } from '../src/sphere.js';
import { createCarOnSphere } from '../src/carModel.js';
import { createProgressionState, collectCoins } from '../src/progression.js';
import { createTerrain } from '../src/terrain.js';
import { generatePlanetLayout, ROAD_WIDTH, distanceToRoadSegment } from '../src/planetGenerator.js';
import { resolveCarObstacleCollision } from '../src/survival.js';
import { createZombieSwarm, spawnZombie, stepZombies } from '../src/zombies.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'asset-index.json'), 'utf8'));
const assetIndex = createAssetIndex(manifest);

describe('Breakable props logic (ticket #82)', () => {
  it('defines cones, crates, and light barriers with valid assets and literal-quoted keys in src/*.js', () => {
    expect(BREAKABLE_PROP_ASSETS.cones.length).toBeGreaterThan(0);
    expect(BREAKABLE_PROP_ASSETS.crates.length).toBeGreaterThan(0);
    expect(BREAKABLE_PROP_ASSETS.barriers.length).toBeGreaterThan(0);

    const bundledLiterals = new Set();
    for (const file of readdirSync(join(root, 'src'))) {
      if (!file.endsWith('.js')) continue;
      const src = readFileSync(join(root, 'src', file), 'utf8');
      for (const m of src.matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)) {
        bundledLiterals.add(m[1]);
      }
    }

    for (const name of ALL_BREAKABLE_ASSETS) {
      const resolved = assetIndex.resolve(name);
      expect(resolved.path).toBeTruthy();
      expect(resolved.scale).toBeGreaterThan(0);
      expect(bundledLiterals.has(name)).toBe(true);
      expect(BREAKABLE_PROP_SPECS[name]).toBeDefined();
      expect(BREAKABLE_PROP_SPECS[name].radius).toBeGreaterThan(0);
      expect(BREAKABLE_PROP_SPECS[name].slowdownFactor).toBeGreaterThan(0.8);
      expect(BREAKABLE_PROP_SPECS[name].slowdownFactor).toBeLessThan(1);
    }
  });

  it('destroys a breakable prop on Car impact with minimal slowdown and keeps it cleared without re-triggering', () => {
    const pos = { x: 0, y: 1, z: 0 };
    const frame = localFrame(pos);
    const prop = {
      id: 'brk-1',
      kind: 'cone',
      asset: 'item-cone',
      pos,
      forward: frame.forward,
      radius: 0.65,
      scale: 0.9,
      solid: false,
      breakable: true,
      tint: 0xf97316,
    };

    const state = createBreakablesState([prop], 42);
    expect(isBreakableBroken(state, 'brk-1')).toBe(false);

    // Car outside hit radius does not break the prop.
    const farPos = moveOnSphere(
      pos,
      {
        x: frame.forward.x * (BREAKABLE_CAR_HIT_RADIUS + prop.radius + 1.5),
        y: frame.forward.y * (BREAKABLE_CAR_HIT_RADIUS + prop.radius + 1.5),
        z: frame.forward.z * (BREAKABLE_CAR_HIT_RADIUS + prop.radius + 1.5),
      },
      PLANET_RADIUS,
    );
    const farCar = createCarOnSphere(farPos, frame.forward);
    farCar.vf = 18;
    const missRes = resolveCarBreakableCollisions(farCar, state, { planetRadius: PLANET_RADIUS });
    expect(missRes.broken).toHaveLength(0);
    expect(farCar.vf).toBe(18);
    expect(isBreakableBroken(state, 'brk-1')).toBe(false);

    // Car driving into the prop shatters it with minimal slowdown (not stopped).
    const hitPos = moveOnSphere(
      pos,
      { x: frame.forward.x * 1.0, y: frame.forward.y * 1.0, z: frame.forward.z * 1.0 },
      PLANET_RADIUS,
    );
    const car = createCarOnSphere(hitPos, frame.forward);
    car.vf = 20;
    car.vl = 2;

    const hitRes = resolveCarBreakableCollisions(car, state, { planetRadius: PLANET_RADIUS });
    expect(hitRes.broken).toHaveLength(1);
    expect(hitRes.broken[0].prop.id).toBe('brk-1');
    expect(hitRes.broken[0].tint).toBe(0xf97316);
    expect(isBreakableBroken(state, 'brk-1')).toBe(true);
    expect(state.brokenCount).toBe(1);

    // Minimal slowdown: retains > 85% of forward speed, never stops or reverses.
    expect(car.vf).toBeLessThan(20);
    expect(car.vf).toBeGreaterThan(17);
    expect(car.vl).toBeLessThan(2);
    expect(car.vl).toBeGreaterThan(1.7);

    // Driving through the same cleared spot again does not re-trigger or slow the Car.
    const speedAfterFirst = car.vf;
    const secondRes = resolveCarBreakableCollisions(car, state, { planetRadius: PLANET_RADIUS });
    expect(secondRes.broken).toHaveLength(0);
    expect(car.vf).toBe(speedAfterFirst);
    expect(state.brokenCount).toBe(1);
    expect(getActiveBreakables(state)).toHaveLength(0);

    // A wrecked Car does not shatter intact breakables.
    const intactState = createBreakablesState([prop], 42);
    const wreckedCar = createCarOnSphere(hitPos, frame.forward);
    wreckedCar.wrecked = true;
    wreckedCar.vf = 12;
    const wreckRes = resolveCarBreakableCollisions(wreckedCar, intactState, { planetRadius: PLANET_RADIUS });
    expect(wreckRes.broken).toHaveLength(0);
    expect(getActiveBreakables(intactState)).toHaveLength(1);
  });

  it('gives broken crates a deterministic seeded chance to spawn a collectible Cash coin at impact, while cones and barriers do not drop coins', () => {
    const pos = { x: 0, y: 1, z: 0 };
    const frame = localFrame(pos);

    const makeCrates = () => Array.from({ length: 24 }, (_, i) => ({
      id: `crate-${i}`,
      kind: 'crate',
      asset: i % 2 === 0 ? 'crate-small' : 'crate-medium',
      pos,
      forward: frame.forward,
      radius: 0.9,
      scale: 1.5,
      solid: false,
      breakable: true,
    }));

    // Same seed produces identical drop pattern; partial drop rate (not 0%, not 100%).
    const stateA = createBreakablesState(makeCrates(), 8201);
    const progA = createProgressionState(8201);
    const carA = createCarOnSphere(pos, frame.forward);
    carA.vf = 16;
    const resA = resolveCarBreakableCollisions(carA, stateA, {
      planetRadius: PLANET_RADIUS,
      progression: progA,
    });

    const stateB = createBreakablesState(makeCrates(), 8201);
    const progB = createProgressionState(8201);
    const carB = createCarOnSphere(pos, frame.forward);
    carB.vf = 16;
    const resB = resolveCarBreakableCollisions(carB, stateB, {
      planetRadius: PLANET_RADIUS,
      progression: progB,
    });

    expect(CRATE_COIN_DROP_CHANCE).toBeGreaterThan(0);
    expect(CRATE_COIN_DROP_CHANCE).toBeLessThan(1);
    expect(resA.broken).toHaveLength(24);
    expect(resA.coinsSpawned.length).toBeGreaterThan(0);
    expect(resA.coinsSpawned.length).toBeLessThan(24);
    expect(resA.coinsSpawned.map((c) => c.propId)).toEqual(resB.coinsSpawned.map((c) => c.propId));
    expect(progA.coins.length).toBe(resA.coinsSpawned.length);
    expect(stateA.coinsDropped).toBe(resA.coinsSpawned.length);

    // Dropped coins sit at the crate impact point and are immediately collectible.
    for (const drop of resA.coinsSpawned) {
      expect(greatCircleDistance(drop.pos, pos, PLANET_RADIUS)).toBeCloseTo(0, 6);
      expect(drop.value).toBe(CRATE_COIN_VALUE);
    }
    const collected = collectCoins(progA, pos, PLANET_RADIUS);
    expect(collected.collected.length).toBe(resA.coinsSpawned.length);
    expect(collected.cashEarned).toBe(resA.coinsSpawned.length * CRATE_COIN_VALUE);

    // Cones and light barriers never drop Cash coins even with 100% drop chance override.
    const nonCrates = [
      { id: 'c1', kind: 'cone', asset: 'item-cone', pos, forward: frame.forward, radius: 0.65, solid: false, breakable: true },
      { id: 'b1', kind: 'barrier', asset: 'barrierRed', pos, forward: frame.forward, radius: 0.95, solid: false, breakable: true },
      { id: 'b2', kind: 'barrier', asset: 'barrierWhite', pos, forward: frame.forward, radius: 0.95, solid: false, breakable: true },
    ];
    const nonCrateState = createBreakablesState(nonCrates, 8201);
    const nonCrateProg = createProgressionState(8201);
    const carC = createCarOnSphere(pos, frame.forward);
    carC.vf = 16;
    const resC = resolveCarBreakableCollisions(carC, nonCrateState, {
      planetRadius: PLANET_RADIUS,
      progression: nonCrateProg,
      coinDropChance: 1,
    });
    expect(resC.broken).toHaveLength(3);
    expect(resC.coinsSpawned).toHaveLength(0);
    expect(nonCrateProg.coins).toHaveLength(0);
  });

  it('deterministically generates breakable cones, crates, and barriers alongside roadside landmarks and countryside clusters, distinct from solidProps', () => {
    const t1 = createTerrain(8242);
    const t2 = createTerrain(8242);
    const t3 = createTerrain(8243);
    const layoutA = generatePlanetLayout(8242, t1, PLANET_RADIUS);
    const layoutB = generatePlanetLayout(8242, t2, PLANET_RADIUS);
    const layoutC = generatePlanetLayout(8243, t3, PLANET_RADIUS);

    expect(Array.isArray(layoutA.breakableProps)).toBe(true);
    expect(layoutA.breakableProps.length).toBeGreaterThanOrEqual(40);
    expect(layoutA.breakableProps).toEqual(layoutB.breakableProps);
    expect(layoutA.breakableProps[0].pos).not.toEqual(layoutC.breakableProps[0].pos);

    // Covers all three breakable categories: cones, crates, and light barriers.
    const kinds = new Set(layoutA.breakableProps.map((p) => p.kind));
    expect(kinds.has('cone')).toBe(true);
    expect(kinds.has('crate')).toBe(true);
    expect(kinds.has('barrier')).toBe(true);

    // Roadside landmarks and countryside clusters both carry breakables.
    const landmarkBreakables = layoutA.countrysideLandmarks.flatMap((c) => c.breakables ?? []);
    const offroadBreakables = layoutA.countrysideClusters
      .filter((c) => c.kind !== 'landmark')
      .flatMap((c) => c.breakables ?? []);
    expect(landmarkBreakables.length).toBeGreaterThanOrEqual(20);
    expect(offroadBreakables.length).toBeGreaterThanOrEqual(15);

    // Completely distinct from solidProps (IDs and solid flag) and clear of Roads/Towns/Found Cars.
    const solidIds = new Set(layoutA.solidProps.map((p) => p.id));
    const allowedAssets = new Set(ALL_BREAKABLE_ASSETS);
    for (const bp of layoutA.breakableProps) {
      expect(bp.solid).toBe(false);
      expect(bp.breakable).toBe(true);
      expect(solidIds.has(bp.id)).toBe(false);
      expect(allowedAssets.has(bp.asset)).toBe(true);
      expect(Math.hypot(bp.pos.x, bp.pos.y, bp.pos.z)).toBeCloseTo(1, 9);
      expect(bp.pos.x * bp.forward.x + bp.pos.y * bp.forward.y + bp.pos.z * bp.forward.z).toBeCloseTo(0, 9);

      // Clear of paved Road lanes.
      let minRoad = Infinity;
      for (const road of layoutA.roads) {
        const d = distanceToRoadSegment(bp.pos, road.startPos, road.endPos, PLANET_RADIUS);
        if (d < minRoad) minRoad = d;
      }
      expect(minRoad).toBeGreaterThanOrEqual(ROAD_WIDTH * 0.5 + bp.radius + 1.0);
    }

    // Breakable props must NOT block Car obstacle collision or Zombies.
    const sample = layoutA.breakableProps.find((p) => p.kind === 'crate');
    expect(sample).toBeDefined();
    const carAtBreakable = createCarOnSphere(sample.pos, sample.forward);
    carAtBreakable.vf = 16;
    const solidHit = resolveCarObstacleCollision(carAtBreakable, layoutA, PLANET_RADIUS);
    expect(solidHit.collided).toBe(false);
    expect(carAtBreakable.vf).toBe(16);

    const swarm = createZombieSwarm(8242);
    const frame = localFrame(sample.pos, sample.forward);
    const zStart = moveOnSphere(
      sample.pos,
      { x: frame.forward.x * 2.5, y: frame.forward.y * 2.5, z: frame.forward.z * 2.5 },
      PLANET_RADIUS,
    );
    const zTarget = moveOnSphere(
      sample.pos,
      { x: -frame.forward.x * 4, y: -frame.forward.y * 4, z: -frame.forward.z * 4 },
      PLANET_RADIUS,
    );
    const z = spawnZombie(swarm, 'runner', zStart);
    let minZombieDist = Infinity;
    for (let i = 0; i < 20; i++) {
      stepZombies(swarm, 0.05, {
        targetPos: zTarget,
        playerPos: zTarget,
        driving: false,
        layout: layoutA,
        radius: PLANET_RADIUS,
        spawnEnabled: false,
      });
      const d = greatCircleDistance(z.pos, sample.pos, PLANET_RADIUS);
      if (d < minZombieDist) minZombieDist = d;
    }
    expect(minZombieDist).toBeLessThan(sample.radius);
  });
});
