// Logic layer: deterministic spherical Planet Generator for Towns, Roads, and
// Found Cars (ADR-0004, ticket #45). Pure, zero three.js dependencies.

import {
  PLANET_RADIUS,
  normalize,
  localFrame,
  moveOnSphere,
  advanceOnSphere,
  greatCircleDistance,
  tangentDirection,
  rotateInTangentPlane,
} from './sphere.js';
import { sampleTerrainHeight, sampleTerrainNormal, terrainSurfacePoint } from './terrain.js';
import { ARCHETYPE_ORDER } from './carModel.js';

export const TOWN_COUNT = 10;
export const TOWN_MIN_SPACING = 1100; // meters great-circle
export const TOWN_MAX_SPACING = 2400; // meters great-circle
export const TOWN_MIN_HOUSES = 20;
export const TOWN_MAX_HOUSES = 40;
export const TOWN_PAD_RADIUS = 105; // meters flat pad radius around Town center
export const TOWN_PAD_BLEND = 40; // meters smooth transition band outside pad
export const ROAD_WIDTH = 12; // meters total paved width
export const TOWN_ROAD_RADIUS = 38; // meters paved central plaza radius
export const ROAD_SURFACE_OFFSET = 0.14; // meters above terrain to avoid z-fighting

// Curated Kenney city-kit-suburban assets (all verified in asset-index.json).
export const TOWN_BUILDING_ASSETS = {
  houses: [
    'building-type-a',
    'building-type-b',
    'building-type-c',
    'building-type-d',
    'building-type-e',
    'building-type-f',
    'building-type-g',
    'building-type-h',
  ],
  restaurant: 'building-type-t',
  gunShop: 'building-type-k',
  garage: 'building-type-m',
  mechanic: 'building-type-n',
  trees: ['tree-large', 'tree-small'],
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Rotate vector `v` around unit `axis` by `angle` radians (Rodrigues).
 */
function rotateAroundAxis(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kxv = cross(axis, v);
  const kdv = dot(axis, v);
  return {
    x: v.x * c + kxv.x * s + axis.x * kdv * (1 - c),
    y: v.y * c + kxv.y * s + axis.y * kdv * (1 - c),
    z: v.z * c + kxv.z * s + axis.z * kdv * (1 - c),
  };
}

/**
 * Generate TOWN_COUNT evenly spaced Town centers on the unit sphere.
 * Town 0 (HQ) sits at the north pole `{ x: 0, y: 1, z: 0 }`; the remaining
 * Towns follow a Fibonacci sphere rotated onto Town 0, spun by a seeded yaw,
 * and given bounded tangent jitter so spacing stays inside bounds.
 */
function generateTownCenters(rand, count, radius) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const raw = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    raw.push(normalize({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r }));
  }

  // Rotate raw[0] onto north pole (0, 1, 0), then spin around Y by a seeded angle.
  const north = { x: 0, y: 1, z: 0 };
  const p0 = raw[0];
  const alignAxisRaw = cross(p0, north);
  const alignSin = Math.hypot(alignAxisRaw.x, alignAxisRaw.y, alignAxisRaw.z);
  const alignAxis = alignSin > 1e-9 ? normalize(alignAxisRaw) : { x: 1, y: 0, z: 0 };
  const alignAngle = Math.atan2(alignSin, dot(p0, north));
  const spinAngle = rand() * Math.PI * 2;

  const centers = raw.map((pt, idx) => {
    if (idx === 0) return { ...north };
    let rotated = rotateAroundAxis(pt, alignAxis, alignAngle);
    rotated = rotateAroundAxis(rotated, north, spinAngle);
    const u = normalize(rotated);
    // Bounded tangent jitter (+/-140 m) keeps every pair comfortably inside spacing bounds.
    const frame = localFrame(u);
    const jAngle = rand() * Math.PI * 2;
    const jDist = rand() * 140;
    const disp = {
      x: (frame.forward.x * Math.cos(jAngle) + frame.right.x * Math.sin(jAngle)) * jDist,
      y: (frame.forward.y * Math.cos(jAngle) + frame.right.y * Math.sin(jAngle)) * jDist,
      z: (frame.forward.z * Math.cos(jAngle) + frame.right.z * Math.sin(jAngle)) * jDist,
    };
    return moveOnSphere(u, disp, radius);
  });

  return centers;
}

