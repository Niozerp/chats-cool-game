import { describe, expect, it } from 'vitest';
import { BIOME_ASSETS, BIOME_IDS } from '../src/biomeAssets.js';
import { sampleBiome } from '../src/biomes.js';
import {
  createBreakablesState,
  isBreakableBroken,
  resolveCarBreakableCollisions,
} from '../src/breakables.js';
import { createCarOnSphere } from '../src/carModel.js';
import {
  CHUNK_PROP_MAX,
  CHUNK_PROP_MIN,
  SOLID_MIN_CENTER_SPACING,
  SOLID_MIN_EDGE_GAP,
  generateChunkProps,
} from '../src/chunkProps.js';
import {
  ROAD_WIDTH,
  distanceToRoadSegment,
  generatePlanetLayout,
  isOnRoad,
} from '../src/planetGenerator.js';
import { PLANET_RADIUS, dot, greatCircleDistance, localFrame } from '../src/sphere.js';
import { CHUNKS_PER_FACE, chunkCenter, chunkId, createTerrain, setTerrainPads } from '../src/terrain.js';
import { overlapsYardFootprint } from '../src/yard.js';

function createRealPlanet(seed = 42) {
  const terrain = createTerrain(seed, PLANET_RADIUS);
  const layout = generatePlanetLayout(terrain.seed, terrain, PLANET_RADIUS);
  setTerrainPads(terrain, layout.pads);
  return { terrain, layout };
}

function emptyLayout() {
  return {
    seed: 42,
    radius: PLANET_RADIUS,
    hqStart: null,
    towns: [],
    roads: [],
    farmhouses: [],
    customers: [],
    foundCars: [],
    foundGuns: [],
  };
}

function nearestChunkId(pos) {
  let bestId = null;
  let bestDot = -Infinity;
  for (let face = 0; face < 6; face++) {
    for (let ix = 0; ix < CHUNKS_PER_FACE; ix++) {
      for (let iy = 0; iy < CHUNKS_PER_FACE; iy++) {
        const id = chunkId(face, ix, iy);
        const c = chunkCenter(id);
        const d = dot(pos, c);
        if (d > bestDot) {
          bestDot = d;
          bestId = id;
        }
      }
    }
  }
  return bestId;
}

