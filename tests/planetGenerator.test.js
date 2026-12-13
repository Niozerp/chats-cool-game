import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  TOWN_COUNT,
  TOWN_MIN_SPACING,
  TOWN_MAX_SPACING,
  TOWN_MIN_HOUSES,
  TOWN_MAX_HOUSES,
  TOWN_ROAD_RADIUS,
  ROAD_WIDTH,
  generatePlanetLayout,
  isOnRoad,
  distanceToRoadSegment,
  buildRoadRibbonData,
  buildTownStreetsData,
} from '../src/game/planetGenerator.js';
import { createTerrain, setTerrainPads, sampleTerrainHeight } from '../src/game/terrain.js';
import { PLANET_RADIUS, greatCircleDistance, localFrame, moveOnSphere } from '../src/game/sphere.js';
import { DEFAULT_UNLOCKED_ARCHETYPES, createCarOnSphere, stepCarOnSphere } from '../src/game/carModel.js';
import { createPlayerOnSphere, stepPlayerOnSphere } from '../src/game/player.js';
import {
  GATE_TO_DOOR_MIN,
  GATE_TO_DOOR_MAX,
  isInsideYard,
  isInDropOffZone,
  resolveCarYardCollision,
  resolvePlayerYardCollision,
} from '../src/game/yard.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'assets-src', 'asset-index.json'), 'utf8'));
const suburbanAssets = new Set(manifest['city-kit-suburban'].map((e) => e.name));
const characterAssets = new Set(manifest['blocky-characters'].map((e) => e.name));