/**
 * Place a building or prop in a Town's local ground frame at tangent offset `(x, z)`
 * meters (x along right, z along forward) with local yaw `localYaw` radians.
 */
function placeInTown(townCenter, townFrame, x, z, localYaw, radius) {
  const disp = {
    x: townFrame.right.x * x + townFrame.forward.x * z,
    y: townFrame.right.y * x + townFrame.forward.y * z,
    z: townFrame.right.z * x + townFrame.forward.z * z,
  };
  const facing = rotateInTangentPlane(townFrame.forward, townFrame.up, localYaw);
  const moved = advanceOnSphere(townCenter, disp, [facing], radius);
  return { pos: moved.pos, forward: moved.vectors[0] };
}

function shuffleInPlace(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildTown(index, center, terrain, rand, radius) {
  const baseFrame = localFrame(center);
  const yaw = index === 0 ? 0 : rand() * Math.PI * 2;
  const townForward = rotateInTangentPlane(baseFrame.forward, baseFrame.up, yaw);
  const frame = localFrame(center, townForward);
  const padHeight = sampleTerrainHeight(terrain, center);

  // Central landmark quartet around the cross-street plaza (40 m apart, 28 m from center).
  const restaurantPose = placeInTown(center, frame, 20, 20, Math.PI, radius);
  const gunShopPose = placeInTown(center, frame, -20, 20, Math.PI, radius);
  const garagePose = placeInTown(center, frame, 20, -20, 0, radius);
  const mechanicPose = placeInTown(center, frame, -20, -20, 0, radius);

  const restaurant = {
    kind: 'restaurant',
    asset: TOWN_BUILDING_ASSETS.restaurant,
    isHQ: index === 0,
    ...restaurantPose,
  };
  const shops = [
    { kind: 'gun-shop', asset: TOWN_BUILDING_ASSETS.gunShop, ...gunShopPose },
    { kind: 'garage', asset: TOWN_BUILDING_ASSETS.garage, ...garagePose },
    { kind: 'mechanic', asset: TOWN_BUILDING_ASSETS.mechanic, ...mechanicPose },
  ];

  // Suburban grid lots outside the central cross-streets (|x| >= 20, |z| >= 20, 18 m spacing).
  const coords = [-74, -56, -38, -20, 20, 38, 56, 74];
  const candidateLots = [];
  for (const x of coords) {
    for (const z of coords) {
      if (Math.abs(x) === 20 && Math.abs(z) === 20) continue; // reserved for Restaurant + Shops
      if (Math.hypot(x, z) > TOWN_PAD_RADIUS - 12) continue;
      candidateLots.push({ x, z });
    }
  }
  shuffleInPlace(candidateLots, rand);

  const houseCount = TOWN_MIN_HOUSES + Math.floor(rand() * (TOWN_MAX_HOUSES - TOWN_MIN_HOUSES + 1));
  const houses = [];
  for (let i = 0; i < houseCount; i++) {
    const lot = candidateLots[i];
    // Face the nearer main cross-street.
    let lotYaw;
    if (Math.abs(lot.z) <= Math.abs(lot.x)) {
      lotYaw = lot.x > 0 ? Math.PI / 2 : -Math.PI / 2;
    } else {
      lotYaw = lot.z > 0 ? Math.PI : 0;
    }
    const asset = TOWN_BUILDING_ASSETS.houses[Math.floor(rand() * TOWN_BUILDING_ASSETS.houses.length)];
    const pose = placeInTown(center, frame, lot.x, lot.z, lotYaw, radius);
    houses.push({ kind: 'house', asset, ...pose });
  }

  // Place suburban trees on remaining lots (up to 12 per Town) for toy-box greenery.
  const trees = [];
  const treeLimit = Math.min(12, candidateLots.length - houseCount);
  for (let i = 0; i < treeLimit; i++) {
    const lot = candidateLots[houseCount + i];
    const asset = TOWN_BUILDING_ASSETS.trees[Math.floor(rand() * TOWN_BUILDING_ASSETS.trees.length)];
    const pose = placeInTown(center, frame, lot.x, lot.z, rand() * Math.PI * 2, radius);
    trees.push({ kind: 'tree', asset, ...pose });
  }

  return {
    id: `town-${index}`,
    index,
    isHQ: index === 0,
    center,
    forward: frame.forward,
    padRadius: TOWN_PAD_RADIUS,
    blendRadius: TOWN_PAD_RADIUS + TOWN_PAD_BLEND,
    padHeight,
    restaurant,
    shops,
    houses,
    trees,
  };
}

/**
 * Connect each Town to its 2 or 3 nearest neighbours and ensure the Road graph
 * is a single connected component.
 */
function buildRoadGraph(towns, rand, radius) {
  const n = towns.length;
  const edgeMap = new Map();
  const adj = Array.from({ length: n }, () => new Set());

  function addEdge(a, b) {
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    const key = `${from}-${to}`;
    if (edgeMap.has(key)) return;
    const startPos = towns[from].center;
    const endPos = towns[to].center;
    const length = greatCircleDistance(startPos, endPos, radius);
    edgeMap.set(key, {
      id: `road-${from}-${to}`,
      from,
      to,
      startPos,
      endPos,
      length,
      width: ROAD_WIDTH,
    });
    adj[from].add(to);
    adj[to].add(from);
  }

  for (let i = 0; i < n; i++) {
    const sorted = towns
      .map((t, j) => ({ j, d: greatCircleDistance(towns[i].center, t.center, radius) }))
      .filter((e) => e.j !== i)
      .sort((a, b) => a.d - b.d);
    const targetLinks = rand() < 0.5 ? 2 : 3;
    for (let k = 0; k < Math.min(targetLinks, sorted.length); k++) {
      addEdge(i, sorted[k].j);
    }
  }

  // Guarantee single connected component by bridging any disconnected cluster via its shortest edge.
  while (true) {
    const visited = new Set([0]);
    const q = [0];
    while (q.length > 0) {
      const cur = q.shift();
      for (const nxt of adj[cur]) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          q.push(nxt);
        }
      }
    }
    if (visited.size === n) break;
    let bestA = -1;
    let bestB = -1;
    let bestD = Infinity;
    for (const a of visited) {
      for (let b = 0; b < n; b++) {
        if (visited.has(b)) continue;
        const d = greatCircleDistance(towns[a].center, towns[b].center, radius);
        if (d < bestD) {
          bestD = d;
          bestA = a;
          bestB = b;
        }
      }
    }
    if (bestA >= 0 && bestB >= 0) addEdge(bestA, bestB);
    else break;
  }

  return Array.from(edgeMap.values());
}

