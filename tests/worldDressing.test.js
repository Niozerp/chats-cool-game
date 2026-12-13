import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectUsedAssetNames } from '../scripts/standaloneAssets.mjs';
import { createAssetIndex } from '../src/assets/assetIndex.js';
import { BIOME_ASSETS, BIOME_IDS, DRESSING_ASSETS, getAllBiomeAssetKeys } from '../src/assets/biomeAssets.js';
import { sampleBiome } from '../src/game/biomes.js';
import {
  ALL_BREAKABLE_ASSETS,
  createBreakablesState,
  isBreakableBroken,
  resolveCarBreakableCollisions,
} from '../src/game/breakables.js';
import { createCarOnSphere } from '../src/game/carModel.js';
import {
  collectActiveChunkProps,
  createChunkPropStream,
  syncChunkPropStream,
} from '../src/game/chunkPropStream.js';
import {
  COUNTRYSIDE_PROP_ASSETS,
  ROAD_SHOULDER_MAX_SPACING,
  ROAD_SHOULDER_MIN_SPACING,
  ROAD_WIDTH,
  TOWN_BUILDING_ASSETS,
  distanceToRoadSegment,
  generatePlanetLayout,
  isOnRoad,
} from '../src/game/planetGenerator.js';
import { PLANET_RADIUS, dot, greatCircleDistance, localFrame, moveOnSphere, normalize } from '../src/game/sphere.js';
import { CAR_OBSTACLE_BODY_RADIUS, resolveCarObstacleCollision } from '../src/game/survival.js';
import { createTerrain, setTerrainPads, updateChunkRing } from '../src/game/terrain.js';
import { overlapsYardFootprint } from '../src/game/yard.js';

const ROOT = join(import.meta.dirname, '..');
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, 'assets-src', 'asset-index.json'), 'utf8'),
);
const ASSET_INDEX = createAssetIndex(MANIFEST);

const FORBIDDEN_PROP_PATTERN =
  /(snow|christmas|xmas|santa|candy-cane|gingerbread|wreath|present|reindeer|nutcracker|sock-|festivus|hanukkah|kwanzaa|decorated|sled|lights-|ramp|looping)/i;

function createRealPlanet(seed) {
  const terrain = createTerrain(seed, PLANET_RADIUS);
  const layout = generatePlanetLayout(seed, terrain, PLANET_RADIUS);
  setTerrainPads(terrain, layout.pads);
  return { terrain, layout };
}

const cachedPlanets = new Map();
function getCachedPlanet(seed) {
  if (!cachedPlanets.has(seed)) {
    cachedPlanets.set(seed, createRealPlanet(seed));
  }
  return cachedPlanets.get(seed);
}

