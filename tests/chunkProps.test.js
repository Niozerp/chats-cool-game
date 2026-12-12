import { describe, expect, it } from 'vitest';
import { BIOME_ASSETS, BIOME_IDS } from '../src/assets/biomeAssets.js';
import { sampleBiome } from '../src/game/biomes.js';
import {
  BREAKABLE_PROP_SPECS,
  createBreakablesState,
  isBreakableBroken,
  resolveCarBreakableCollisions,
} from '../src/game/breakables.js';
import { createCarOnSphere } from '../src/game/carModel.js';
import {
  CHUNK_PROP_MAX,
  CHUNK_PROP_MIN,
  SOLID_MIN_CENTER_SPACING,
  SOLID_MIN_EDGE_GAP,
  generateChunkProps,
} from '../src/game/chunkProps.js';
import {
  ROAD_WIDTH,
  distanceToRoadSegment,
  generatePlanetLayout,
  isOnRoad,
} from '../src/game/planetGenerator.js';
import { PLANET_RADIUS, dot, greatCircleDistance, localFrame, withinChordDistance } from '../src/game/sphere.js';
import { CHUNKS_PER_FACE, chunkCenter, chunkId, createTerrain, setTerrainPads } from '../src/game/terrain.js';
import { overlapsYardFootprint } from '../src/game/yard.js';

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