/**
 * Place Found Cars in Towns and along Roads with random archetypes.
 */
function buildFoundCars(towns, roads, rand, radius) {
  const foundCars = [];
  let nextId = 0;

  function pickArchetype() {
    return ARCHETYPE_ORDER[Math.floor(rand() * ARCHETYPE_ORDER.length)];
  }

  // 1-2 Found Cars parked on the streets of every Town (clear of spawn and buildings).
  // Town 0 always gets a Found Car right along the main street near spawn for easy access.
  const townSpots = [
    { x: 10, z: 22, yaw: 0 },
    { x: -10, z: -26, yaw: Math.PI },
  ];
  for (const town of towns) {
    const frame = localFrame(town.center, town.forward);
    const count = town.index === 0 ? 2 : (rand() < 0.5 ? 1 : 2);
    for (let i = 0; i < count; i++) {
      const spot = townSpots[i];
      const pose = placeInTown(town.center, frame, spot.x, spot.z, spot.yaw, radius);
      foundCars.push({
        id: `found-car-${nextId++}`,
        archetype: pickArchetype(),
        location: 'town',
        townId: town.id,
        ...pose,
      });
    }
  }

  // 1-2 Found Cars pulled onto the shoulder along every inter-Town Road.
  for (const road of roads) {
    const dir = tangentDirection(road.startPos, road.endPos);
    if (!dir) continue;
    const count = rand() < 0.45 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? (0.35 + rand() * 0.3) : (i === 0 ? 0.3 + rand() * 0.12 : 0.58 + rand() * 0.12);
      const distAlong = road.length * frac;
      const along = advanceOnSphere(
        road.startPos,
        { x: dir.x * distAlong, y: dir.y * distAlong, z: dir.z * distAlong },
        [dir],
        radius,
      );
      const rFrame = localFrame(along.pos, along.vectors[0]);
      const shoulderSign = rand() < 0.5 ? 1 : -1;
      const shoulder = ROAD_WIDTH * 0.5 + 2.5;
      const parked = advanceOnSphere(
        along.pos,
        {
          x: rFrame.right.x * shoulder * shoulderSign,
          y: rFrame.right.y * shoulder * shoulderSign,
          z: rFrame.right.z * shoulder * shoulderSign,
        },
        [rFrame.forward],
        radius,
      );
      foundCars.push({
        id: `found-car-${nextId++}`,
        archetype: pickArchetype(),
        location: 'road',
        roadId: road.id,
        pos: parked.pos,
        forward: parked.vectors[0],
      });
    }
  }

  return foundCars;
}

