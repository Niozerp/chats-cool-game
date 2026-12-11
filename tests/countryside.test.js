import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  COUNTRYSIDE_PROP_ASSETS,
  ROAD_WIDTH,
  distanceToRoadSegment,
  generatePlanetLayout,
} from '../src/planetGenerator.js';
import { createAssetIndex } from '../src/assetIndex.js';
import { createTerrain } from '../src/terrain.js';
import { PLANET_RADIUS, greatCircleDistance, localFrame, moveOnSphere } from '../src/sphere.js';
import { createCarOnSphere } from '../src/carModel.js';
import { resolveCarObstacleCollision, CAR_OBSTACLE_BODY_RADIUS } from '../src/survival.js';
import { createZombieSwarm, spawnZombie, stepZombies, ZOMBIE_BODY_RADIUS } from '../src/zombies.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'asset-index.json'), 'utf8'));
const assetIndex = createAssetIndex(manifest);

const FORBIDDEN_ASSET_PATTERN = /(snow|snowman|present|candy-cane|gingerbread|hanukkah|kwanzaa|festivus|nutcracker|reindeer|sled|sock-|wreath|lights-|train|decorated|ramp|bump|^track-|^road|^raceCar|^vehicle-|^wheel-|^cabin-)/i;

const len = (v) => Math.hypot(v.x, v.y, v.z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('Countryside world dressing (ticket #80)', () => {
  it('deterministically generates wooded groves, rock outcrops, and roadside landmarks from the Run Seed', () => {
    const t1 = createTerrain(8001);
    const t2 = createTerrain(8001);
    const t3 = createTerrain(8002);

    const layoutA = generatePlanetLayout(8001, t1, PLANET_RADIUS);
    const layoutB = generatePlanetLayout(8001, t2, PLANET_RADIUS);
    const layoutC = generatePlanetLayout(8002, t3, PLANET_RADIUS);

    expect(Array.isArray(layoutA.countrysideClusters)).toBe(true);
    expect(Array.isArray(layoutA.countrysideLandmarks)).toBe(true);
    expect(Array.isArray(layoutA.solidProps)).toBe(true);

    // Same Seed produces identical countryside placements.
    expect(layoutA.countrysideClusters).toEqual(layoutB.countrysideClusters);
    expect(layoutA.countrysideLandmarks).toEqual(layoutB.countrysideLandmarks);
    expect(layoutA.solidProps).toEqual(layoutB.solidProps);

    // Different Seeds produce distinct countryside placements.
    expect(layoutA.countrysideClusters[0].center).not.toEqual(layoutC.countrysideClusters[0].center);

    const groves = layoutA.countrysideClusters.filter((c) => c.kind === 'grove');
    const outcrops = layoutA.countrysideClusters.filter((c) => c.kind === 'rock-outcrop');
    const landmarks = layoutA.countrysideClusters.filter((c) => c.kind === 'landmark');

    expect(groves.length).toBeGreaterThanOrEqual(30);
    expect(outcrops.length).toBeGreaterThanOrEqual(15);
    expect(landmarks.length).toBeGreaterThanOrEqual(12);
    expect(layoutA.countrysideLandmarks).toEqual(landmarks);

    // Every cluster and prop has unit sphere position and tangent forward vector.
    for (const cluster of layoutA.countrysideClusters) {
      expect(len(cluster.center)).toBeCloseTo(1, 9);
      expect(dot(cluster.center, cluster.forward)).toBeCloseTo(0, 9);
      expect(cluster.props.length).toBeGreaterThan(0);
      for (const prop of cluster.props) {
        expect(len(prop.pos)).toBeCloseTo(1, 9);
        expect(dot(prop.pos, prop.forward)).toBeCloseTo(0, 9);
      }
    }

    // Exported asset catalog lists neutral groves, rocks, and landmarks.
    expect(COUNTRYSIDE_PROP_ASSETS.groves.length).toBeGreaterThan(0);
    expect(COUNTRYSIDE_PROP_ASSETS.rocks.length).toBeGreaterThan(0);
    expect(COUNTRYSIDE_PROP_ASSETS.landmarks.length).toBeGreaterThan(0);
  });

  it('uses only neutral repo assets (no holiday/snow/ramp models) and keeps every asset literal-quoted in top-level src/*.js', () => {
    const allowedSet = new Set([
      ...COUNTRYSIDE_PROP_ASSETS.groves,
      ...COUNTRYSIDE_PROP_ASSETS.rocks,
      ...COUNTRYSIDE_PROP_ASSETS.landmarks,
    ]);

    // Collect quoted string literals across top-level src/*.js (matches scripts/build-standalone.mjs).
    const bundledLiterals = new Set();
    for (const file of readdirSync(join(root, 'src'))) {
      if (!file.endsWith('.js')) continue;
      const src = readFileSync(join(root, 'src', file), 'utf8');
      for (const m of src.matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)) {
        bundledLiterals.add(m[1]);
      }
    }

    for (const name of allowedSet) {
      expect(FORBIDDEN_ASSET_PATTERN.test(name)).toBe(false);
      const resolved = assetIndex.resolve(name);
      expect(resolved.path).toBeTruthy();
      expect(resolved.scale).toBeGreaterThan(0);
      expect(bundledLiterals.has(name)).toBe(true);
    }

    const terrain = createTerrain(8010);
    const layout = generatePlanetLayout(8010, terrain, PLANET_RADIUS);
    const seenAssets = new Set();
    for (const cluster of layout.countrysideClusters) {
      for (const prop of cluster.props) {
        expect(allowedSet.has(prop.asset)).toBe(true);
        expect(FORBIDDEN_ASSET_PATTERN.test(prop.asset)).toBe(false);
        expect(() => assetIndex.resolve(prop.asset)).not.toThrow();
        seenAssets.add(prop.asset);
      }
    }
    // Variety check: multiple distinct trees, rocks, and landmark props appear.
    expect(seenAssets.size).toBeGreaterThanOrEqual(8);
  });

  it('maintains strict clearance from Roads, Town plazas, Yard gates, Restaurants, Shops, Farmhouses, and Found Cars', () => {
    for (const seed of [8001, 1337, 4242, 9001]) {
      const terrain = createTerrain(seed);
      const layout = generatePlanetLayout(seed, terrain, PLANET_RADIUS);
      const allProps = layout.countrysideClusters.flatMap((c) => c.props);
      expect(allProps.length).toBeGreaterThan(150);

      for (const prop of allProps) {
        // Clear of every inter-Town Road.
        let minRoad = Infinity;
        for (const road of layout.roads) {
          const dRoad = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
          if (dRoad < minRoad) minRoad = dRoad;
        }
        expect(minRoad).toBeGreaterThanOrEqual(ROAD_WIDTH * 0.5 + prop.radius + 3.0);

        // Clear of every Town pad (plaza, Restaurant, Shops, houses, Town Yard gates).
        let minTownMargin = Infinity;
        let minPickup = Infinity;
        let minShop = Infinity;
        for (const town of layout.towns) {
          const margin = greatCircleDistance(prop.pos, town.center, PLANET_RADIUS) - (town.padRadius + prop.radius);
          if (margin < minTownMargin) minTownMargin = margin;
          const dp = greatCircleDistance(prop.pos, town.restaurant.pickupPos, PLANET_RADIUS);
          if (dp < minPickup) minPickup = dp;
          for (const shop of town.shops) {
            const ds = greatCircleDistance(prop.pos, shop.pos, PLANET_RADIUS);
            if (ds < minShop) minShop = ds;
          }
        }
        expect(minTownMargin).toBeGreaterThanOrEqual(10);
        expect(minPickup).toBeGreaterThan(25);
        expect(minShop).toBeGreaterThan(25);

        // Clear of every Farmhouse pad and Yard gate.
        let minFarmMargin = Infinity;
        let minGate = Infinity;
        for (const farm of layout.farmhouses) {
          const fm = greatCircleDistance(prop.pos, farm.center, PLANET_RADIUS) - (farm.padRadius + prop.radius);
          if (fm < minFarmMargin) minFarmMargin = fm;
          const dg = greatCircleDistance(prop.pos, farm.gatePos, PLANET_RADIUS) - prop.radius;
          if (dg < minGate) minGate = dg;
        }
        expect(minFarmMargin).toBeGreaterThanOrEqual(10);
        expect(minGate).toBeGreaterThanOrEqual(14);

        // Clear of every Found Car.
        let minCar = Infinity;
        for (const fc of layout.foundCars) {
          const dc = greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS) - prop.radius;
          if (dc < minCar) minCar = dc;
        }
        expect(minCar).toBeGreaterThanOrEqual(9);
      }

      // Clusters leave clear driving lanes between each other.
      let minLaneGap = Infinity;
      for (let i = 0; i < layout.countrysideClusters.length; i++) {
        for (let j = i + 1; j < layout.countrysideClusters.length; j++) {
          const a = layout.countrysideClusters[i];
          const b = layout.countrysideClusters[j];
          const gap = greatCircleDistance(a.center, b.center, PLANET_RADIUS) - (a.radius + b.radius);
          if (gap < minLaneGap) minLaneGap = gap;
        }
      }
      expect(minLaneGap).toBeGreaterThanOrEqual(18);
    }
  });

  it('registers large countryside props as solid colliders for both the Car and Zombies', () => {
    const terrain = createTerrain(8042);
    const layout = generatePlanetLayout(8042, terrain, PLANET_RADIUS);

    const treeProp = layout.solidProps.find((p) => p.kind === 'tree');
    const rockProp = layout.solidProps.find((p) => p.kind === 'rock');
    const structProp = layout.solidProps.find((p) => p.kind === 'structure');
    expect(treeProp).toBeDefined();
    expect(rockProp).toBeDefined();
    expect(structProp).toBeDefined();

    for (const prop of [treeProp, rockProp, structProp]) {
      expect(prop.solid).toBe(true);
      expect(prop.radius).toBeGreaterThan(0);

      // Car hitting the countryside prop is pushed outside prop.radius + CAR_OBSTACLE_BODY_RADIUS.
      const frame = localFrame(prop.pos, prop.forward);
      const carStart = moveOnSphere(
        prop.pos,
        { x: frame.right.x * (prop.radius * 0.5), y: frame.right.y * (prop.radius * 0.5), z: frame.right.z * (prop.radius * 0.5) },
        PLANET_RADIUS,
      );
      const car = createCarOnSphere(carStart, { x: -frame.right.x, y: -frame.right.y, z: -frame.right.z });
      car.vf = 14;

      const hit = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
      expect(hit.collided).toBe(true);
      const carDist = greatCircleDistance(car.pos, prop.pos, PLANET_RADIUS);
      expect(carDist).toBeGreaterThanOrEqual(prop.radius + CAR_OBSTACLE_BODY_RADIUS - 0.02);

      // Zombie chasing across the countryside prop is kept outside prop.radius + ZOMBIE_BODY_RADIUS.
      const swarm = createZombieSwarm(8042);
      const zStart = moveOnSphere(
        prop.pos,
        { x: frame.forward.x * (prop.radius + ZOMBIE_BODY_RADIUS + 0.4), y: frame.forward.y * (prop.radius + ZOMBIE_BODY_RADIUS + 0.4), z: frame.forward.z * (prop.radius + ZOMBIE_BODY_RADIUS + 0.4) },
        PLANET_RADIUS,
      );
      const targetPos = moveOnSphere(
        prop.pos,
        { x: -frame.forward.x * 12, y: -frame.forward.y * 12, z: -frame.forward.z * 12 },
        PLANET_RADIUS,
      );
      const z = spawnZombie(swarm, 'runner', zStart);
      for (let step = 0; step < 30; step++) {
        stepZombies(swarm, 0.05, {
          targetPos,
          playerPos: targetPos,
          driving: false,
          layout,
          radius: PLANET_RADIUS,
          spawnEnabled: false,
        });
      }
      const zDist = greatCircleDistance(z.pos, prop.pos, PLANET_RADIUS);
      expect(zDist).toBeGreaterThanOrEqual(prop.radius + ZOMBIE_BODY_RADIUS - 0.02);
    }
  });

  it('populates inter-Town stretches and exposes countrysideLandmarks cleanly for downstream props and Found Guns', () => {
    const terrain = createTerrain(8077);
    const layout = generatePlanetLayout(8077, terrain, PLANET_RADIUS);

    // Every roadside landmark exposes the contract needed by #82 (breakables) and #83 (Found Guns).
    expect(layout.countrysideLandmarks.length).toBeGreaterThanOrEqual(12);
    for (const lm of layout.countrysideLandmarks) {
      expect(lm.id).toMatch(/^countryside-landmark-\d+$/);
      expect(lm.kind).toBe('landmark');
      expect(typeof lm.roadId).toBe('string');
      expect(len(lm.center)).toBeCloseTo(1, 9);
      expect(dot(lm.center, lm.forward)).toBeCloseTo(0, 9);
      expect(lm.radius).toBeGreaterThan(0);
      expect(lm.props.length).toBeGreaterThanOrEqual(2);
    }

    // Most inter-Town Roads have at least one roadside landmark along their stretch.
    const roadsWithLandmarks = new Set(layout.countrysideLandmarks.map((lm) => lm.roadId));
    expect(roadsWithLandmarks.size).toBeGreaterThanOrEqual(Math.floor(layout.roads.length * 0.75));
  });
});