const len = (v) => Math.hypot(v.x, v.y, v.z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('Planet Generator: Towns, Roads, and Found Cars (ticket #45)', () => {
  it('produces a deeply equal layout for the same Seed and distinct layouts for different Seeds', () => {
    const t1 = createTerrain(4501);
    const t2 = createTerrain(4501);
    const t3 = createTerrain(9902);
    const a = generatePlanetLayout(4501, t1);
    const b = generatePlanetLayout(4501, t2);
    const c = generatePlanetLayout(9902, t3);
    expect(a).toEqual(b);
    expect(a.towns[1].center).not.toEqual(c.towns[1].center);
    expect(a.foundCars[0].archetype !== c.foundCars[0].archetype || a.towns[0].houses.length !== c.towns[0].houses.length).toBe(true);
  });

  it('spreads about ten Towns evenly over the Planet inside spacing bounds', () => {
    expect(TOWN_COUNT).toBe(10);
    for (const seed of [1, 42, 1337, 98765]) {
      const terrain = createTerrain(seed);
      const layout = generatePlanetLayout(seed, terrain);
      expect(layout.towns).toHaveLength(TOWN_COUNT);

      for (let i = 0; i < layout.towns.length; i++) {
        const ti = layout.towns[i];
        expect(len(ti.center)).toBeCloseTo(1, 9);
        expect(dot(ti.center, ti.forward)).toBeCloseTo(0, 9);
        let nearest = Infinity;
        for (let j = 0; j < layout.towns.length; j++) {
          if (i === j) continue;
          const d = greatCircleDistance(ti.center, layout.towns[j].center, PLANET_RADIUS);
          if (d < nearest) nearest = d;
          expect(d).toBeGreaterThanOrEqual(TOWN_MIN_SPACING);
        }
        expect(nearest).toBeLessThanOrEqual(TOWN_MAX_SPACING);
      }
    }
  });

  it('gives each Town 20-40 houses, a Restaurant, gun shop, garage, mechanic, Kenney assets, and a flat pad', () => {
    const terrain = createTerrain(777);
    const layout = generatePlanetLayout(777, terrain);
    setTerrainPads(terrain, layout.pads);

    for (const town of layout.towns) {
      expect(town.houses.length).toBeGreaterThanOrEqual(TOWN_MIN_HOUSES);
      expect(town.houses.length).toBeLessThanOrEqual(TOWN_MAX_HOUSES);
      expect(town.restaurant.kind).toBe('restaurant');
      expect(suburbanAssets.has(town.restaurant.asset)).toBe(true);

      const shopKinds = town.shops.map((s) => s.kind).sort();
      expect(shopKinds).toEqual(['garage', 'gun-shop', 'mechanic']);

      const buildings = [town.restaurant, ...town.shops, ...town.houses];
      for (const b of buildings) {
        expect(suburbanAssets.has(b.asset)).toBe(true);
        expect(len(b.pos)).toBeCloseTo(1, 9);
        expect(dot(b.pos, b.forward)).toBeCloseTo(0, 9);
        // Every building sits on the Town's flattened pad at constant elevation.
        expect(greatCircleDistance(town.center, b.pos, PLANET_RADIUS)).toBeLessThanOrEqual(town.padRadius);
        expect(sampleTerrainHeight(terrain, b.pos)).toBeCloseTo(town.padHeight, 5);
        // Keep central plaza clear for spawns and driving.
        expect(greatCircleDistance(town.center, b.pos, PLANET_RADIUS)).toBeGreaterThan(10);
      }
      for (const tree of town.trees) {
        expect(suburbanAssets.has(tree.asset)).toBe(true);
      }

      // Buildings inside a Town do not overlap each other.
      for (let i = 0; i < buildings.length; i++) {
        for (let j = i + 1; j < buildings.length; j++) {
          const sep = greatCircleDistance(buildings[i].pos, buildings[j].pos, PLANET_RADIUS);
          expect(sep).toBeGreaterThanOrEqual(11);
        }
      }
    }
  });

  it('joins every Town to its nearest neighbours by Roads and keeps the Road network connected', () => {
    const terrain = createTerrain(2026);
    const layout = generatePlanetLayout(2026, terrain);
    const adj = Array.from({ length: layout.towns.length }, () => new Set());
    for (const r of layout.roads) {
      expect(r.from).not.toBe(r.to);
      expect(r.width).toBe(ROAD_WIDTH);
      expect(r.length).toBeGreaterThan(TOWN_MIN_SPACING * 0.9);
      adj[r.from].add(r.to);
      adj[r.to].add(r.from);
    }

    // Every Town connects to at least its 2 nearest neighbours.
    for (let i = 0; i < layout.towns.length; i++) {
      expect(adj[i].size).toBeGreaterThanOrEqual(2);
      const byDist = layout.towns
        .map((t, idx) => ({ idx, d: greatCircleDistance(layout.towns[i].center, t.center, PLANET_RADIUS) }))
        .filter((e) => e.idx !== i)
        .sort((a, b) => a.d - b.d);
      expect(adj[i].has(byDist[0].idx)).toBe(true);
      expect(adj[i].has(byDist[1].idx)).toBe(true);
    }

    // Whole Planet Road graph is one connected component.
    const visited = new Set([0]);
    const queue = [0];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const next of adj[cur]) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    expect(visited.size).toBe(layout.towns.length);

    // Midpoint of any Road is on-Road; a point 80 m perpendicular off the Road is Off-road.
    const road = layout.roads[0];
    const mid = {
      x: road.startPos.x + road.endPos.x,
      y: road.startPos.y + road.endPos.y,
      z: road.startPos.z + road.endPos.z,
    };
    const midLen = len(mid);
    const midUnit = { x: mid.x / midLen, y: mid.y / midLen, z: mid.z / midLen };
    expect(isOnRoad(layout, midUnit)).toBe(true);

    const roadFrame = localFrame(midUnit, {
      x: road.endPos.x - road.startPos.x,
      y: road.endPos.y - road.startPos.y,
      z: road.endPos.z - road.startPos.z,
    });
    const offRoadPt = moveOnSphere(midUnit, {
      x: roadFrame.right.x * 80,
      y: roadFrame.right.y * 80,
      z: roadFrame.right.z * 80,
    }, PLANET_RADIUS);
    expect(isOnRoad(layout, offRoadPt)).toBe(false);
    expect(isOnRoad(layout, layout.towns[0].center)).toBe(true);

    // Road ribbon geometry builds cleanly and winds outward (CCW viewed from outside).
    setTerrainPads(terrain, layout.pads);
    const ribbon = buildRoadRibbonData(terrain, road);
    expect(ribbon.positions.length).toBeGreaterThan(12);
    expect(ribbon.normals.length).toBe(ribbon.positions.length);
    expect(ribbon.indices.length).toBeGreaterThan(6);
    for (let i = 0; i < ribbon.indices.length; i += 3) {
      const ia = ribbon.indices[i] * 3;
      const ib = ribbon.indices[i + 1] * 3;
      const ic = ribbon.indices[i + 2] * 3;
      const ax = ribbon.positions[ia], ay = ribbon.positions[ia + 1], az = ribbon.positions[ia + 2];
      const bx = ribbon.positions[ib] - ax, by = ribbon.positions[ib + 1] - ay, bz = ribbon.positions[ib + 2] - az;
      const cx = ribbon.positions[ic] - ax, cy = ribbon.positions[ic + 1] - ay, cz = ribbon.positions[ic + 2] - az;
      const nx = by * cz - bz * cy;
      const ny = bz * cx - bx * cz;
      const nz = bx * cy - by * cx;
      expect(nx * ax + ny * ay + nz * az).toBeGreaterThan(0);
    }
  });

  it('places Found Cars in Towns and along Roads with random archetypes', () => {
    const terrain = createTerrain(5150);
    const layout = generatePlanetLayout(5150, terrain);
    const inTowns = layout.foundCars.filter((c) => c.location === 'town');
    const onRoads = layout.foundCars.filter((c) => c.location === 'road');
    expect(inTowns.length).toBeGreaterThanOrEqual(TOWN_COUNT);
    expect(onRoads.length).toBeGreaterThanOrEqual(layout.roads.length);

    const seenArchetypes = new Set();
    for (const fc of layout.foundCars) {
      expect(DEFAULT_UNLOCKED_ARCHETYPES).toContain(fc.archetype);
      seenArchetypes.add(fc.archetype);
      expect(len(fc.pos)).toBeCloseTo(1, 9);
      expect(dot(fc.pos, fc.forward)).toBeCloseTo(0, 9);
    }
    expect(seenArchetypes.size).toBe(DEFAULT_UNLOCKED_ARCHETYPES.length);
  });

  it('keeps all Town buildings clear of incoming inter-Town Roads', () => {
    for (const seed of [4501, 7777, 1337, 9001]) {
      const terrain = createTerrain(seed);
      const layout = generatePlanetLayout(seed, terrain);
      for (const town of layout.towns) {
        const buildings = [town.restaurant, ...town.shops, ...town.houses];
        for (const b of buildings) {
          for (const road of layout.roads) {
            const d = distanceToRoadSegment(b.pos, road.startPos, road.endPos, PLANET_RADIUS);
            expect(d).toBeGreaterThanOrEqual(ROAD_WIDTH * 0.5);
          }
        }
      }
    }
  });

  it('builds merged Town streets conforming to the curved sphere and matching isOnRoad', () => {
    const terrain = createTerrain(4501);
    const layout = generatePlanetLayout(4501, terrain);
    setTerrainPads(terrain, layout.pads);
    const town = layout.towns[0];
    const streets = buildTownStreetsData(terrain, town);
    expect(streets.positions.length).toBeGreaterThan(30);
    expect(streets.indices.length).toBeGreaterThan(30);

    // Every vertex sits right on the curved sphere surface (no tangent-plane float).
    for (let i = 0; i < streets.positions.length; i += 3) {
      const x = streets.positions[i];
      const y = streets.positions[i + 1];
      const z = streets.positions[i + 2];
      const r = Math.hypot(x, y, z);
      const u = { x: x / r, y: y / r, z: z / r };
      const expectedR = PLANET_RADIUS + sampleTerrainHeight(terrain, u);
      expect(r - expectedR).toBeGreaterThan(0.05);
      expect(r - expectedR).toBeLessThan(0.25);
    }

    // All triangles wind outward (CCW viewed from outside the sphere).
    for (let i = 0; i < streets.indices.length; i += 3) {
      const ia = streets.indices[i] * 3;
      const ib = streets.indices[i + 1] * 3;
      const ic = streets.indices[i + 2] * 3;
      const ax = streets.positions[ia], ay = streets.positions[ia + 1], az = streets.positions[ia + 2];
      const bx = streets.positions[ib] - ax, by = streets.positions[ib + 1] - ay, bz = streets.positions[ib + 2] - az;
      const cx = streets.positions[ic] - ax, cy = streets.positions[ic + 1] - ay, cz = streets.positions[ic + 2] - az;
      const nx = by * cz - bz * cy;
      const ny = bz * cx - bx * cz;
      const nz = bx * cy - by * cx;
      expect(nx * ax + ny * ay + nz * az).toBeGreaterThan(0);
    }

    // Visual plaza radius matches isOnRoad: inside TOWN_ROAD_RADIUS is Road,
    // and the off-pavement restaurant lot at (22, 22) (31 m from center) is Off-road.
    expect(isOnRoad(layout, town.center)).toBe(true);
    expect(isOnRoad(layout, town.restaurant.pos)).toBe(false);
    expect(TOWN_ROAD_RADIUS).toBe(22);
  });

  it('places Customers in Town houses and lone countryside farmhouses with 10-20 m Yards reachable On foot from the Road (ticket #46)', () => {
    for (const seed of [4601, 7777, 1337]) {
      const terrain = createTerrain(seed);
      const layout = generatePlanetLayout(seed, terrain);
      setTerrainPads(terrain, layout.pads);

      const townCustomers = layout.customers.filter((c) => c.location === 'town');
      const farmCustomers = layout.customers.filter((c) => c.location === 'farmhouse');
      expect(townCustomers.length).toBeGreaterThanOrEqual(TOWN_COUNT * 2);
      expect(farmCustomers.length).toBeGreaterThanOrEqual(5);
      expect(layout.farmhouses.length).toBe(farmCustomers.length);

      for (const customer of layout.customers) {
        expect(suburbanAssets.has(customer.houseAsset)).toBe(true);
        expect(characterAssets.has(customer.customerAsset)).toBe(true);
        const g2d = greatCircleDistance(customer.gatePos, customer.doorPos, PLANET_RADIUS);
        expect(g2d).toBeGreaterThanOrEqual(GATE_TO_DOOR_MIN);
        expect(g2d).toBeLessThanOrEqual(GATE_TO_DOOR_MAX);

        // Approach point sits on a Road (Town cross-street or inter-Town Road).
        expect(isOnRoad(layout, customer.roadApproachPos)).toBe(true);

        // Moving On foot from the Road passes through the gate and reaches the Drop-off zone.
        const intoGate = {
          x: -customer.forward.x,
          y: -customer.forward.y,
          z: -customer.forward.z,
        };
        const onFootPlayer = createPlayerOnSphere(customer.roadApproachPos, intoGate);
        let reachedDoor = false;
        for (let step = 0; step < 420; step++) {
          stepPlayerOnSphere(onFootPlayer, { moveX: 0, moveZ: 1 }, 1 / 60, intoGate, PLANET_RADIUS);
          resolvePlayerYardCollision(onFootPlayer, layout.customers, PLANET_RADIUS);
          if (isInDropOffZone(onFootPlayer.pos, customer, PLANET_RADIUS)) {
            reachedDoor = true;
            break;
          }
        }
        expect(reachedDoor).toBe(true);
      }

      // Farmhouses sit on flat terrain pads.
      for (const farm of layout.farmhouses) {
        expect(sampleTerrainHeight(terrain, farm.center)).toBeCloseTo(farm.padHeight, 4);
        expect(sampleTerrainHeight(terrain, farm.doorPos)).toBeCloseTo(farm.padHeight, 4);
      }

      // A Car driven from the Road into a Customer's gate is blocked (Town + Farmhouse).
      for (const sample of [townCustomers[0], farmCustomers[0]]) {
        const intoGate = { x: -sample.forward.x, y: -sample.forward.y, z: -sample.forward.z };
        const car = createCarOnSphere(sample.roadApproachPos, intoGate);
        for (let step = 0; step < 150; step++) {
          stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, 1 / 60, undefined, PLANET_RADIUS);
          resolveCarYardCollision(car, layout.customers, PLANET_RADIUS);
          expect(isInsideYard(sample, car.pos, PLANET_RADIUS)).toBe(false);
        }
      }
    }
  });
});