/**
 * Generate the deterministic Planet layout from a Seed: Towns, flattened pads,
 * Roads joining nearest neighbours, and Found Cars.
 * @param {number} seed
 * @param {ReturnType<import('./terrain.js').createTerrain>} terrain
 * @param {number} [radius]
 */
export function generatePlanetLayout(seed, terrain, radius = PLANET_RADIUS) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  const rand = mulberry32(normalizedSeed ^ 0x51f2a7c3);

  const centers = generateTownCenters(rand, TOWN_COUNT, radius);
  const towns = centers.map((c, idx) => buildTown(idx, c, terrain, rand, radius));
  const pads = towns.map((t) => ({
    center: t.center,
    radius: t.padRadius,
    blendRadius: t.blendRadius,
    height: t.padHeight,
  }));
  const roads = buildRoadGraph(towns, rand, radius);
  const foundCars = buildFoundCars(towns, roads, rand, radius);

  return {
    seed: normalizedSeed,
    radius,
    towns,
    roads,
    pads,
    foundCars,
  };
}

/**
 * Shortest great-circle surface distance in meters from unit `pos` to the
 * great-circle Road arc between `startPos` and `endPos`.
 */
export function distanceToRoadSegment(pos, startPos, endPos, radius = PLANET_RADIUS) {
  const u = normalize(pos);
  const a = normalize(startPos);
  const b = normalize(endPos);
  const nRaw = cross(a, b);
  const nLen = Math.hypot(nRaw.x, nRaw.y, nRaw.z);
  if (nLen < 1e-9) return greatCircleDistance(u, a, radius);
  const n = { x: nRaw.x / nLen, y: nRaw.y / nLen, z: nRaw.z / nLen };
  const tA = cross(n, a);
  const tB = cross(b, n);
  if (dot(u, tA) >= 0 && dot(u, tB) >= 0) {
    return Math.asin(Math.min(1, Math.abs(dot(u, n)))) * radius;
  }
  return Math.min(greatCircleDistance(u, a, radius), greatCircleDistance(u, b, radius));
}

/**
 * Return true when `pos` lies on a paved inter-Town Road or a Town's paved
 * plaza / main cross-streets.
 * @param {ReturnType<typeof generatePlanetLayout>} layout
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [radius]
 */