let cachedChunkGrid = null;
function nearestChunkId(pos) {
  if (!cachedChunkGrid) {
    cachedChunkGrid = [];
    for (let face = 0; face < 6; face++) {
      for (let ix = 0; ix < CHUNKS_PER_FACE; ix++) {
        for (let iy = 0; iy < CHUNKS_PER_FACE; iy++) {
          const id = chunkId(face, ix, iy);
          cachedChunkGrid.push({ id, c: chunkCenter(id) });
        }
      }
    }
  }
  let bestId = null;
  let bestDot = -Infinity;
  for (let i = 0; i < cachedChunkGrid.length; i++) {
    const entry = cachedChunkGrid[i];
    const d = dot(pos, entry.c);
    if (d > bestDot) {
      bestDot = d;
      bestId = entry.id;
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
  }, 25000);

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

  it('maintains >= 4.5 m solid-to-solid edge gap against layout.solidProps, countrysideLandmarks, and road.shoulderSolids, and zero overlaps with breakables/clutter on seed 42', () => {
    const { terrain, layout } = createRealPlanet(42);

    // Collect chunks near every countryside landmark, solidProp, breakableProp, and road shoulder.
    const chunkIds = new Set();
    for (const lm of layout.countrysideLandmarks) {
      chunkIds.add(nearestChunkId(lm.center));
      for (const p of lm.props ?? []) chunkIds.add(nearestChunkId(p.pos));
    }
    for (const bp of layout.breakableProps) {
      chunkIds.add(nearestChunkId(bp.pos));
    }
    for (const road of layout.roads.slice(0, 6)) {
      for (const sp of (road.shoulderProps ?? []).slice(0, 12)) {
        chunkIds.add(nearestChunkId(sp.pos));
      }
    }

    const layoutSolids = [
      ...layout.solidProps,
      ...layout.roads.flatMap((r) => r.shoulderSolids ?? []),
    ];
    const layoutLandmarkSolids = layout.countrysideLandmarks.flatMap((lm) =>
      (lm.props ?? []).filter((p) => p.solid),
    );
    const allLayoutSolids = [...layoutSolids, ...layoutLandmarkSolids];
    const allLayoutBreakables = [
      ...layout.breakableProps,
      ...layout.roads.flatMap((r) => r.shoulderBreakables ?? []),
    ];
    const allLayoutClutter = [
      ...layout.roads.flatMap((r) => r.shoulderClutter ?? []),
      ...layout.countrysideLandmarks.flatMap((lm) =>
        (lm.props ?? []).filter((p) => !p.solid),
      ),
    ];

    let checkedSolids = 0;
    let checkedAll = 0;
    const violations = [];

    for (const id of chunkIds) {
      const res = generateChunkProps(terrain.seed, id, layout, terrain);

      for (const prop of res.solidProps) {
        checkedSolids += 1;
        for (const other of allLayoutSolids) {
          if (!withinChordDistance(prop.pos, other.pos, 20, PLANET_RADIUS)) continue;
          const d = greatCircleDistance(prop.pos, other.pos, PLANET_RADIUS);
          const edgeGap = d - (prop.radius + (other.radius ?? 1.5));
          if (edgeGap < SOLID_MIN_EDGE_GAP - 1e-4 || d < SOLID_MIN_CENTER_SPACING - 1e-4) {
            violations.push(`solid ${prop.id} vs ${other.id}: d=${d.toFixed(2)}m, edgeGap=${edgeGap.toFixed(2)}m`);
          }
        }
      }

      for (const prop of res.props) {
        checkedAll += 1;
        for (const bp of allLayoutBreakables) {
          if (!withinChordDistance(prop.pos, bp.pos, 10, PLANET_RADIUS)) continue;
          const d = greatCircleDistance(prop.pos, bp.pos, PLANET_RADIUS);
          if (d < prop.radius + (bp.radius ?? 0.85)) {
            violations.push(`overlap ${prop.id} vs breakable ${bp.id}: d=${d.toFixed(2)}m`);
          }
        }
        for (const cp of allLayoutClutter) {
          if (!withinChordDistance(prop.pos, cp.pos, 10, PLANET_RADIUS)) continue;
          const d = greatCircleDistance(prop.pos, cp.pos, PLANET_RADIUS);
          if (d < prop.radius + (cp.radius ?? 0.7)) {
            violations.push(`overlap ${prop.id} vs clutter ${cp.id}: d=${d.toFixed(2)}m`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
    expect(checkedSolids).toBeGreaterThan(100);
    expect(checkedAll).toBeGreaterThan(400);
  });

  it('places chunk breakables in small natural clusters and aligned rows in managed-farmland', () => {
    const terrain = createTerrain(42, PLANET_RADIUS);
    const layout = emptyLayout();

    // Check breakable clustering across 10 open chunks.
    let clusteredBreakables = 0;
    let totalBreakables = 0;
    for (let ix = 4; ix < 9; ix++) {
      for (let iy = 4; iy < 6; iy++) {
        const res = generateChunkProps(42, chunkId(0, ix, iy), layout, terrain);
        const brks = res.breakableProps;
        totalBreakables += brks.length;
        for (let i = 0; i < brks.length; i++) {
          let hasCloseNeighbor = false;
          for (let j = 0; j < brks.length; j++) {
            if (i === j) continue;
            const d = greatCircleDistance(brks[i].pos, brks[j].pos, PLANET_RADIUS);
            if (d <= 2.6) {
              hasCloseNeighbor = true;
              break;
            }
          }
          if (hasCloseNeighbor) clusteredBreakables += 1;
        }
      }
    }
    expect(totalBreakables).toBeGreaterThan(20);
    expect(clusteredBreakables / totalBreakables).toBeGreaterThanOrEqual(0.5);

    // Find a managed-farmland chunk and verify aligned row structure (shared heading).
    let farmlandChunk = null;
    for (let face = 0; face < 6 && !farmlandChunk; face++) {
      for (let ix = 2; ix < CHUNKS_PER_FACE - 2 && !farmlandChunk; ix++) {
        for (let iy = 2; iy < CHUNKS_PER_FACE - 2 && !farmlandChunk; iy++) {
          const id = chunkId(face, ix, iy);
          if (sampleBiome(42, chunkCenter(id)).primary === 'managed-farmland') {
            farmlandChunk = generateChunkProps(42, id, layout, terrain);
          }
        }
      }
    }
    expect(farmlandChunk).not.toBeNull();
    // At least one pair of props in the farmland chunk shares exact yaw alignment (row).
    const yawCounts = new Map();
    for (const p of farmlandChunk.props) {
      const key = p.yaw.toFixed(4);
      yawCounts.set(key, (yawCounts.get(key) ?? 0) + 1);
    }
    const maxSharedHeading = Math.max(...yawCounts.values());
    expect(maxSharedHeading).toBeGreaterThanOrEqual(2);
  });

  it('sets canDropCoin: false on barrel so only crates drop Cash coins', () => {
    expect(BREAKABLE_PROP_SPECS.barrel.canDropCoin).toBe(false);
    expect(BREAKABLE_PROP_SPECS['crate-small'].canDropCoin).toBe(true);
    expect(BREAKABLE_PROP_SPECS['crate-medium'].canDropCoin).toBe(true);

    const pos = { x: 0, y: 1, z: 0 };
    const frame = localFrame(pos);
    const barrelProp = {
      id: 'chunk-0:5:5-brk-0',
      kind: 'barrel',
      asset: 'barrel',
      pos,
      forward: frame.forward,
      radius: 0.75,
      scale: 1.0,
      solid: false,
      breakable: true,
    };
    const state = createBreakablesState([barrelProp], 42);
    const car = createCarOnSphere(pos, frame.forward);
    car.vf = 14;
    const hit = resolveCarBreakableCollisions(car, state, {
      planetRadius: PLANET_RADIUS,
      coinDropChance: 1,
    });
    expect(hit.broken).toHaveLength(1);
    expect(hit.coinsSpawned).toHaveLength(0);
  });
});