describe('Deterministic per-chunk Biome prop generator (ADR-0006, ticket #88)', () => {
  it('produces identical output for the same (seed, chunkId) and varies across seeds and chunks', () => {
    const terrain = createTerrain(42, PLANET_RADIUS);
    const layout = emptyLayout();
    const id = chunkId(0, 8, 8);

    const a1 = generateChunkProps(42, id, layout, terrain);
    const a2 = generateChunkProps(42, id, layout, terrain);
    const otherSeed = generateChunkProps(99, id, layout, terrain);
    const otherChunk = generateChunkProps(42, chunkId(0, 9, 8), layout, terrain);

    expect(a1).toEqual(a2);
    expect(a1.chunkId).toBe(id);
    expect(a1.props.length).toBeGreaterThanOrEqual(CHUNK_PROP_MIN);
    expect(a1.props.length).toBeLessThanOrEqual(CHUNK_PROP_MAX);
    expect(a1.props[0].pos).not.toEqual(otherSeed.props[0].pos);
    expect(a1.props[0].pos).not.toEqual(otherChunk.props[0].pos);
  });

  it('produces 25 to 55 props across all 3 tiers using curated Biome assets for every Biome', () => {
    const terrain = createTerrain(2026, PLANET_RADIUS);
    const layout = emptyLayout();

    // Find at least 3 open chunks for each of the 5 Biomes.
    const chunksByBiome = new Map(BIOME_IDS.map((b) => [b, []]));
    for (let face = 0; face < 6; face++) {
      for (let ix = 0; ix < CHUNKS_PER_FACE; ix++) {
        for (let iy = 0; iy < CHUNKS_PER_FACE; iy++) {
          const id = chunkId(face, ix, iy);
          const b = sampleBiome(terrain.seed, chunkCenter(id)).primary;
          const list = chunksByBiome.get(b);
          if (list.length < 3) list.push(id);
        }
      }
    }

    const seenIds = new Set();

    for (const biomeId of BIOME_IDS) {
      const ids = chunksByBiome.get(biomeId);
      expect(ids.length, `chunks for ${biomeId}`).toBe(3);

      for (const id of ids) {
        const res = generateChunkProps(terrain.seed, id, layout, terrain);
        expect(res.primaryBiome).toBe(biomeId);
        expect(res.props.length, `${id} (${biomeId}) count`).toBeGreaterThanOrEqual(CHUNK_PROP_MIN);
        expect(res.props.length, `${id} (${biomeId}) count`).toBeLessThanOrEqual(CHUNK_PROP_MAX);
        expect(res.solidProps.length).toBeGreaterThan(0);
        expect(res.breakableProps.length).toBeGreaterThan(0);
        expect(res.clutterProps.length).toBeGreaterThan(0);
        expect(res.solidProps.length + res.breakableProps.length + res.clutterProps.length).toBe(
          res.props.length,
        );

        for (const prop of res.props) {
          expect(prop.id).toContain(id);
          expect(seenIds.has(prop.id), `duplicate prop id ${prop.id}`).toBe(false);
          seenIds.add(prop.id);

          // Valid unit sphere position and orthogonal tangent forward vector.
          expect(Math.hypot(prop.pos.x, prop.pos.y, prop.pos.z)).toBeCloseTo(1, 5);
          expect(Math.hypot(prop.forward.x, prop.forward.y, prop.forward.z)).toBeCloseTo(1, 5);
          expect(Math.abs(dot(prop.pos, prop.forward))).toBeLessThan(1e-4);
          expect(prop.scale).toBeGreaterThan(0);
          expect(prop.radius).toBeGreaterThan(0);

          // Asset belongs to the sampled Biome's curated catalog for that tier.
          const catalog = BIOME_ASSETS[prop.biome];
          expect(catalog).toBeDefined();
          if (prop.tier === 'solid') {
            expect(prop.solid).toBe(true);
            expect(prop.breakable).toBe(false);
            expect(catalog.solid).toContain(prop.asset);
          } else if (prop.tier === 'breakable') {
            expect(prop.solid).toBe(false);
            expect(prop.breakable).toBe(true);
            expect(catalog.breakables).toContain(prop.asset);
          } else {
            expect(prop.tier).toBe('clutter');
            expect(prop.solid).toBe(false);
            expect(prop.breakable).toBe(false);
            expect(catalog.clutter).toContain(prop.asset);
          }
        }
      }
    }
  });

  it('enforces >= 7 m center-to-center spacing and >= 4.5 m collider edge gap for solid obstacles within and across adjacent chunks', () => {
    const terrain = createTerrain(42, PLANET_RADIUS);
    const layout = emptyLayout();

    // Check a 3x3 block on face 0 (including corners) AND a cross-face seam pair (face 0 right edge <-> face 4/5 edge).
    const chunkIds = [];
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        chunkIds.push(chunkId(0, ix, iy));
      }
    }
    // Also add adjacent chunks across the face 0 / face 4 seam (u = -1 on face 0 touches u = +1 on face 4).
    chunkIds.push(chunkId(4, CHUNKS_PER_FACE - 1, 0));
    chunkIds.push(chunkId(4, CHUNKS_PER_FACE - 1, 1));
    chunkIds.push(chunkId(4, CHUNKS_PER_FACE - 1, 2));

    const allSolids = [];
    for (const id of chunkIds) {
      const res = generateChunkProps(terrain.seed, id, layout, terrain);
      allSolids.push(...res.solidProps);
    }

    expect(allSolids.length).toBeGreaterThan(60);

    for (let i = 0; i < allSolids.length; i++) {
      const a = allSolids[i];
      for (let j = i + 1; j < allSolids.length; j++) {
        const b = allSolids[j];
        const centerDist = greatCircleDistance(a.pos, b.pos, PLANET_RADIUS);
        const edgeGap = centerDist - (a.radius + b.radius);
        expect(
          centerDist,
          `solid center spacing between ${a.id} and ${b.id}`,
        ).toBeGreaterThanOrEqual(SOLID_MIN_CENTER_SPACING - 1e-4);
        expect(
          edgeGap,
          `solid edge gap between ${a.id} and ${b.id}`,
        ).toBeGreaterThanOrEqual(SOLID_MIN_EDGE_GAP - 1e-4);
      }
    }
  });

  it('strictly excludes Roads, Town plazas, Restaurants, Shops, Yards, Farmhouses, Found Cars, and Found Guns', () => {
    const { terrain, layout } = createRealPlanet(42);

    // Gather chunks directly covering Towns, Roads, Farmhouses, Found Cars, and Found Guns.
    const testChunkIds = new Set();
    for (const town of layout.towns.slice(0, 4)) {
      testChunkIds.add(nearestChunkId(town.center));
      testChunkIds.add(nearestChunkId(town.restaurant.pos));
      for (const shop of town.shops) testChunkIds.add(nearestChunkId(shop.pos));
    }
    for (const road of layout.roads.slice(0, 8)) {
      const mid = {
        x: road.startPos.x + road.endPos.x,
        y: road.startPos.y + road.endPos.y,
        z: road.startPos.z + road.endPos.z,
      };
      testChunkIds.add(nearestChunkId(mid));
    }
    for (const fh of layout.farmhouses.slice(0, 6)) {
      testChunkIds.add(nearestChunkId(fh.center));
      testChunkIds.add(nearestChunkId(fh.gatePos));
    }
    for (const fc of layout.foundCars.slice(0, 8)) {
      testChunkIds.add(nearestChunkId(fc.pos));
    }
    for (const fg of layout.foundGuns) {
      testChunkIds.add(nearestChunkId(fg.pos));
    }

    let totalPropsChecked = 0;

    for (const id of testChunkIds) {
      const res = generateChunkProps(terrain.seed, id, layout, terrain);
      for (const prop of res.props) {
        totalPropsChecked += 1;

        // Never on a paved Road or Town plaza/cross-street.
        expect(isOnRoad(layout, prop.pos, PLANET_RADIUS), `${prop.id} on road`).toBe(false);

        for (const road of layout.roads) {
          const dRoad = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
          expect(
            dRoad,
            `${prop.id} too close to road ${road.id}`,
          ).toBeGreaterThanOrEqual((road.width ?? ROAD_WIDTH) * 0.5 + prop.radius);
        }

        for (const town of layout.towns) {
          const dTown = greatCircleDistance(prop.pos, town.center, PLANET_RADIUS);
          expect(dTown, `${prop.id} inside town ${town.id}`).toBeGreaterThanOrEqual(
            town.padRadius + prop.radius,
          );
          const dPickup = greatCircleDistance(prop.pos, town.restaurant.pickupPos, PLANET_RADIUS);
          expect(dPickup).toBeGreaterThan(town.restaurant.pickupRadius + prop.radius);
          for (const shop of town.shops) {
            expect(greatCircleDistance(prop.pos, shop.pos, PLANET_RADIUS)).toBeGreaterThan(
              prop.radius + 6,
            );
          }
        }

        for (const yard of layout.customers) {
          expect(
            overlapsYardFootprint(yard, prop.pos, prop.radius, PLANET_RADIUS),
            `${prop.id} overlaps yard ${yard.id}`,
          ).toBe(false);
          expect(
            greatCircleDistance(prop.pos, yard.gatePos, PLANET_RADIUS),
            `${prop.id} blocks gate of ${yard.id}`,
          ).toBeGreaterThan(prop.radius + 6);
        }

        for (const fc of layout.foundCars) {
          expect(
            greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS),
            `${prop.id} overlaps found car ${fc.id}`,
          ).toBeGreaterThan(prop.radius + 5);
        }

        for (const fg of layout.foundGuns) {
          expect(
            greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS),
            `${prop.id} overlaps found gun ${fg.id}`,
          ).toBeGreaterThan(prop.radius + 4);
        }
      }
    }

    expect(totalPropsChecked).toBeGreaterThan(200);
  });

  it('produces breakable props with stable chunk-scoped IDs compatible with Run-scoped persistence', () => {
    const terrain = createTerrain(42, PLANET_RADIUS);
    const layout = emptyLayout();
    const id = chunkId(1, 7, 7);

    const firstGen = generateChunkProps(42, id, layout, terrain);
    expect(firstGen.breakableProps.length).toBeGreaterThan(0);

    const target = firstGen.breakableProps[0];
    expect(target.id).toContain(id);

    const state = createBreakablesState(firstGen.breakableProps, 42);
    const frame = localFrame(target.pos);
    const car = createCarOnSphere(target.pos, frame.forward);
    car.vf = 16;

    const hit = resolveCarBreakableCollisions(car, state, { planetRadius: PLANET_RADIUS });
    expect(hit.broken.length).toBeGreaterThanOrEqual(1);
    expect(isBreakableBroken(state, target.id)).toBe(true);

    // Simulate chunk streaming out and streaming back in: regenerated ID matches brokenIds.
    const secondGen = generateChunkProps(42, id, layout, terrain);
    expect(secondGen.breakableProps[0].id).toBe(target.id);
    expect(isBreakableBroken(state, secondGen.breakableProps[0].id)).toBe(true);
  });
});