export function isOnRoad(layout, pos, radius = layout.radius ?? PLANET_RADIUS) {
  const u = normalize(pos);
  const halfWidth = ROAD_WIDTH * 0.5;

  // Check Town plazas and main cross-streets first.
  for (let i = 0; i < layout.towns.length; i++) {
    const t = layout.towns[i];
    const dist = greatCircleDistance(u, t.center, radius);
    if (dist <= TOWN_ROAD_RADIUS) return true;
    if (dist <= t.padRadius) {
      const frame = localFrame(t.center, t.forward);
      const dx = dot(u, frame.right) * radius;
      const dz = dot(u, frame.forward) * radius;
      if (Math.abs(dx) <= halfWidth || Math.abs(dz) <= halfWidth) return true;
    }
  }

  // Check inter-Town Roads.
  for (let i = 0; i < layout.roads.length; i++) {
    const r = layout.roads[i];
    if (distanceToRoadSegment(u, r.startPos, r.endPos, radius) <= (r.width ?? ROAD_WIDTH) * 0.5) {
      return true;
    }
  }
  return false;
}

/**
 * Build pure typed-array ribbon geometry for one inter-Town Road hugging the
 * hilly terrain surface. Used by the render shell so each visible Road draws
 * in one draw call.
 * @param {ReturnType<import('./terrain.js').createTerrain>} terrain
 * @param {{ startPos: { x: number, y: number, z: number }, endPos: { x: number, y: number, z: number }, length: number, width?: number }} road
 * @param {{ stepMeters?: number, surfaceOffset?: number }} [opts]
 */
export function buildRoadRibbonData(terrain, road, opts = {}) {
  const radius = terrain.radius;
  const stepMeters = opts.stepMeters ?? 14;
  const surfaceOffset = opts.surfaceOffset ?? ROAD_SURFACE_OFFSET;
  const halfW = (road.width ?? ROAD_WIDTH) * 0.5;
  const dir = tangentDirection(road.startPos, road.endPos);
  if (!dir || road.length <= 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      indices: new Uint16Array(0),
    };
  }

  const steps = Math.max(2, Math.ceil(road.length / stepMeters));
  const vertCount = (steps + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint16Array(steps * 6);

  for (let i = 0; i <= steps; i++) {
    const dist = (road.length * i) / steps;
    const along = advanceOnSphere(
      road.startPos,
      { x: dir.x * dist, y: dir.y * dist, z: dir.z * dist },
      [dir],
      radius,
    );
    const frame = localFrame(along.pos, along.vectors[0]);
    const leftPos = moveOnSphere(
      along.pos,
      { x: -frame.right.x * halfW, y: -frame.right.y * halfW, z: -frame.right.z * halfW },
      radius,
    );
    const rightPos = moveOnSphere(
      along.pos,
      { x: frame.right.x * halfW, y: frame.right.y * halfW, z: frame.right.z * halfW },
      radius,
    );
    const leftPt = terrainSurfacePoint(terrain, leftPos, surfaceOffset);
    const rightPt = terrainSurfacePoint(terrain, rightPos, surfaceOffset);
    const leftN = sampleTerrainNormal(terrain, leftPos);
    const rightN = sampleTerrainNormal(terrain, rightPos);

    const vi = i * 6;
    positions[vi] = leftPt.x;
    positions[vi + 1] = leftPt.y;
    positions[vi + 2] = leftPt.z;
    positions[vi + 3] = rightPt.x;
    positions[vi + 4] = rightPt.y;
    positions[vi + 5] = rightPt.z;

    normals[vi] = leftN.x;
    normals[vi + 1] = leftN.y;
    normals[vi + 2] = leftN.z;
    normals[vi + 3] = rightN.x;
    normals[vi + 4] = rightN.y;
    normals[vi + 5] = rightN.z;

    const ui = i * 4;
    const vCoord = dist / 12;
    uvs[ui] = 0;
    uvs[ui + 1] = vCoord;
    uvs[ui + 2] = 1;
    uvs[ui + 3] = vCoord;
  }

  let ii = 0;
  for (let i = 0; i < steps; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // Outward CCW winding when viewed from outside the sphere.
    indices[ii++] = a;
    indices[ii++] = d;
    indices[ii++] = c;
    indices[ii++] = a;
    indices[ii++] = b;
    indices[ii++] = d;
  }

  return { positions, normals, uvs, indices };
}