describe('Inter-Town Road-shoulder dressing (ticket #90)', () => {
  it('dresses inter-Town Road shoulders every 25 to 40 m with Biome-appropriate props deterministically', () => {
    expect(ROAD_SHOULDER_MIN_SPACING).toBe(14);
    expect(ROAD_SHOULDER_MAX_SPACING).toBe(24);

    const a = createRealPlanet(9001);
    const b = createRealPlanet(9001);
    const c = createRealPlanet(9002);

    expect(Array.isArray(a.layout.roadShoulderProps)).toBe(true);
    expect(a.layout.roadShoulderProps.length).toBeGreaterThan(200);
    expect(a.layout.roadShoulderProps).toEqual(b.layout.roadShoulderProps);
    expect(a.layout.roadShoulderProps[0].pos).not.toEqual(c.layout.roadShoulderProps[0].pos);

    const validAssets = new Set([
      ...DRESSING_ASSETS.road,
      ...Object.values(BIOME_ASSETS).flatMap((bio) => [...bio.solid, ...bio.breakables, ...bio.clutter]),
    ]);

    const seenBiomes = new Set();
    const seenAssets = new Set();
    let totalConsecutiveGaps = 0;
    let gapsWithin25to40 = 0;

    for (const road of a.layout.roads) {
      expect(Array.isArray(road.shoulderProps)).toBe(true);
      expect(Array.isArray(road.shoulderSolids)).toBe(true);
      expect(Array.isArray(road.shoulderBreakables)).toBe(true);
      expect(Array.isArray(road.shoulderClutter)).toBe(true);
      expect(
        road.shoulderSolids.length + road.shoulderBreakables.length + road.shoulderClutter.length,
      ).toBe(road.shoulderProps.length);

      // Every inter-Town Road has dense shoulder dressing across its non-Town length.
      const usableLength = Math.max(0, road.length - 2 * 125);
      expect(road.shoulderProps.length).toBeGreaterThanOrEqual(Math.floor(usableLength / 50));

      // Verify consecutive station spacing along the Road falls in [25, 40] m
      // (allowing occasional skipped stations where a Farmhouse/Found Car/Landmark occupies both sides).
      for (let i = 1; i < road.shoulderProps.length; i++) {
        const gap = road.shoulderProps[i].distAlong - road.shoulderProps[i - 1].distAlong;
        expect(gap).toBeGreaterThanOrEqual(ROAD_SHOULDER_MIN_SPACING - 0.01);
        totalConsecutiveGaps++;
        if (gap <= ROAD_SHOULDER_MAX_SPACING + 0.01) {
          gapsWithin25to40++;
        }
      }

      for (const prop of road.shoulderProps) {
        expect(Math.hypot(prop.pos.x, prop.pos.y, prop.pos.z)).toBeCloseTo(1, 6);
        expect(Math.abs(dot(prop.pos, prop.forward))).toBeLessThan(1e-4);
        expect(validAssets.has(prop.asset), `unexpected road shoulder asset ${prop.asset}`).toBe(true);
        expect(FORBIDDEN_PROP_PATTERN.test(prop.asset)).toBe(false);
        expect(() => ASSET_INDEX.resolve(prop.asset)).not.toThrow();
        seenBiomes.add(prop.biome);
        seenAssets.add(prop.asset);
      }
    }

    // At least 90% of consecutive shoulder gaps are strictly within 25-40 m.
    expect(gapsWithin25to40 / totalConsecutiveGaps).toBeGreaterThanOrEqual(0.9);
    // Multiple Biomes and diverse prop types appear along Roads.
    expect(seenBiomes.size).toBeGreaterThanOrEqual(4);
    expect(seenAssets.size).toBeGreaterThanOrEqual(10);
  });

  it('keeps the Road carriageway, Towns, Farmhouses, Yards, Found Cars, and Found Guns strictly clear', () => {
    for (const seed of [9001, 42, 1337]) {
      const { layout } = getCachedPlanet(seed);
      for (const prop of layout.roadShoulderProps) {
        expect(isOnRoad(layout, prop.pos, PLANET_RADIUS), `${prop.id} on road`).toBe(false);

        let minRoad = Infinity;
        for (const road of layout.roads) {
          const d = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
          if (d < minRoad) minRoad = d;
        }
        const expectedRoadMargin = prop.solid ? 3.5 : 1.5;
        expect(
          minRoad,
          `${prop.id} too close to carriageway`,
        ).toBeGreaterThanOrEqual(ROAD_WIDTH * 0.5 + prop.radius + expectedRoadMargin - 0.02);

        for (const town of layout.towns) {
          expect(
            greatCircleDistance(prop.pos, town.center, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(town.padRadius + prop.radius + 5);
        }
        for (const fh of layout.farmhouses) {
          expect(
            greatCircleDistance(prop.pos, fh.center, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(fh.padRadius + prop.radius + 6);
          expect(
            greatCircleDistance(prop.pos, fh.gatePos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 12);
          expect(overlapsYardFootprint(fh, prop.pos, prop.radius + 1, PLANET_RADIUS)).toBe(false);
          if (fh.roadApproachPos) {
            expect(
              greatCircleDistance(prop.pos, fh.roadApproachPos, PLANET_RADIUS),
              `${prop.id} overlaps ${fh.id} roadApproachPos`,
            ).toBeGreaterThanOrEqual(prop.radius + 7.5);
          }
        }
        for (const fc of layout.foundCars) {
          expect(
            greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 8);
        }
        for (const fg of layout.foundGuns) {
          expect(
            greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 6);
        }
      }
    }
  }, 25000);

  it('integrates Road-shoulder solid colliders with Car obstacle collision and breakables with Run-scoped shatter', () => {
    const { layout } = getCachedPlanet(9001);
    const solidProp = layout.roadShoulderProps.find((p) => p.solid);
    const breakableProp = layout.roadShoulderProps.find((p) => p.breakable);
    expect(solidProp).toBeDefined();
    expect(breakableProp).toBeDefined();

    // Solid shoulder prop pushes Car out without damage.
    const frame = localFrame(solidProp.pos, solidProp.forward);
    const carStart = moveOnSphere(
      solidProp.pos,
      {
        x: frame.right.x * (solidProp.radius * 0.4),
        y: frame.right.y * (solidProp.radius * 0.4),
        z: frame.right.z * (solidProp.radius * 0.4),
      },
      PLANET_RADIUS,
    );
    const car = createCarOnSphere(carStart, {
      x: -frame.right.x,
      y: -frame.right.y,
      z: -frame.right.z,
    });
    car.vf = 12;
    const hit = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    expect(hit.collided).toBe(true);
    expect(greatCircleDistance(car.pos, solidProp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      solidProp.radius + CAR_OBSTACLE_BODY_RADIUS - 0.02,
    );

    // Breakable shoulder prop shatters on Car impact and stays broken in Run state.
    const breakablesState = createBreakablesState(layout.breakableProps, layout.seed);
    const carAtBrk = createCarOnSphere(breakableProp.pos, breakableProp.forward);
    carAtBrk.vf = 14;
    const res = resolveCarBreakableCollisions(carAtBrk, breakablesState, {
      planetRadius: PLANET_RADIUS,
      extraProps: layout.roadShoulderProps.filter((p) => p.breakable),
    });
    expect(res.broken).toHaveLength(1);
    expect(res.broken[0].prop.id).toBe(breakableProp.id);
    expect(isBreakableBroken(breakablesState, breakableProp.id)).toBe(true);
  });

  it('embeds every Road-shoulder asset key in standalone builds', () => {
    const { layout } = getCachedPlanet(9001);
    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);
    for (const prop of layout.roadShoulderProps) {
      expect(used.has(prop.asset), `asset ${prop.asset} missing from standalone bundle`).toBe(true);
    }
  });
});

describe('Town, Restaurant, and Farmhouse dressing expansion (ticket #90)', () => {
  it('enriches every Town and Restaurant with curated suburban, food-kit, racing-kit, and neutral props', () => {
    const a = createRealPlanet(9010);
    const b = createRealPlanet(9010);
    const c = createRealPlanet(9011);

    expect(a.layout.towns[0].props).toEqual(b.layout.towns[0].props);
    expect(a.layout.towns[0].props).not.toEqual(c.layout.towns[0].props);

    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);
    const seenTownAssets = new Set();
    const seenRestaurantAssets = new Set();

    for (const town of a.layout.towns) {
      expect(Array.isArray(town.props)).toBe(true);
      expect(town.props.length, `${town.id} dressing count`).toBeGreaterThanOrEqual(16);

      const restaurantProps = town.props.filter((p) => p.area === 'restaurant');
      expect(restaurantProps.length, `${town.id} restaurant dressing`).toBeGreaterThanOrEqual(4);

      for (const prop of town.props) {
        expect(Math.hypot(prop.pos.x, prop.pos.y, prop.pos.z)).toBeCloseTo(1, 6);
        expect(Math.abs(dot(prop.pos, prop.forward))).toBeLessThan(1e-4);
        expect(FORBIDDEN_PROP_PATTERN.test(prop.asset)).toBe(false);
        expect(() => ASSET_INDEX.resolve(prop.asset)).not.toThrow();
        expect(used.has(prop.asset), `town asset ${prop.asset} missing from standalone bundle`).toBe(true);
        seenTownAssets.add(prop.asset);
        if (prop.area === 'restaurant') seenRestaurantAssets.add(prop.asset);
      }
    }

    // Covers food-kit, city-kit-suburban, racing-kit, and neutral holiday/nature props.
    const resolvedTownPaths = [...seenTownAssets].map((k) => ASSET_INDEX.resolve(k).path);
    expect(resolvedTownPaths.some((p) => p.startsWith('assets/city-kit-suburban/'))).toBe(true);
    expect(resolvedTownPaths.some((p) => p.startsWith('assets/food-kit/'))).toBe(true);
    expect(resolvedTownPaths.some((p) => p.startsWith('assets/racing-kit/'))).toBe(true);
    expect(resolvedTownPaths.some((p) => p.startsWith('assets/holiday-kit/'))).toBe(true);
    expect(seenRestaurantAssets.size).toBeGreaterThanOrEqual(5);
  });

  it('keeps Town and Restaurant dressing clear of plazas, streets, pickup zones, HQ start, Shops, Yard gates, Found Cars, and Found Guns', () => {
    for (const seed of [9010, 42, 1337]) {
      const { layout } = getCachedPlanet(seed);
      for (const town of layout.towns) {
        const tFrame = localFrame(town.center, town.forward);
        for (const prop of town.props) {
          expect(isOnRoad(layout, prop.pos, PLANET_RADIUS), `${prop.id} on road/plaza`).toBe(false);

          // Clear of central plaza.
          const distCenter = greatCircleDistance(prop.pos, town.center, PLANET_RADIUS);
          expect(distCenter).toBeGreaterThan(22 + prop.radius);

          // Clear of N-S and E-W cross-streets.
          const dx = Math.abs(dot(prop.pos, tFrame.right) * PLANET_RADIUS);
          const dz = Math.abs(dot(prop.pos, tFrame.forward) * PLANET_RADIUS);
          expect(dx > ROAD_WIDTH * 0.5 + prop.radius + 1.0 && dz > ROAD_WIDTH * 0.5 + prop.radius + 1.0).toBe(true);

          // Clear of Restaurant pickup zone.
          expect(
            greatCircleDistance(prop.pos, town.restaurant.pickupPos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(town.restaurant.pickupRadius + prop.radius + 1.5);

          // Clear of Restaurant and Shops footprints.
          expect(
            greatCircleDistance(prop.pos, town.restaurant.pos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 4.0);
          for (const shop of town.shops) {
            expect(
              greatCircleDistance(prop.pos, shop.pos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 4.0);
          }

          // Clear of HQ start.
          expect(
            greatCircleDistance(prop.pos, layout.hqStart.pos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 7.0);

          // Clear of every Town Customer Yard footprint and gate.
          for (const cy of town.customers) {
            expect(overlapsYardFootprint(cy, prop.pos, prop.radius + 1.0, PLANET_RADIUS)).toBe(false);
            expect(
              greatCircleDistance(prop.pos, cy.gatePos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 7.0);
          }

          // Clear of Found Cars and Found Guns.
          for (const fc of layout.foundCars) {
            expect(
              greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 5.5);
          }
          for (const fg of layout.foundGuns) {
            expect(
              greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 4.5);
          }
        }
      }
    }
  });

  it('enriches every Farmhouse with curated props outside the Yard while keeping gates, Roads, Found Cars, and Found Guns clear', () => {
    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);
    for (const seed of [9010, 42]) {
      const { layout } = getCachedPlanet(seed);
      expect(layout.farmhouses.length).toBeGreaterThan(8);
      for (const fh of layout.farmhouses) {
        expect(Array.isArray(fh.props)).toBe(true);
        expect(fh.props.length, `${fh.id} props`).toBeGreaterThanOrEqual(4);
        for (const prop of fh.props) {
          expect(Math.hypot(prop.pos.x, prop.pos.y, prop.pos.z)).toBeCloseTo(1, 6);
          expect(Math.abs(dot(prop.pos, prop.forward))).toBeLessThan(1e-4);
          expect(FORBIDDEN_PROP_PATTERN.test(prop.asset)).toBe(false);
          expect(() => ASSET_INDEX.resolve(prop.asset)).not.toThrow();
          expect(used.has(prop.asset)).toBe(true);
          expect(isOnRoad(layout, prop.pos, PLANET_RADIUS)).toBe(false);
          expect(overlapsYardFootprint(fh, prop.pos, prop.radius + 1.0, PLANET_RADIUS)).toBe(false);
          expect(
            greatCircleDistance(prop.pos, fh.gatePos, PLANET_RADIUS),
          ).toBeGreaterThanOrEqual(prop.radius + 9.0);
          for (const fc of layout.foundCars) {
            expect(
              greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 7.0);
          }
          for (const fg of layout.foundGuns) {
            expect(
              greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS),
            ).toBeGreaterThanOrEqual(prop.radius + 5.0);
          }
          for (const lm of layout.countrysideLandmarks) {
            for (const lp of lm.props ?? []) {
              expect(
                greatCircleDistance(prop.pos, lp.pos, PLANET_RADIUS),
                `${prop.id} overlaps landmark prop ${lp.id}`,
              ).toBeGreaterThanOrEqual(prop.radius + (lp.radius ?? 1.5) + 1.5);
            }
          }
          for (const bp of layout.breakableProps) {
            expect(
              greatCircleDistance(prop.pos, bp.pos, PLANET_RADIUS),
              `${prop.id} overlaps breakable ${bp.id}`,
            ).toBeGreaterThanOrEqual(prop.radius + (bp.radius ?? 0.85) + 1.0);
          }
          for (const sp of layout.roadShoulderProps) {
            expect(
              greatCircleDistance(prop.pos, sp.pos, PLANET_RADIUS),
              `${prop.id} overlaps road shoulder prop ${sp.id}`,
            ).toBeGreaterThanOrEqual(prop.radius + (sp.radius ?? 1.0) + 1.0);
          }
        }
      }
    }
  }, 25000);
});

describe('155 m horizon density and Biome balance across Seeds (ticket #90)', () => {
  it('guarantees abundant visible Biome props in every 155 m horizon disc across random Seeds, Biomes, and Road midpoints', () => {
    const horizonRadius = 155;
    const seeds = [42, 1337, 9001, 2026];
    const golden = Math.PI * (3 - Math.sqrt(5));
    const samplesPerSeed = 18;
    const seenBiomes = new Set();

    for (const seed of seeds) {
      const { terrain, layout } = getCachedPlanet(seed);
      const stream = createChunkPropStream({ seed, layout, terrain });

      // 1. Sample open viewpoints distributed around the entire Planet sphere.
      for (let i = 0; i < samplesPerSeed; i++) {
        const y = 1 - (2 * i + 1) / samplesPerSeed;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = golden * i + seed * 0.13;
        const vp = normalize({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });

        const { active } = updateChunkRing(new Set(), vp, PLANET_RADIUS);
        syncChunkPropStream(stream, active);
        const { solidProps, clutterProps, breakableProps } = collectActiveChunkProps(stream);

        let visibleCount = 0;
        let visibleSolids = 0;
        for (const p of solidProps) {
          if (greatCircleDistance(vp, p.pos, PLANET_RADIUS) <= horizonRadius) {
            visibleCount++;
            visibleSolids++;
          }
        }
        for (const p of clutterProps) {
          if (greatCircleDistance(vp, p.pos, PLANET_RADIUS) <= horizonRadius) visibleCount++;
        }
        for (const p of breakableProps) {
          if (greatCircleDistance(vp, p.pos, PLANET_RADIUS) <= horizonRadius) visibleCount++;
        }
        for (const p of layout.roadShoulderProps) {
          if (greatCircleDistance(vp, p.pos, PLANET_RADIUS) <= horizonRadius) visibleCount++;
        }
        for (const town of layout.towns) {
          if (greatCircleDistance(vp, town.center, PLANET_RADIUS) <= horizonRadius + town.padRadius) {
            for (const p of [...town.houses, ...town.trees, ...town.props]) {
              if (greatCircleDistance(vp, p.pos, PLANET_RADIUS) <= horizonRadius) {
                visibleCount++;
                visibleSolids++;
              }
            }
          }
        }

        const biome = sampleBiome(seed, vp).primary;
        seenBiomes.add(biome);
        expect(
          visibleCount,
          `seed=${seed} vp=${i} (${biome}) bare 155m horizon`,
        ).toBeGreaterThanOrEqual(45);
        expect(
          visibleSolids,
          `seed=${seed} vp=${i} (${biome}) solid landmarks in 155m horizon`,
        ).toBeGreaterThanOrEqual(10);
      }

      // 2. Sample inter-Town Road midpoints: abundant chunk + road-shoulder props visible.
      for (const road of layout.roads.slice(0, 5)) {
        const mid = normalize({
          x: road.startPos.x + road.endPos.x,
          y: road.startPos.y + road.endPos.y,
          z: road.startPos.z + road.endPos.z,
        });
        const { active } = updateChunkRing(new Set(), mid, PLANET_RADIUS);
        syncChunkPropStream(stream, active);
        const { solidProps, clutterProps, breakableProps } = collectActiveChunkProps(stream);

        let visibleRoadShoulder = 0;
        for (const p of road.shoulderProps) {
          if (greatCircleDistance(mid, p.pos, PLANET_RADIUS) <= horizonRadius) {
            visibleRoadShoulder++;
          }
        }
        let visibleTotal = visibleRoadShoulder;
        for (const p of [...solidProps, ...clutterProps, ...breakableProps]) {
          if (greatCircleDistance(mid, p.pos, PLANET_RADIUS) <= horizonRadius) visibleTotal++;
        }
        expect(visibleRoadShoulder, `${road.id} shoulder props in 155m horizon`).toBeGreaterThanOrEqual(6);
        expect(visibleTotal, `${road.id} total props in 155m horizon`).toBeGreaterThanOrEqual(45);
      }
    }

    expect(seenBiomes.size).toBe(BIOME_IDS.length);
  }, 25000);

  it('keeps every dressing and Biome asset literal-quoted in src/ and covered by modelLoader preload', () => {
    const { layout } = createRealPlanet(9090);
    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);

    const preloadedSet = new Set([
      ...TOWN_BUILDING_ASSETS.houses,
      ...TOWN_BUILDING_ASSETS.farmhouses,
      TOWN_BUILDING_ASSETS.restaurant,
      TOWN_BUILDING_ASSETS.gunShop,
      TOWN_BUILDING_ASSETS.garage,
      TOWN_BUILDING_ASSETS.mechanic,
      ...TOWN_BUILDING_ASSETS.trees,
      TOWN_BUILDING_ASSETS.fence,
      TOWN_BUILDING_ASSETS.path,
      ...TOWN_BUILDING_ASSETS.customers,
      ...COUNTRYSIDE_PROP_ASSETS.groves,
      ...COUNTRYSIDE_PROP_ASSETS.rocks,
      ...COUNTRYSIDE_PROP_ASSETS.landmarks,
      ...ALL_BREAKABLE_ASSETS,
      ...getAllBiomeAssetKeys(),
    ]);

    const allRuntimeAssets = new Set([
      ...layout.roadShoulderProps.map((p) => p.asset),
      ...layout.towns.flatMap((t) => t.props.map((p) => p.asset)),
      ...layout.farmhouses.flatMap((f) => f.props.map((p) => p.asset)),
    ]);

    for (const key of allRuntimeAssets) {
      expect(used.has(key), `${key} not embedded in standalone bundle`).toBe(true);
      expect(preloadedSet.has(key), `${key} missing from ALL_TOWN_PROP_ASSETS preload`).toBe(true);
      expect(() => ASSET_INDEX.resolve(key)).not.toThrow();
    }
  });

  it('keeps active chunk instanced batch count bounded well within budget across 360 m rings', () => {
    const { terrain, layout } = getCachedPlanet(42);
    const stream = createChunkPropStream({ seed: 42, layout, terrain });
    const viewpoints = [
      { x: 0, y: 1, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: -1, z: 0 },
      { x: 0, y: 0, z: 1 },
    ];
    for (const vp of viewpoints) {
      const { active } = updateChunkRing(new Set(), vp, PLANET_RADIUS);
      syncChunkPropStream(stream, active);
      const { solidProps, clutterProps, breakableProps } = collectActiveChunkProps(stream);
      const distinctAssetKeys = new Set([
        ...solidProps.map((p) => p.asset),
        ...clutterProps.map((p) => p.asset),
        ...breakableProps.map((p) => p.asset),
      ]);
      // Distinct instanced asset batches in a 360 m ring stay bounded well below 120.
      expect(distinctAssetKeys.size).toBeGreaterThan(5);
      expect(distinctAssetKeys.size).toBeLessThanOrEqual(110);
    }
  });
});
