// Logic layer: deterministic spherical Planet Generator for Towns, Roads, and
// Found Cars (ADR-0004, ticket #45). Pure, zero three.js dependencies.

import {
  PLANET_RADIUS,
  dot,
  cross,
  normalize,
  localFrame,
  moveOnSphere,
  advanceOnSphere,
  greatCircleDistance,
  withinChordDistance,
  tangentDirection,
  rotateInTangentPlane,
} from './sphere.js';
import { mulberry32, sampleTerrainHeight, sampleTerrainNormal, terrainSurfacePoint } from './terrain.js';
import { DEFAULT_UNLOCKED_ARCHETYPES, SPECIALTY_ARCHETYPES } from './carModel.js';
import {
  createYardSpec,
  overlapsYardFootprint,
} from './yard.js';
import {
  BREAKABLE_PROP_ASSETS,
  BREAKABLE_PROP_SPECS,
} from './breakables.js';
import { buildWorldHazards } from './hazards.js';
import { GUN_CATALOG, DEFAULT_GUN_ID } from './shop.js';
import { BIOME_IDS } from '../assets/biomeAssets.js';
import { FOUND_GUN_PEDESTAL_ASSET } from './foundGuns.js';
import { getBiomeIdentity, sampleBiome } from './biomes.js';

export const TOWN_COUNT = 10;
export const TOWN_MIN_SPACING = 1100; // meters great-circle
export const TOWN_MAX_SPACING = 2400; // meters great-circle
export const TOWN_MIN_HOUSES = 20;
export const TOWN_MAX_HOUSES = 40;
export const TOWN_MIN_CUSTOMERS = 3;
export const TOWN_MAX_CUSTOMERS = 5;
export const TOWN_PAD_RADIUS = 105; // meters flat pad radius around Town center
export const TOWN_PAD_BLEND = 40; // meters smooth transition band outside pad
export const FARMHOUSE_PAD_RADIUS = 26; // meters flat pad radius under lone farmhouses
export const FARMHOUSE_PAD_BLEND = 14; // meters smooth transition band outside farmhouse pad
export const ROAD_WIDTH = 12; // meters total paved width
export const TOWN_ROAD_RADIUS = 22; // meters paved central plaza radius (matches visual plaza)
export const TOWN_STREET_HALF_LEN = TOWN_PAD_RADIUS * 0.95; // meters cross-street reach from center
export const ROAD_SURFACE_OFFSET = 0.14; // meters above terrain to avoid z-fighting
export const ROAD_BUILDING_CLEARANCE = ROAD_WIDTH * 0.5 + 11; // meters from road centerline to building center (clears 9.5 m half-diag buildings)
export const ROAD_SHOULDER_MIN_SPACING = 14; // meters minimum spacing along inter-Town Road shoulders
export const ROAD_SHOULDER_MAX_SPACING = 24; // meters maximum spacing along inter-Town Road shoulders
export const RESTAURANT_PICKUP_OFFSET = 10; // meters in front of Restaurant entrance
export const RESTAURANT_PICKUP_RADIUS = 7.5; // meters drive-through pickup zone radius
export const STORY2_DECK_HEIGHT = 5.6; // meters above ground (lookdev Story 2 expressway)
export const STORY2_DECK_WIDTH = 6.4; // meters expressway deck width
export const STORY2_DECK_LENGTH = 52.0; // meters expressway span length
export const STORY3_ROOFTOP_HEIGHT = 8.6; // meters Story 3 building-d rooftop pad

export const SHOP_FRONT_SPECS = Object.freeze({
  'gun-shop': Object.freeze({
    style: 'gun-shop',
    label: 'BLASTER ARMORY',
    accentColor: 0xff6b4a,
    trimColor: 0xffb703,
    signAsset: 'blaster-e',
    signHeight: 1.1,
    facadeAsset: 'billboardLow',
  }),
  garage: Object.freeze({
    style: 'garage',
    label: 'ORBIT GARAGE',
    accentColor: 0x38bdf8,
    trimColor: 0xfef08a,
    signAsset: 'flagCheckers',
    signHeight: 3.0,
    facadeAsset: 'gate-finish',
  }),
  mechanic: Object.freeze({
    style: 'mechanic',
    label: 'PIT MECHANIC',
    accentColor: 0x3ddc84,
    trimColor: 0xffd23f,
    signAsset: 'bannerTowerGreen',
    signHeight: 3.2,
    facadeAsset: 'item-cone',
  }),
});

// Curated Kenney assets (all verified in asset-index.json).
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
  // Holiday Kit ships only modular cabin wall/roof tiles (no whole-building GLB);
  // farmhouses use distinct single-mesh cottage variants from city-kit-suburban
  // to stay within the mobile instanced draw-call budget.
  farmhouses: [
    'building-type-i',
    'building-type-j',
    'building-type-l',
    'building-type-q',
    'building-type-r',
  ],
  restaurant: 'building-type-t',
  gunShop: 'building-type-k',
  garage: 'building-type-m',
  mechanic: 'building-type-n',
  trees: ['tree-large', 'tree-small'],
  fence: 'fence',
  path: 'path-long',
  customers: [
    'character-b',
    'character-c',
    'character-d',
    'character-e',
    'character-f',
  ],
};

// Curated neutral countryside assets (all verified in asset-index.json).
// Excludes all holiday/Christmas/snow models and jump ramps (ticket #80).
// Every asset key appears as a literal quoted string for scripts/build-standalone.mjs.
export const COUNTRYSIDE_PROP_ASSETS = {
  groves: [
    'tree-large',
    'tree-small',
    'tree',
    'tree-pine',
    'treeLarge',
    'treeSmall',
  ],
  rocks: [
    'rocks-large',
    'rocks-medium',
    'rocks-small',
  ],
  landmarks: [
    'billboard',
    'billboardLow',
    'tent',
    'tentClosed',
    'lightPostLarge',
    'lightPostModern',
    'bench',
    'bench-short',
    'pitsOffice',
  ],
};

const COUNTRYSIDE_PROP_SPECS = {
  'tree-large': { kind: 'tree', radius: 0.9, solid: true, scale: 1 },
  'tree-small': { kind: 'tree', radius: 0.7, solid: true, scale: 1 },
  'tree': { kind: 'tree', radius: 0.85, solid: true, scale: 1 },
  'tree-pine': { kind: 'tree', radius: 0.85, solid: true, scale: 1 },
  'treeLarge': { kind: 'tree', radius: 1.0, solid: true, scale: 1 },
  'treeSmall': { kind: 'tree', radius: 0.8, solid: true, scale: 1 },
  'rocks-large': { kind: 'rock', radius: 2.2, solid: true, scale: 1.9 },
  'rocks-medium': { kind: 'rock', radius: 1.6, solid: true, scale: 1.7 },
  'rocks-small': { kind: 'rock', radius: 1.2, solid: true, scale: 1.5 },
  'billboard': { kind: 'structure', radius: 2.4, solid: true, scale: 0.75 },
  'billboardLow': { kind: 'structure', radius: 2.2, solid: true, scale: 0.75 },
  'tent': { kind: 'structure', radius: 2.8, solid: true, scale: 0.65 },
  'tentClosed': { kind: 'structure', radius: 2.8, solid: true, scale: 0.65 },
  'pitsOffice': { kind: 'structure', radius: 3.0, solid: true, scale: 0.65 },
  'lightPostLarge': { kind: 'structure', radius: 0.6, solid: true, scale: 0.85 },
  'lightPostModern': { kind: 'structure', radius: 0.5, solid: true, scale: 0.85 },
  'bench': { kind: 'bench', radius: 0.8, solid: false, scale: 1.1 },
  'bench-short': { kind: 'bench', radius: 0.7, solid: false, scale: 1.1 },
};

const COUNTRYSIDE_SEED_SALT = 0x6b43a9d1;
const BREAKABLES_SEED_SALT = 0x7c29f15b;
const FOUND_GUN_SEED_SALT = 0x3a91e5c7;
const ROAD_SHOULDER_SEED_SALT = 0x91e4c2a3;
const TOWN_DRESSING_SEED_SALT = 0x5c81a4f7;
const VERTICAL_LANDMARK_SEED_SALT = 0x4e7b1c93;
const BIOME_LANDMARK_SEED_SALT = 0x8d3a6f21;
const COUNTRYSIDE_ROAD_MARGIN = 3.5; // meters beyond ROAD_WIDTH/2 + prop.radius
const COUNTRYSIDE_TOWN_MARGIN = 14; // meters beyond town.padRadius + prop.radius
const COUNTRYSIDE_FARM_MARGIN = 14; // meters beyond farm.padRadius + prop.radius
const COUNTRYSIDE_FOUND_CAR_MARGIN = 10; // meters beyond prop.radius
const COUNTRYSIDE_CLUSTER_LANE_GAP = 22; // meters clear driving lane between clusters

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

function minDistToRoads(pos, roads, radius) {
  let best = Infinity;
  for (let i = 0; i < roads.length; i++) {
    const d = distanceToRoadSegment(pos, roads[i].startPos, roads[i].endPos, radius);
    if (d < best) best = d;
  }
  return best;
}

function sampleYardCenterBiome(seed, gatePos, gateForward, gateToDoor, radius) {
  const halfDepth = (gateToDoor + 1.5) * 0.5;
  const gFrame = localFrame(gatePos, gateForward);
  const moved = advanceOnSphere(
    gFrame.up,
    {
      x: -gFrame.forward.x * halfDepth,
      y: -gFrame.forward.y * halfDepth,
      z: -gFrame.forward.z * halfDepth,
    },
    [gFrame.forward],
    radius,
  );
  return sampleBiome(seed, moved.pos).primary;
}

function buildTown(index, center, incidentRoads, terrain, rand, radius, seed = 0) {
  const baseFrame = localFrame(center);
  const baseYaw = index === 0 ? 0 : rand() * Math.PI * 2;
  const padHeight = sampleTerrainHeight(terrain, center);
  const biome = sampleBiome(seed, center).primary;
  const biomeIdentity = getBiomeIdentity(biome);

  // Pick a yaw (starting at baseYaw) whose 4 central landmarks stay clear of
  // every incoming inter-Town Road.
  const landmarkOffsets = [
    { x: 22, z: 22, yaw: Math.PI },
    { x: -22, z: 22, yaw: Math.PI },
    { x: 22, z: -22, yaw: 0 },
    { x: -22, z: -22, yaw: 0 },
  ];
  let bestYaw = baseYaw;
  let bestClearance = -1;
  const candidateSteps = 36;
  for (let s = 0; s < candidateSteps; s++) {
    const tryYaw = baseYaw + (s * Math.PI) / (2 * candidateSteps);
    const tryForward = rotateInTangentPlane(baseFrame.forward, baseFrame.up, tryYaw);
    const tryFrame = localFrame(center, tryForward);
    let minClear = Infinity;
    for (const lm of landmarkOffsets) {
      const pose = placeInTown(center, tryFrame, lm.x, lm.z, lm.yaw, radius);
      const d = minDistToRoads(pose.pos, incidentRoads, radius);
      if (d < minClear) minClear = d;
    }
    if (minClear >= ROAD_BUILDING_CLEARANCE) {
      bestYaw = tryYaw;
      bestClearance = minClear;
      break;
    }
    if (minClear > bestClearance) {
      bestClearance = minClear;
      bestYaw = tryYaw;
    }
  }

  const townForward = rotateInTangentPlane(baseFrame.forward, baseFrame.up, bestYaw);
  const frame = localFrame(center, townForward);

  // Place each central landmark at its default corner, nudging outward inside its
  // quadrant if an incident inter-Town Road still intrudes within ROAD_BUILDING_CLEARANCE.
  const placedLandmarkPoses = [];
  const resolveLandmarkPose = (lm) => {
    const defaultPose = {
      ...placeInTown(center, frame, lm.x, lm.z, lm.yaw, radius),
      localX: lm.x,
      localZ: lm.z,
    };
    if (minDistToRoads(defaultPose.pos, incidentRoads, radius) >= ROAD_BUILDING_CLEARANCE) {
      placedLandmarkPoses.push(defaultPose);
      return defaultPose;
    }
    const sx = Math.sign(lm.x);
    const sz = Math.sign(lm.z);
    let bestPose = defaultPose;
    let bestDist = minDistToRoads(defaultPose.pos, incidentRoads, radius);
    let bestShift = Infinity;
    for (let dx = 0; dx <= 44; dx += 4) {
      for (let dz = 0; dz <= 44; dz += 4) {
        if (dx === 0 && dz === 0) continue;
        const cx = lm.x + sx * dx;
        const cz = lm.z + sz * dz;
        if (Math.hypot(cx, cz) > TOWN_PAD_RADIUS - 14) continue;
        const cand = {
          ...placeInTown(center, frame, cx, cz, lm.yaw, radius),
          localX: cx,
          localZ: cz,
        };
        const roadDist = minDistToRoads(cand.pos, incidentRoads, radius);
        let overlapsPlaced = false;
        for (const prev of placedLandmarkPoses) {
          if (greatCircleDistance(cand.pos, prev.pos, radius) < 18) {
            overlapsPlaced = true;
            break;
          }
        }
        if (overlapsPlaced) continue;
        const shift = Math.hypot(dx, dz);
        if (roadDist >= ROAD_BUILDING_CLEARANCE) {
          if (bestDist < ROAD_BUILDING_CLEARANCE || shift < bestShift) {
            bestPose = cand;
            bestDist = roadDist;
            bestShift = shift;
          }
        } else if (bestDist < ROAD_BUILDING_CLEARANCE && roadDist > bestDist) {
          bestPose = cand;
          bestDist = roadDist;
        }
      }
    }
    placedLandmarkPoses.push(bestPose);
    return bestPose;
  };

  // Central landmark quartet around the cross-street plaza (clear of incoming Roads).
  const restaurantPose = resolveLandmarkPose(landmarkOffsets[0]);
  const gunShopPose = resolveLandmarkPose(landmarkOffsets[1]);
  const garagePose = resolveLandmarkPose(landmarkOffsets[2]);
  const mechanicPose = resolveLandmarkPose(landmarkOffsets[3]);

  const townId = `town-${index}`;
  const pickupPos = moveOnSphere(
    restaurantPose.pos,
    {
      x: restaurantPose.forward.x * RESTAURANT_PICKUP_OFFSET,
      y: restaurantPose.forward.y * RESTAURANT_PICKUP_OFFSET,
      z: restaurantPose.forward.z * RESTAURANT_PICKUP_OFFSET,
    },
    radius,
  );
  const restaurant = {
    id: `restaurant-${townId}`,
    townId,
    biome,
    kind: 'restaurant',
    asset: TOWN_BUILDING_ASSETS.restaurant,
    isHQ: index === 0,
    ...restaurantPose,
    pickupPos,
    pickupRadius: RESTAURANT_PICKUP_RADIUS,
    rooftopSign: {
      asset: index === 0 ? 'pizza' : biomeIdentity.restaurantSignAsset,
      targetMaxDim: 3.4,
      heightOffset: 10.2,
      spinSpeed: 0.75,
      tiltX: 0.32,
      isHQ: index === 0,
    },
    marquee: {
      text: index === 0 ? 'ORBIT EATS HQ' : biomeIdentity.restaurantMarquee,
      isHQ: index === 0,
    },
  };
  const shops = [
    { kind: 'gun-shop', asset: TOWN_BUILDING_ASSETS.gunShop, shopFront: SHOP_FRONT_SPECS['gun-shop'], ...gunShopPose },
    { kind: 'garage', asset: TOWN_BUILDING_ASSETS.garage, shopFront: SHOP_FRONT_SPECS.garage, ...garagePose },
    { kind: 'mechanic', asset: TOWN_BUILDING_ASSETS.mechanic, shopFront: SHOP_FRONT_SPECS.mechanic, ...mechanicPose },
  ];
  const landmarks = [restaurant, ...shops];

  // Customer houses with fenced Yards fronting directly onto the Town cross-streets.
  // Gates sit 7 m from street centerline (1 m off pavement); doors stand 11-14 m inside.
  const customerSlots = [
    { gateX: 7, gateZ: 46, yaw: Math.PI / 2 },
    { gateX: -7, gateZ: 46, yaw: -Math.PI / 2 },
    { gateX: 7, gateZ: -46, yaw: Math.PI / 2 },
    { gateX: -7, gateZ: -46, yaw: -Math.PI / 2 },
    { gateX: 7, gateZ: 70, yaw: Math.PI / 2 },
    { gateX: -7, gateZ: 70, yaw: -Math.PI / 2 },
    { gateX: 7, gateZ: -70, yaw: Math.PI / 2 },
    { gateX: -7, gateZ: -70, yaw: -Math.PI / 2 },
    { gateX: 46, gateZ: 7, yaw: Math.PI },
    { gateX: 46, gateZ: -7, yaw: 0 },
    { gateX: -46, gateZ: 7, yaw: Math.PI },
    { gateX: -46, gateZ: -7, yaw: 0 },
    { gateX: 70, gateZ: 7, yaw: Math.PI },
    { gateX: 70, gateZ: -7, yaw: 0 },
    { gateX: -70, gateZ: 7, yaw: Math.PI },
    { gateX: -70, gateZ: -7, yaw: 0 },
  ];
  // In HQ (Town 0), prefer the first front-street slots near the start so a
  // Customer Yard is immediately visible ahead along the main street.
  const orderedSlots = index === 0
    ? [customerSlots[0], customerSlots[1], ...shuffleInPlace(customerSlots.slice(2), rand)]
    : shuffleInPlace(customerSlots.slice(), rand);

  const desiredCustomers = TOWN_MIN_CUSTOMERS + Math.floor(rand() * (TOWN_MAX_CUSTOMERS - TOWN_MIN_CUSTOMERS + 1));
  const customers = [];
  const houses = [];
  for (const slot of orderedSlots) {
    if (customers.length >= desiredCustomers) break;
    const gatePose = placeInTown(center, frame, slot.gateX, slot.gateZ, slot.yaw, radius);
    const gateToDoor = 11.5 + Math.floor(rand() * 5) * 0.5; // 11.5 - 13.5 m (strictly inside 10-20 m)
    const houseAsset = TOWN_BUILDING_ASSETS.houses[Math.floor(rand() * TOWN_BUILDING_ASSETS.houses.length)];
    const customerAsset = TOWN_BUILDING_ASSETS.customers[Math.floor(rand() * TOWN_BUILDING_ASSETS.customers.length)];
    const yardBiome = sampleYardCenterBiome(seed, gatePose.pos, gatePose.forward, gateToDoor, radius);
    const yard = createYardSpec({
      id: `customer-${townId}-${customers.length}`,
      location: 'town',
      townId,
      biome: yardBiome,
      gatePos: gatePose.pos,
      gateForward: gatePose.forward,
      gateToDoor,
      houseAsset,
      customerAsset,
      radius,
    });
    // Keep Yard, house, and gate clear of incoming inter-Town Roads, pad edge, landmarks, and other Yards.
    if (greatCircleDistance(center, yard.housePos, radius) > TOWN_PAD_RADIUS - 8) continue;
    if (minDistToRoads(yard.housePos, incidentRoads, radius) < ROAD_BUILDING_CLEARANCE) continue;
    if (minDistToRoads(yard.center, incidentRoads, radius) < ROAD_BUILDING_CLEARANCE) continue;
    if (minDistToRoads(yard.gatePos, incidentRoads, radius) < ROAD_WIDTH * 0.5 + 1.5) continue;
    let overlaps = false;
    for (const lm of landmarks) {
      if (overlapsYardFootprint(yard, lm.pos, 7, radius)) { overlaps = true; break; }
    }
    if (overlaps) continue;
    for (const prev of customers) {
      if (greatCircleDistance(prev.center, yard.center, radius) < 22) { overlaps = true; break; }
      if (greatCircleDistance(prev.housePos, yard.housePos, radius) < 16) { overlaps = true; break; }
    }
    if (overlaps) continue;
    customers.push(yard);
    houses.push({
      kind: 'house',
      isCustomer: true,
      customerId: yard.id,
      asset: yard.houseAsset,
      pos: yard.housePos,
      forward: yard.houseForward,
    });
  }

  // Suburban grid lots outside the central cross-streets, clear of incoming Roads and Customer Yards.
  const coords = [-82, -66, -50, -34, -18, 18, 34, 50, 66, 82];
  const candidateLots = [];
  for (const x of coords) {
    for (const z of coords) {
      if (Math.abs(x) === 18 && Math.abs(z) === 18) continue; // reserved for Restaurant + Shops
      if (Math.hypot(x, z) > TOWN_PAD_RADIUS - 10) continue;
      const probe = placeInTown(center, frame, x, z, 0, radius);
      if (minDistToRoads(probe.pos, incidentRoads, radius) < ROAD_BUILDING_CLEARANCE) continue;
      let hitsLandmark = false;
      for (const lm of landmarks) {
        if (greatCircleDistance(probe.pos, lm.pos, radius) < 15) { hitsLandmark = true; break; }
      }
      if (hitsLandmark) continue;
      let hitsYard = false;
      for (const cy of customers) {
        if (overlapsYardFootprint(cy, probe.pos, 7.5, radius)) { hitsYard = true; break; }
      }
      if (hitsYard) continue;
      candidateLots.push({ x, z });
    }
  }
  shuffleInPlace(candidateLots, rand);

  const desiredHouses = TOWN_MIN_HOUSES + Math.floor(rand() * (TOWN_MAX_HOUSES - TOWN_MIN_HOUSES + 1));
  const extraHouses = Math.min(Math.max(0, desiredHouses - houses.length), candidateLots.length);
  for (let i = 0; i < extraHouses; i++) {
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
    houses.push({ kind: 'house', isCustomer: false, asset, ...pose });
  }

  // Place suburban trees on remaining clear lots (up to 12 per Town).
  const trees = [];
  const treeLimit = Math.min(12, Math.max(0, candidateLots.length - extraHouses));
  for (let i = 0; i < treeLimit; i++) {
    const lot = candidateLots[extraHouses + i];
    const asset = TOWN_BUILDING_ASSETS.trees[Math.floor(rand() * TOWN_BUILDING_ASSETS.trees.length)];
    const pose = placeInTown(center, frame, lot.x, lot.z, rand() * Math.PI * 2, radius);
    trees.push({ kind: 'tree', asset, ...pose });
  }

  return {
    id: townId,
    index,
    isHQ: index === 0,
    biome,
    center,
    forward: frame.forward,
    padRadius: TOWN_PAD_RADIUS,
    blendRadius: TOWN_PAD_RADIUS + TOWN_PAD_BLEND,
    padHeight,
    restaurant,
    shops,
    houses,
    customers,
    trees,
  };
}

/**
 * Connect each Town to its 2 or 3 nearest neighbours and ensure the Road graph
 * is a single connected component.
 */
function buildRoadGraph(centers, rand, radius) {
  const n = centers.length;
  const edgeMap = new Map();
  const adj = Array.from({ length: n }, () => new Set());

  function addEdge(a, b) {
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    const key = `${from}-${to}`;
    if (edgeMap.has(key)) return;
    const startPos = centers[from];
    const endPos = centers[to];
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
    const sorted = centers
      .map((c, j) => ({ j, d: greatCircleDistance(centers[i], c, radius) }))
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
        const d = greatCircleDistance(centers[a], centers[b], radius);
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

/** Rare spawn weight for unlocked specialty Cars (Ram Truck, Turbo Coupe) as Found Cars. */
export const FOUND_CAR_SPECIALTY_CHANCE = 0.12;

/**
 * Place Found Cars in Towns and along Roads with random archetypes.
 * Unlocked specialty Cars (`ram`, `turbo`) join the Found Car spawn table rarely.
 */
function buildFoundCars(towns, roads, rand, radius, opts = {}) {
  const foundCars = [];
  let nextId = 0;
  const unlockedSet =
    opts.unlockedArchetypes instanceof Set
      ? opts.unlockedArchetypes
      : Array.isArray(opts.unlockedArchetypes)
        ? new Set(opts.unlockedArchetypes)
        : null;
  const unlockedSpecialty = unlockedSet
    ? SPECIALTY_ARCHETYPES.filter((a) => unlockedSet.has(a))
    : [];

  function pickArchetype() {
    if (unlockedSpecialty.length > 0 && rand() < FOUND_CAR_SPECIALTY_CHANCE) {
      return unlockedSpecialty[Math.floor(rand() * unlockedSpecialty.length)];
    }
    return DEFAULT_UNLOCKED_ARCHETYPES[Math.floor(rand() * DEFAULT_UNLOCKED_ARCHETYPES.length)];
  }

  // 1-2 Found Cars parked on the streets of every Town (clear of start and buildings).
  // Town 0 always gets a Found Car right along the main street near HQ for easy access.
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
        healthFraction: Number((0.35 + rand() * 0.55).toFixed(2)),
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
        healthFraction: Number((0.35 + rand() * 0.55).toFixed(2)),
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
export function generatePlanetLayout(seed, terrain, radius = PLANET_RADIUS, opts = {}) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  const rand = mulberry32(normalizedSeed ^ 0x51f2a7c3);

  const centers = generateTownCenters(rand, TOWN_COUNT, radius);
  const roads = buildRoadGraph(centers, rand, radius);
  const towns = centers.map((c, idx) => {
    const incident = roads.filter((r) => r.from === idx || r.to === idx);
    return buildTown(idx, c, incident, terrain, rand, radius, normalizedSeed);
  });
  const foundCars = buildFoundCars(towns, roads, rand, radius, opts);
  const farmhouses = buildFarmhouses(towns, roads, foundCars, terrain, rand, radius, normalizedSeed);
  const customers = [...towns.flatMap((t) => t.customers), ...farmhouses];
  const pads = [
    ...towns.map((t) => ({
      center: t.center,
      radius: t.padRadius,
      blendRadius: t.blendRadius,
      height: t.padHeight,
    })),
    ...farmhouses.map((f) => ({
      center: f.center,
      radius: f.padRadius,
      blendRadius: f.blendRadius,
      height: f.padHeight,
    })),
  ];

  // Starter Car starts parked at HQ (Town 0), on the street directly outside
  // HQ Restaurant facing the central plaza, clear of the pickup zone.
  const hqTown = towns[0];
  const hqFrame = localFrame(hqTown.center, hqTown.forward);
  const hqStart = placeInTown(hqTown.center, hqFrame, 22, 2, Math.PI / 2, radius);

  // Seeded countryside groves, rock outcrops, and roadside landmarks (ticket #80).
  // Uses its own salted PRNG stream so Town/Road/FoundCar/Farmhouse layout is untouched.
  const countrysideRand = mulberry32((normalizedSeed ^ COUNTRYSIDE_SEED_SALT) >>> 0);
  const {
    clusters: countrysideClusters,
    landmarks: countrysideLandmarks,
    solidProps,
  } = buildCountrysideClusters(towns, roads, farmhouses, foundCars, countrysideRand, radius);

  // Seeded breakable roadside and countryside props (ticket #82).
  // Uses its own salted PRNG stream and stays distinct from solidProps.
  const breakablesRand = mulberry32((normalizedSeed ^ BREAKABLES_SEED_SALT) >>> 0);
  const breakableProps = buildBreakableProps(
    countrysideClusters,
    towns,
    roads,
    farmhouses,
    foundCars,
    breakablesRand,
    radius,
  );

  // Seeded Found Guns: 1 per Town + 4 to 6 at countryside landmarks (ticket #83).
  // Uses its own salted PRNG stream so earlier layout streams stay deterministic.
  const foundGunRand = mulberry32((normalizedSeed ^ FOUND_GUN_SEED_SALT) >>> 0);
  const foundGuns = buildFoundGuns(
    towns,
    roads,
    customers,
    foundCars,
    hqStart,
    countrysideLandmarks,
    breakableProps,
    foundGunRand,
    radius,
  );

  // Dense inter-Town Road-shoulder dressing every 25 to 40 m (ticket #90).
  // Uses its own salted PRNG stream after Found Guns so all earlier streams stay deterministic.
  const roadShoulderRand = mulberry32((normalizedSeed ^ ROAD_SHOULDER_SEED_SALT) >>> 0);
  const roadShoulderProps = buildRoadShoulderDressing(
    normalizedSeed,
    towns,
    roads,
    farmhouses,
    foundCars,
    foundGuns,
    countrysideLandmarks,
    breakableProps,
    roadShoulderRand,
    radius,
  );

  // Expanded Town, Restaurant, and Farmhouse dressing (ticket #90).
  // Uses its own salted PRNG stream after Found Guns so all earlier streams stay deterministic.
  const townDressingRand = mulberry32((normalizedSeed ^ TOWN_DRESSING_SEED_SALT) >>> 0);
  buildTownAndFarmhouseDressing(
    towns,
    farmhouses,
    roads,
    foundCars,
    foundGuns,
    hqStart,
    countrysideLandmarks,
    breakableProps,
    roadShoulderProps,
    townDressingRand,
    radius,
  );

  // Multi-story procedural vertical landmarks (Story 2 expressways + merge ramps + Story 3 rooftop pads)
  // and signature Biome landmarks across all 5 Biomes (ticket #118).
  const verticalRand = mulberry32((normalizedSeed ^ VERTICAL_LANDMARK_SEED_SALT) >>> 0);
  const verticalLandmarks = buildVerticalLandmarks(
    normalizedSeed,
    towns,
    roads,
    farmhouses,
    customers,
    foundCars,
    foundGuns,
    hqStart,
    countrysideLandmarks,
    breakableProps,
    roadShoulderProps,
    terrain,
    verticalRand,
    radius,
  );
  for (const vl of verticalLandmarks) {
    pads.push({
      center: vl.center,
      radius: vl.padRadius,
      blendRadius: vl.blendRadius,
      height: vl.padHeight,
    });
    for (const p of vl.props) {
      if (p.solid && (p.yOffset ?? 0) < 1.0) solidProps.push(p);
    }
  }

  const biomeLandmarkRand = mulberry32((normalizedSeed ^ BIOME_LANDMARK_SEED_SALT) >>> 0);
  const biomeLandmarks = buildBiomeLandmarks(
    normalizedSeed,
    towns,
    roads,
    farmhouses,
    customers,
    foundCars,
    foundGuns,
    hqStart,
    countrysideLandmarks,
    breakableProps,
    roadShoulderProps,
    verticalLandmarks,
    biomeLandmarkRand,
    radius,
  );
  for (const bl of biomeLandmarks) {
    for (const p of bl.props) {
      if (p.solid && (p.yOffset ?? 0) < 1.0) solidProps.push(p);
    }
  }

  // Explosive hazard barrels (Town outskirts + countryside) and countryside Cash crate clusters (ticket #123).
  const hazards = buildWorldHazards({
    seed: normalizedSeed,
    radius,
    hqStart,
    towns,
    roads,
    roadWidth: ROAD_WIDTH,
    distanceToRoadSegment,
    farmhouses,
    customers,
    foundCars,
    foundGuns,
    solidProps,
    breakableProps,
    roadShoulderProps,
    countrysideLandmarks,
    verticalLandmarks,
    biomeLandmarks,
  });

  return {
    seed: normalizedSeed,
    radius,
    hqStart,
    towns,
    roads,
    farmhouses,
    customers,
    pads,
    foundCars,
    foundGuns,
    countrysideClusters,
    countrysideLandmarks,
    verticalLandmarks,
    biomeLandmarks,
    solidProps,
    breakableProps,
    roadShoulderProps,
    explosiveBarrels: hazards.explosiveBarrels,
    cashCrateClusters: hazards.cashCrateClusters,
    hazardProps: hazards.allProps,
  };
}

function isFoundGunSpotClear(pos, towns, roads, customers, foundCars, hqStart, extraObstacles, radius) {
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + 3.0) return false;
  if (hqStart && greatCircleDistance(pos, hqStart.pos, radius) < 8.0) return false;
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < 8.0) return false;
  }
  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    if (greatCircleDistance(pos, c.gatePos, radius) < 8.0) return false;
    if (overlapsYardFootprint(c, pos, 2.5, radius)) return false;
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    const dist = greatCircleDistance(pos, t.center, radius);
    if (dist <= TOWN_ROAD_RADIUS + 1.5) return false;
    if (dist <= TOWN_STREET_HALF_LEN + 2) {
      const frame = localFrame(t.center, t.forward);
      const dx = dot(pos, frame.right) * radius;
      const dz = dot(pos, frame.forward) * radius;
      if (Math.abs(dx) < ROAD_WIDTH * 0.5 + 2.5 || Math.abs(dz) < ROAD_WIDTH * 0.5 + 2.5) {
        return false;
      }
    }
    if (dist <= t.padRadius + 10) {
      const obstacles = [t.restaurant, ...t.shops, ...t.houses, ...t.trees];
      for (let j = 0; j < obstacles.length; j++) {
        const minD = obstacles[j].kind === 'tree' ? 4.5 : 6.5;
        if (greatCircleDistance(pos, obstacles[j].pos, radius) < minD) return false;
      }
    }
  }
  for (let i = 0; i < extraObstacles.length; i++) {
    const obs = extraObstacles[i];
    if (greatCircleDistance(pos, obs.pos, radius) < (obs.radius ?? 2.5) + 2.5) return false;
  }
  return true;
}

function buildFoundGuns(towns, roads, customers, foundCars, hqStart, countrysideLandmarks, breakableProps, rand, radius) {
  const paidPool = GUN_CATALOG.filter((g) => g.id !== DEFAULT_GUN_ID).map((g) => g.id);
  const allBreakables = Array.isArray(breakableProps) ? breakableProps : [];
  let deck = [];
  function nextGunId() {
    if (deck.length === 0) {
      deck = shuffleInPlace(paidPool.slice(), rand);
    }
    return deck.pop();
  }

  const foundGuns = [];
  let nextId = 0;

  // Candidate off-road shoulder offsets inside a Town (clear of cross-streets and central plaza).
  const townCandidates = [
    { x: -11, z: 32, yaw: Math.PI / 2 },
    { x: 11, z: -32, yaw: -Math.PI / 2 },
    { x: -32, z: -11, yaw: 0 },
    { x: 32, z: -11, yaw: 0 },
    { x: -32, z: 11, yaw: Math.PI },
    { x: 32, z: 11, yaw: Math.PI },
    { x: -11, z: -32, yaw: Math.PI / 2 },
    { x: 11, z: 32, yaw: -Math.PI / 2 },
    { x: -12, z: 58, yaw: Math.PI / 2 },
    { x: 12, z: -58, yaw: -Math.PI / 2 },
    { x: -58, z: -12, yaw: 0 },
    { x: 58, z: 12, yaw: Math.PI },
    { x: -36, z: 36, yaw: Math.PI * 0.75 },
    { x: 36, z: -36, yaw: -Math.PI * 0.25 },
    { x: -36, z: -36, yaw: Math.PI * 0.25 },
    { x: 36, z: 36, yaw: -Math.PI * 0.75 },
    { x: -56, z: 42, yaw: 0 },
    { x: 56, z: -42, yaw: Math.PI },
    { x: -42, z: -56, yaw: Math.PI / 2 },
    { x: 42, z: 56, yaw: -Math.PI / 2 },
  ];

  // 1 Found Gun per Town.
  for (const town of towns) {
    const frame = localFrame(town.center, town.forward);
    const ordered = town.index === 0
      ? townCandidates.slice()
      : shuffleInPlace(townCandidates.slice(), rand);

    let chosenPose = null;
    for (const c of ordered) {
      const pose = placeInTown(town.center, frame, c.x, c.z, c.yaw, radius);
      if (isFoundGunSpotClear(pose.pos, towns, roads, customers, foundCars, hqStart, allBreakables, radius)) {
        chosenPose = pose;
        break;
      }
    }
    if (!chosenPose) {
      // Fallback ring sweep around the Town pad if all primary slots were crowded.
      for (let step = 0; step < 36; step++) {
        const ang = (step / 36) * Math.PI * 2;
        const dist = 38 + (step % 3) * 14;
        const pose = placeInTown(town.center, frame, Math.cos(ang) * dist, Math.sin(ang) * dist, ang, radius);
        if (isFoundGunSpotClear(pose.pos, towns, roads, customers, foundCars, hqStart, allBreakables, radius)) {
          chosenPose = pose;
          break;
        }
      }
    }
    if (chosenPose) {
      const gunId = nextGunId();
      foundGuns.push({
        id: `found-gun-${nextId++}`,
        gunId,
        initialGunId: gunId,
        pedestalAsset: FOUND_GUN_PEDESTAL_ASSET,
        location: 'town',
        townId: town.id,
        pos: chosenPose.pos,
        forward: chosenPose.forward,
      });
    }
  }

  // 4 to 6 Found Guns at distinct countryside landmarks.
  const desiredLandmarkGuns = 4 + Math.floor(rand() * 3); // 4, 5, or 6
  const shuffledLandmarks = shuffleInPlace((countrysideLandmarks ?? []).slice(), rand);
  const landmarkOffsets = [
    { x: 0, z: 5.5, yaw: 0 },
    { x: 4.5, z: 4.5, yaw: 0 },
    { x: -4.5, z: 4.5, yaw: 0 },
    { x: 6.5, z: 0, yaw: 0 },
    { x: -6.5, z: 0, yaw: 0 },
    { x: 0, z: -6.5, yaw: Math.PI },
    { x: 5.5, z: -5.5, yaw: Math.PI },
    { x: -5.5, z: -5.5, yaw: Math.PI },
  ];

  let placedLandmarkGuns = 0;
  for (const landmark of shuffledLandmarks) {
    if (placedLandmarkGuns >= desiredLandmarkGuns) break;
    const lFrame = localFrame(landmark.center, landmark.forward);
    const extraObstacles = [...(landmark.props ?? []), ...allBreakables];
    for (const o of landmarkOffsets) {
      const pose = placeInTown(landmark.center, lFrame, o.x, o.z, o.yaw, radius);
      if (!isFoundGunSpotClear(pose.pos, towns, roads, customers, foundCars, hqStart, extraObstacles, radius)) {
        continue;
      }
      const gunId = nextGunId();
      foundGuns.push({
        id: `found-gun-${nextId++}`,
        gunId,
        initialGunId: gunId,
        pedestalAsset: FOUND_GUN_PEDESTAL_ASSET,
        location: 'landmark',
        landmarkId: landmark.id,
        pos: pose.pos,
        forward: pose.forward,
      });
      placedLandmarkGuns++;
      break;
    }
  }

  return foundGuns;
}

function isCountrysidePropClear(pos, propRadius, towns, roads, farmhouses, foundCars, radius) {
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + COUNTRYSIDE_ROAD_MARGIN) {
    return false;
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    if (greatCircleDistance(pos, t.center, radius) < t.padRadius + propRadius + COUNTRYSIDE_TOWN_MARGIN) {
      return false;
    }
  }
  for (let i = 0; i < farmhouses.length; i++) {
    const f = farmhouses[i];
    if (greatCircleDistance(pos, f.center, radius) < f.padRadius + propRadius + COUNTRYSIDE_FARM_MARGIN) {
      return false;
    }
    if (greatCircleDistance(pos, f.gatePos, radius) < propRadius + 16) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < propRadius + COUNTRYSIDE_FOUND_CAR_MARGIN) {
      return false;
    }
  }
  return true;
}

function makeCountrysideProp(id, clusterId, asset, pos, forward, scaleJitter = 1) {
  const spec = COUNTRYSIDE_PROP_SPECS[asset];
  const scale = Number((spec.scale * scaleJitter).toFixed(3));
  const propRadius = Number((spec.radius * scaleJitter).toFixed(3));
  return {
    id,
    clusterId,
    kind: spec.kind,
    asset,
    pos,
    forward,
    radius: propRadius,
    scale,
    solid: spec.solid,
  };
}

/**
 * Populate Off-road hills and Road shoulders with deterministic, seed-driven
 * wooded groves, rocky outcrops, and roadside landmarks (ticket #80).
 */
function buildCountrysideClusters(towns, roads, farmhouses, foundCars, rand, radius) {
  const clusters = [];
  const landmarks = [];
  const solidProps = [];
  let nextClusterId = 0;
  let nextPropId = 0;

  const isClusterClearOfClusters = (center, clusterRadius) => {
    for (let i = 0; i < clusters.length; i++) {
      const prev = clusters[i];
      if (greatCircleDistance(center, prev.center, radius) < prev.radius + clusterRadius + COUNTRYSIDE_CLUSTER_LANE_GAP) {
        return false;
      }
    }
    return true;
  };

  // 1. Roadside landmarks along inter-Town Roads (2-3 per Road).
  const landmarkTemplates = [
    (r) => [
      { asset: r() < 0.5 ? 'billboard' : 'billboardLow', lx: 0, lz: 0, yaw: 0 },
      { asset: 'lightPostLarge', lx: 6.2, lz: 1.5, yaw: 0 },
      { asset: 'bench', lx: -5.2, lz: 2.2, yaw: 0 },
    ],
    (r) => [
      { asset: r() < 0.5 ? 'tent' : 'tentClosed', lx: 0, lz: 0, yaw: 0 },
      { asset: 'lightPostModern', lx: 6.2, lz: 1.5, yaw: 0 },
      { asset: 'bench-short', lx: -5.2, lz: 2.5, yaw: 0 },
    ],
    () => [
      { asset: 'pitsOffice', lx: 0, lz: 0, yaw: 0 },
      { asset: 'lightPostLarge', lx: 6.8, lz: 1.8, yaw: 0 },
      { asset: 'bench', lx: -5.8, lz: 2.5, yaw: 0 },
    ],
  ];

  for (const road of roads) {
    const dir = tangentDirection(road.startPos, road.endPos);
    if (!dir) continue;
    const slotFracs = road.length >= 1650
      ? [0.22 + rand() * 0.08, 0.46 + rand() * 0.08, 0.72 + rand() * 0.08]
      : [0.28 + rand() * 0.1, 0.62 + rand() * 0.1];

    for (const frac of slotFracs) {
      const distAlong = road.length * frac;
      const along = advanceOnSphere(
        road.startPos,
        { x: dir.x * distAlong, y: dir.y * distAlong, z: dir.z * distAlong },
        [dir],
        radius,
      );
      const rFrame = localFrame(along.pos, along.vectors[0]);
      const sideSign = rand() < 0.5 ? 1 : -1;
      const shoulderDist = ROAD_WIDTH * 0.5 + 11.5 + rand() * 4.5; // 17.5 - 22 m from centerline
      const faceRoad = {
        x: -rFrame.right.x * sideSign,
        y: -rFrame.right.y * sideSign,
        z: -rFrame.right.z * sideSign,
      };
      const anchor = advanceOnSphere(
        along.pos,
        {
          x: rFrame.right.x * shoulderDist * sideSign,
          y: rFrame.right.y * shoulderDist * sideSign,
          z: rFrame.right.z * shoulderDist * sideSign,
        },
        [faceRoad],
        radius,
      );

      const clusterRadius = 10;
      if (!isClusterClearOfClusters(anchor.pos, clusterRadius)) continue;

      const anchorFrame = localFrame(anchor.pos, anchor.vectors[0]);
      const templateFn = landmarkTemplates[Math.floor(rand() * landmarkTemplates.length)];
      const layoutItems = templateFn(rand);
      const clusterId = `countryside-landmark-${nextClusterId}`;
      const props = [];

      for (let k = 0; k < layoutItems.length; k++) {
        const item = layoutItems[k];
        const spec = COUNTRYSIDE_PROP_SPECS[item.asset];
        const pose = placeInTown(anchor.pos, anchorFrame, item.lx, item.lz, item.yaw, radius);
        if (!isCountrysidePropClear(pose.pos, spec.radius, towns, roads, farmhouses, foundCars, radius)) {
          if (k === 0) {
            props.length = 0;
            break;
          }
          continue;
        }
        props.push(makeCountrysideProp(`cs-prop-${nextPropId++}`, clusterId, item.asset, pose.pos, pose.forward, 1));
      }

      if (props.length < 2) continue;

      const cluster = {
        id: clusterId,
        kind: 'landmark',
        roadId: road.id,
        center: anchor.pos,
        forward: anchor.vectors[0],
        radius: clusterRadius,
        props,
      };
      nextClusterId++;
      clusters.push(cluster);
      landmarks.push(cluster);
      for (const p of props) {
        if (p.solid) solidProps.push(p);
      }
    }
  }

  // Off-road Biome groves, outcrops, and clutter are generated deterministically
  // per chunk via src/chunkProps.js + src/chunkPropStream.js (ADR-0006, ticket #89).
  return { clusters, landmarks, solidProps };
}

// Curated Biome-keyed Road-shoulder dressing tables (ticket #90).
// Every asset key is a literal quoted string from BIOME_ASSETS / DRESSING_ASSETS / BREAKABLE_PROP_ASSETS.
const ROAD_SHOULDER_BIOME_PROPS = {
  'pine-forest': [
    'lightPostLarge',
    'tree_pineDefaultA',
    'tree_pineSmallA',
    'fence_simple',
    'sign',
    'plant_bushSmall',
    'item-cone',
    'barrel',
  ],
  'rocky-highlands': [
    'lightPostLarge',
    'sign',
    'pylon',
    'barrierWhite',
    'rock_smallA',
    'item-cone',
    'billboardLow',
    'plant_bushSmall',
  ],
  'managed-farmland': [
    'fence_simple',
    'sign',
    'lightPostModern',
    'tree_oak',
    'barrel',
    'crate-small',
    'plant_bushSmall',
    'barrierWhite',
  ],
  'suburban-outskirts': [
    'lightPostModern',
    'sign',
    'tree-small',
    'fence-low',
    'planter',
    'barrierWhite',
    'item-cone',
    'plant_bushSmall',
  ],
  'industrial-yard': [
    'lightPostLarge',
    'billboard',
    'billboardLow',
    'barrierRed',
    'barrierWhite',
    'item-cone',
    'pylon',
    'rail',
    'sign',
  ],
};

const ROAD_SHOULDER_PROP_SPECS = {
  'lightPostLarge': { kind: 'structure', radius: 0.6, scale: 0.85, solid: true, breakable: false },
  'lightPostModern': { kind: 'structure', radius: 0.5, scale: 0.85, solid: true, breakable: false },
  'billboard': { kind: 'structure', radius: 2.0, scale: 0.72, solid: true, breakable: false },
  'billboardLow': { kind: 'structure', radius: 1.8, scale: 0.72, solid: true, breakable: false },
  'sign': { kind: 'structure', radius: 0.55, scale: 1.0, solid: true, breakable: false },
  'fence_simple': { kind: 'structure', radius: 0.9, scale: 1.0, solid: true, breakable: false },
  'fence-low': { kind: 'structure', radius: 0.85, scale: 1.0, solid: true, breakable: false },
  'tree_pineDefaultA': { kind: 'tree', radius: 1.15, scale: 0.95, solid: true, breakable: false },
  'tree_pineSmallA': { kind: 'tree', radius: 0.95, scale: 1.0, solid: true, breakable: false },
  'tree_oak': { kind: 'tree', radius: 1.15, scale: 0.95, solid: true, breakable: false },
  'tree-small': { kind: 'tree', radius: 0.8, scale: 1.0, solid: true, breakable: false },
  'plant_bushSmall': { kind: 'clutter', radius: 0.65, scale: 1.05, solid: false, breakable: false },
  'pylon': { kind: 'clutter', radius: 0.5, scale: 1.0, solid: false, breakable: false },
  'rail': { kind: 'clutter', radius: 0.8, scale: 0.95, solid: false, breakable: false },
  'rock_smallA': { kind: 'clutter', radius: 0.65, scale: 1.0, solid: false, breakable: false },
  'planter': { kind: 'clutter', radius: 0.8, scale: 1.0, solid: false, breakable: false },
};

function getRoadShoulderPropSpec(asset) {
  const brk = BREAKABLE_PROP_SPECS[asset];
  if (brk) {
    return {
      kind: brk.kind,
      radius: brk.radius,
      scale: brk.scale,
      solid: false,
      breakable: true,
      tint: brk.tint,
    };
  }
  return ROAD_SHOULDER_PROP_SPECS[asset] ?? ROAD_SHOULDER_PROP_SPECS.sign;
}

function isRoadShoulderPropClear(
  pos,
  propRadius,
  isSolid,
  towns,
  roads,
  farmhouses,
  foundCars,
  foundGuns,
  landmarkObstacles,
  placedProps,
  radius,
) {
  const roadMargin = isSolid ? 3.5 : 1.5;
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + roadMargin) {
    return false;
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    if (withinChordDistance(pos, t.center, t.padRadius + propRadius + 6, radius)) {
      return false;
    }
  }
  for (let i = 0; i < farmhouses.length; i++) {
    const f = farmhouses[i];
    if (withinChordDistance(pos, f.center, f.padRadius + propRadius + 8, radius)) {
      return false;
    }
    if (withinChordDistance(pos, f.gatePos, propRadius + 14, radius)) {
      return false;
    }
    if (f.roadApproachPos && withinChordDistance(pos, f.roadApproachPos, propRadius + 8, radius)) {
      return false;
    }
    if (withinChordDistance(pos, f.center, 45, radius) && overlapsYardFootprint(f, pos, propRadius + 3, radius)) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (withinChordDistance(pos, foundCars[i].pos, propRadius + 9, radius)) {
      return false;
    }
  }
  for (let i = 0; i < foundGuns.length; i++) {
    if (withinChordDistance(pos, foundGuns[i].pos, propRadius + 7, radius)) {
      return false;
    }
  }
  for (let i = 0; i < landmarkObstacles.length; i++) {
    const o = landmarkObstacles[i];
    if (withinChordDistance(pos, o.pos, propRadius + (o.radius ?? 1.5) + 3.0, radius)) {
      return false;
    }
  }
  for (let i = 0; i < placedProps.length; i++) {
    const prev = placedProps[i];
    const minDist = isSolid && prev.solid
      ? Math.max(7.0, propRadius + prev.radius + 4.5)
      : propRadius + prev.radius + 1.5;
    if (withinChordDistance(pos, prev.pos, minDist, radius)) {
      return false;
    }
  }
  return true;
}

/**
 * Dress inter-Town Road shoulders every 25 to 40 m with Biome-appropriate
 * props (light posts, billboards, trees, barriers, fences, cones, mile markers)
 * while keeping the Road carriageway and all gameplay landmarks strictly clear.
 */
function buildRoadShoulderDressing(
  seed,
  towns,
  roads,
  farmhouses,
  foundCars,
  foundGuns,
  countrysideLandmarks,
  breakableProps,
  rand,
  radius,
) {
  const allShoulderProps = [];
  const landmarkObstacles = [
    ...(countrysideLandmarks ?? []).flatMap((lm) => lm.props ?? []),
    ...(breakableProps ?? []),
  ];

  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    road.shoulderProps = [];
    road.shoulderSolids = [];
    road.shoulderBreakables = [];
    road.shoulderClutter = [];

    const dir = tangentDirection(road.startPos, road.endPos);
    if (!dir) continue;

    const startDist = TOWN_PAD_RADIUS + 18;
    const endDist = road.length - TOWN_PAD_RADIUS - 18;
    if (endDist <= startDist) continue;

    let distAlong = startDist + rand() * 8;
    let stationIdx = 0;

    while (distAlong <= endDist) {
      const along = advanceOnSphere(
        road.startPos,
        { x: dir.x * distAlong, y: dir.y * distAlong, z: dir.z * distAlong },
        [dir],
        radius,
      );
      const rFrame = localFrame(along.pos, along.vectors[0]);
      const biome = sampleBiome(seed, along.pos).primary;
      const palette = ROAD_SHOULDER_BIOME_PROPS[biome] ?? ROAD_SHOULDER_BIOME_PROPS['pine-forest'];
      const primaryAsset = palette[Math.floor(rand() * palette.length)];
      const fallbackAsset = 'sign';
      const primarySide = stationIdx % 2 === 0 ? 1 : -1;

      const candidateAssets = primaryAsset === fallbackAsset
        ? [primaryAsset]
        : [primaryAsset, fallbackAsset];
      const candidateSides = [primarySide, -primarySide];

      let placed = null;
      for (let aIdx = 0; aIdx < candidateAssets.length && !placed; aIdx++) {
        const asset = candidateAssets[aIdx];
        const spec = getRoadShoulderPropSpec(asset);
        for (let sIdx = 0; sIdx < candidateSides.length && !placed; sIdx++) {
          const sideSign = candidateSides[sIdx];
          const shoulderOffset = spec.solid
            ? ROAD_WIDTH * 0.5 + spec.radius + 3.8 + rand() * 2.8
            : ROAD_WIDTH * 0.5 + spec.radius + 1.9 + rand() * 2.0;

          const faceRoad = {
            x: -rFrame.right.x * sideSign,
            y: -rFrame.right.y * sideSign,
            z: -rFrame.right.z * sideSign,
          };
          const moved = advanceOnSphere(
            along.pos,
            {
              x: rFrame.right.x * shoulderOffset * sideSign,
              y: rFrame.right.y * shoulderOffset * sideSign,
              z: rFrame.right.z * shoulderOffset * sideSign,
            },
            [faceRoad],
            radius,
          );

          if (
            !isRoadShoulderPropClear(
              moved.pos,
              spec.radius,
              spec.solid,
              towns,
              roads,
              farmhouses,
              foundCars,
              foundGuns,
              landmarkObstacles,
              allShoulderProps,
              radius,
            )
          ) {
            continue;
          }

          const prop = {
            id: `road-sh-${road.id}-${road.shoulderProps.length}`,
            roadId: road.id,
            distAlong: Number(distAlong.toFixed(2)),
            biome,
            kind: spec.kind,
            asset,
            pos: moved.pos,
            forward: moved.vectors[0],
            radius: spec.radius,
            scale: spec.scale,
            solid: spec.solid,
            breakable: spec.breakable,
          };
          if (spec.tint !== undefined) prop.tint = spec.tint;
          placed = prop;
        }
      }

      if (placed) {
        road.shoulderProps.push(placed);
        if (placed.solid) road.shoulderSolids.push(placed);
        else if (placed.breakable) road.shoulderBreakables.push(placed);
        else road.shoulderClutter.push(placed);
        allShoulderProps.push(placed);
      }

      const step =
        ROAD_SHOULDER_MIN_SPACING +
        rand() * (ROAD_SHOULDER_MAX_SPACING - ROAD_SHOULDER_MIN_SPACING);
      distAlong += step;
      stationIdx += 1;
    }
  }

  return allShoulderProps;
}

const TOWN_DRESSING_PROP_SPECS = {
  'tent': { kind: 'structure', radius: 1.5, scale: 0.55, solid: true },
  'tentClosed': { kind: 'structure', radius: 1.5, scale: 0.55, solid: true },
  'lightPostModern': { kind: 'structure', radius: 0.5, scale: 0.85, solid: true },
  'windmill-low': { kind: 'structure', radius: 1.6, scale: 0.85, solid: true },
  'log_stack': { kind: 'structure', radius: 1.0, scale: 0.95, solid: true },
  'stump_round': { kind: 'tree', radius: 0.75, scale: 1.0, solid: true },
  'fence_simple': { kind: 'structure', radius: 0.85, scale: 1.0, solid: true },
  'fence_planks': { kind: 'structure', radius: 0.85, scale: 1.0, solid: true },
  'fence-low': { kind: 'clutter', radius: 0.75, scale: 1.0, solid: false },
  'planter': { kind: 'clutter', radius: 0.75, scale: 1.0, solid: false },
  'bench': { kind: 'clutter', radius: 0.75, scale: 1.05, solid: false },
  'bench-short': { kind: 'clutter', radius: 0.65, scale: 1.05, solid: false },
  'path-stones-short': { kind: 'clutter', radius: 0.7, scale: 1.0, solid: false },
  'flower_redA': { kind: 'clutter', radius: 0.45, scale: 1.0, solid: false },
  'flower_yellowA': { kind: 'clutter', radius: 0.45, scale: 1.0, solid: false },
  'pot_large': { kind: 'clutter', radius: 0.55, scale: 1.0, solid: false },
  'lantern': { kind: 'clutter', radius: 0.45, scale: 1.0, solid: false },
  'barrel': { kind: 'clutter', radius: 0.65, scale: 1.0, solid: false },
  'crate-small': { kind: 'clutter', radius: 0.7, scale: 1.2, solid: false },
  'item-cone': { kind: 'clutter', radius: 0.5, scale: 0.9, solid: false },
  'pylon': { kind: 'clutter', radius: 0.5, scale: 1.0, solid: false },
  'pizza-box': { kind: 'clutter', radius: 0.55, scale: 1.35, solid: false },
  'burger-cheese': { kind: 'clutter', radius: 0.55, scale: 1.35, solid: false },
  'fries': { kind: 'clutter', radius: 0.55, scale: 1.35, solid: false },
  'soda-can': { kind: 'clutter', radius: 0.5, scale: 1.35, solid: false },
  'cup-coffee': { kind: 'clutter', radius: 0.5, scale: 1.35, solid: false },
  'donut-sprinkles': { kind: 'clutter', radius: 0.5, scale: 1.35, solid: false },
  'crop_pumpkin': { kind: 'clutter', radius: 0.55, scale: 1.05, solid: false },
  'crops_wheatStageB': { kind: 'clutter', radius: 0.65, scale: 1.05, solid: false },
};

const RESTAURANT_FOOD_ASSETS = [
  'pizza-box',
  'burger-cheese',
  'fries',
  'soda-can',
  'cup-coffee',
  'donut-sprinkles',
];

const TOWN_BOULEVARD_ASSETS = [
  'planter',
  'bench',
  'bench-short',
  'fence-low',
  'path-stones-short',
  'flower_redA',
  'flower_yellowA',
  'pot_large',
  'lantern',
];

const SHOP_FLANK_ASSETS = [
  'barrel',
  'crate-small',
  'item-cone',
  'pylon',
  'planter',
  'bench-short',
  'lantern',
];

function isTownDressingClear(
  pos,
  propRadius,
  town,
  townFrame,
  roads,
  foundCars,
  foundGuns,
  hqStart,
  placedProps,
  radius,
) {
  const distCenter = greatCircleDistance(pos, town.center, radius);
  if (distCenter <= TOWN_ROAD_RADIUS + propRadius + 1.5) return false;
  if (distCenter >= town.padRadius - propRadius - 4) return false;

  const dx = Math.abs(dot(pos, townFrame.right) * radius);
  const dz = Math.abs(dot(pos, townFrame.forward) * radius);
  if (dx <= ROAD_WIDTH * 0.5 + propRadius + 1.5 || dz <= ROAD_WIDTH * 0.5 + propRadius + 1.5) {
    return false;
  }

  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + 2.5) return false;
  if (hqStart && greatCircleDistance(pos, hqStart.pos, radius) < propRadius + 7.5) return false;

  if (
    greatCircleDistance(pos, town.restaurant.pickupPos, radius) <
    (town.restaurant.pickupRadius ?? RESTAURANT_PICKUP_RADIUS) + propRadius + 2.0
  ) {
    return false;
  }
  if (greatCircleDistance(pos, town.restaurant.pos, radius) < propRadius + 4.5) return false;

  for (let i = 0; i < town.shops.length; i++) {
    if (greatCircleDistance(pos, town.shops[i].pos, radius) < propRadius + 4.5) return false;
  }
  for (let i = 0; i < town.houses.length; i++) {
    if (greatCircleDistance(pos, town.houses[i].pos, radius) < propRadius + 4.5) return false;
  }
  for (let i = 0; i < town.trees.length; i++) {
    if (greatCircleDistance(pos, town.trees[i].pos, radius) < propRadius + 2.5) return false;
  }
  for (let i = 0; i < town.customers.length; i++) {
    const cy = town.customers[i];
    if (overlapsYardFootprint(cy, pos, propRadius + 1.5, radius)) return false;
    if (greatCircleDistance(pos, cy.gatePos, radius) < propRadius + 7.5) return false;
    if (cy.roadApproachPos && greatCircleDistance(pos, cy.roadApproachPos, radius) < propRadius + 6.0) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < propRadius + 6.0) return false;
  }
  for (let i = 0; i < foundGuns.length; i++) {
    if (greatCircleDistance(pos, foundGuns[i].pos, radius) < propRadius + 5.0) return false;
  }
  for (let i = 0; i < placedProps.length; i++) {
    const prev = placedProps[i];
    if (greatCircleDistance(pos, prev.pos, radius) < propRadius + prev.radius + 1.2) return false;
  }
  return true;
}

function isFarmhouseDressingClear(
  pos,
  propRadius,
  farm,
  roads,
  foundCars,
  foundGuns,
  countrysideLandmarks,
  breakableProps,
  roadShoulderProps,
  placedProps,
  radius,
) {
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + 3.0) return false;
  if (overlapsYardFootprint(farm, pos, propRadius + 1.5, radius)) return false;
  if (greatCircleDistance(pos, farm.gatePos, radius) < propRadius + 9.5) return false;
  if (farm.roadApproachPos && greatCircleDistance(pos, farm.roadApproachPos, radius) < propRadius + 8.0) {
    return false;
  }
  for (let i = 0; i < (farm.trees ?? []).length; i++) {
    if (greatCircleDistance(pos, farm.trees[i].pos, radius) < propRadius + 2.5) return false;
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < propRadius + 7.5) return false;
  }
  for (let i = 0; i < foundGuns.length; i++) {
    if (greatCircleDistance(pos, foundGuns[i].pos, radius) < propRadius + 5.5) return false;
  }
  for (let i = 0; i < (countrysideLandmarks ?? []).length; i++) {
    const lmProps = countrysideLandmarks[i].props ?? [];
    for (let j = 0; j < lmProps.length; j++) {
      const lp = lmProps[j];
      if (greatCircleDistance(pos, lp.pos, radius) < propRadius + (lp.radius ?? 1.5) + 2.0) {
        return false;
      }
    }
  }
  for (let i = 0; i < (breakableProps ?? []).length; i++) {
    const bp = breakableProps[i];
    if (greatCircleDistance(pos, bp.pos, radius) < propRadius + (bp.radius ?? 0.85) + 1.5) {
      return false;
    }
  }
  for (let i = 0; i < (roadShoulderProps ?? []).length; i++) {
    const sp = roadShoulderProps[i];
    if (greatCircleDistance(pos, sp.pos, radius) < propRadius + (sp.radius ?? 1.0) + 1.5) {
      return false;
    }
  }
  for (let i = 0; i < placedProps.length; i++) {
    const prev = placedProps[i];
    if (greatCircleDistance(pos, prev.pos, radius) < propRadius + prev.radius + 1.2) return false;
  }
  return true;
}

/**
 * Populate every Town, Restaurant patio, Shop flank, and Farmhouse exterior
 * with curated dressing props from city-kit-suburban, food-kit, racing-kit,
 * toy-car-kit, non-holiday holiday-kit, and nature-kit while strictly keeping
 * plazas, streets, pickup zones, Yard gates, Found Cars, and Found Guns clear.
 */
function buildTownAndFarmhouseDressing(
  towns,
  farmhouses,
  roads,
  foundCars,
  foundGuns,
  hqStart,
  countrysideLandmarks,
  breakableProps,
  roadShoulderProps,
  rand,
  radius,
) {
  for (let tIdx = 0; tIdx < towns.length; tIdx++) {
    const town = towns[tIdx];
    const frame = localFrame(town.center, town.forward);
    const props = [];

    const tryPlaceTownProp = (x, z, yaw, asset, area) => {
      const spec = TOWN_DRESSING_PROP_SPECS[asset];
      if (!spec) return false;
      const pose = placeInTown(town.center, frame, x, z, yaw, radius);
      if (
        !isTownDressingClear(
          pose.pos,
          spec.radius,
          town,
          frame,
          roads,
          foundCars,
          foundGuns,
          hqStart,
          props,
          radius,
        )
      ) {
        return false;
      }
      props.push({
        id: `${town.id}-prop-${props.length}`,
        townId: town.id,
        area,
        kind: spec.kind,
        asset,
        pos: pose.pos,
        forward: pose.forward,
        radius: spec.radius,
        scale: spec.scale,
        solid: spec.solid,
      });
      return true;
    };

    // 1. Restaurant patio & market stall dressing (behind/beside Restaurant, clear of pickupPos).
    const restShiftX = (town.restaurant.localX ?? 22) - 22;
    const restShiftZ = (town.restaurant.localZ ?? 22) - 22;
    const restaurantSlots = [
      { x: 30.5, z: 24, yaw: Math.PI, asset: rand() < 0.5 ? 'tent' : 'tentClosed' },
      { x: 22, z: 30.5, yaw: Math.PI, asset: 'bench' },
      { x: 27.5, z: 29.5, yaw: Math.PI, asset: 'barrel' },
      { x: 16.5, z: 29, yaw: Math.PI, asset: 'planter' },
      { x: 25.5, z: 31, yaw: rand() * Math.PI * 2, asset: RESTAURANT_FOOD_ASSETS[Math.floor(rand() * RESTAURANT_FOOD_ASSETS.length)] },
      { x: 30.5, z: 28.5, yaw: rand() * Math.PI * 2, asset: RESTAURANT_FOOD_ASSETS[Math.floor(rand() * RESTAURANT_FOOD_ASSETS.length)] },
      { x: 19, z: 31, yaw: Math.PI, asset: 'crate-small' },
      { x: 31, z: 19, yaw: Math.PI / 2, asset: 'lantern' },
    ];
    for (let i = 0; i < restaurantSlots.length; i++) {
      const s = restaurantSlots[i];
      tryPlaceTownProp(s.x + restShiftX, s.z + restShiftZ, s.yaw, s.asset, 'restaurant');
    }

    // 2. Shop flanks (rear/side accents around gun-shop, garage, mechanic).
    const shopCenters = [
      { x: -22, z: 22, sx: -1, sz: 1 },
      { x: 22, z: -22, sx: 1, sz: -1 },
      { x: -22, z: -22, sx: -1, sz: -1 },
    ];
    for (let i = 0; i < shopCenters.length; i++) {
      const sc = shopCenters[i];
      const a1 = SHOP_FLANK_ASSETS[Math.floor(rand() * SHOP_FLANK_ASSETS.length)];
      const a2 = SHOP_FLANK_ASSETS[Math.floor(rand() * SHOP_FLANK_ASSETS.length)];
      tryPlaceTownProp(sc.x + sc.sx * 8, sc.z + sc.sz * 2, 0, a1, 'shop');
      tryPlaceTownProp(sc.x + sc.sx * 2, sc.z + sc.sz * 8, Math.PI / 2, a2, 'shop');
    }

    // 3. Boulevard streetlights and street-side planters, benches, flowers, and lanterns.
    const lampOffsets = [
      { x: 10.2, z: 32, yaw: -Math.PI / 2 },
      { x: -10.2, z: 32, yaw: Math.PI / 2 },
      { x: 10.2, z: -32, yaw: -Math.PI / 2 },
      { x: -10.2, z: -32, yaw: Math.PI / 2 },
      { x: 32, z: 10.2, yaw: Math.PI },
      { x: 32, z: -10.2, yaw: 0 },
      { x: -32, z: 10.2, yaw: Math.PI },
      { x: -32, z: -10.2, yaw: 0 },
      { x: 10.2, z: 60, yaw: -Math.PI / 2 },
      { x: -10.2, z: -60, yaw: Math.PI / 2 },
      { x: 60, z: -10.2, yaw: 0 },
      { x: -60, z: 10.2, yaw: Math.PI },
    ];
    for (let i = 0; i < lampOffsets.length; i++) {
      const o = lampOffsets[i];
      tryPlaceTownProp(o.x, o.z, o.yaw, 'lightPostModern', 'street');
    }

    const boulevardSlots = [
      { x: 10.5, z: 40, yaw: -Math.PI / 2 },
      { x: -10.5, z: 40, yaw: Math.PI / 2 },
      { x: 10.5, z: -40, yaw: -Math.PI / 2 },
      { x: -10.5, z: -40, yaw: Math.PI / 2 },
      { x: 40, z: 10.5, yaw: Math.PI },
      { x: 40, z: -10.5, yaw: 0 },
      { x: -40, z: 10.5, yaw: Math.PI },
      { x: -40, z: -10.5, yaw: 0 },
      { x: 10.5, z: 54, yaw: -Math.PI / 2 },
      { x: -10.5, z: 54, yaw: Math.PI / 2 },
      { x: 10.5, z: -54, yaw: -Math.PI / 2 },
      { x: -10.5, z: -54, yaw: Math.PI / 2 },
      { x: 54, z: 10.5, yaw: Math.PI },
      { x: 54, z: -10.5, yaw: 0 },
      { x: -54, z: 10.5, yaw: Math.PI },
      { x: -54, z: -10.5, yaw: 0 },
      { x: 10.5, z: 76, yaw: -Math.PI / 2 },
      { x: -10.5, z: -76, yaw: Math.PI / 2 },
      { x: 76, z: 10.5, yaw: Math.PI },
      { x: -76, z: -10.5, yaw: 0 },
    ];
    for (let i = 0; i < boulevardSlots.length; i++) {
      const s = boulevardSlots[i];
      const asset = TOWN_BOULEVARD_ASSETS[Math.floor(rand() * TOWN_BOULEVARD_ASSETS.length)];
      tryPlaceTownProp(s.x, s.z, s.yaw, asset, 'street');
    }

    town.props = props;
  }

  // 4. Farmhouse exterior dressing (outside Yard fence, strictly clear of gate and Road).
  for (let fIdx = 0; fIdx < farmhouses.length; fIdx++) {
    const farm = farmhouses[fIdx];
    const yFrame = localFrame(farm.center, farm.forward);
    const props = [];
    const hw = farm.halfWidth ?? 8;
    const hd = farm.halfDepth ?? 10;
    const backZ = -(hd + 16);

    const farmSlots = [
      { lx: -(hw + 6.5), lz: backZ - 2.0, yaw: rand() * Math.PI * 2, asset: rand() < 0.5 ? 'windmill-low' : 'log_stack' },
      { lx: hw + 6.5, lz: backZ - 2.0, yaw: rand() * Math.PI * 2, asset: 'barrel' },
      { lx: -4.0, lz: backZ - 2.5, yaw: rand() * Math.PI * 2, asset: 'crops_wheatStageB' },
      { lx: 3.5, lz: backZ - 2.5, yaw: rand() * Math.PI * 2, asset: 'crop_pumpkin' },
      { lx: -(hw + 8.5), lz: -2.0, yaw: Math.PI / 2, asset: rand() < 0.5 ? 'fence_simple' : 'fence_planks' },
      { lx: hw + 8.5, lz: -2.5, yaw: -Math.PI / 2, asset: 'stump_round' },
      { lx: -(hw + 8.5), lz: -8.5, yaw: 0, asset: 'bench-short' },
      { lx: hw + 8.5, lz: -8.5, yaw: 0, asset: 'lantern' },
    ];

    for (let i = 0; i < farmSlots.length; i++) {
      const s = farmSlots[i];
      const spec = TOWN_DRESSING_PROP_SPECS[s.asset];
      if (!spec) continue;
      const disp = {
        x: yFrame.right.x * s.lx + yFrame.forward.x * s.lz,
        y: yFrame.right.y * s.lx + yFrame.forward.y * s.lz,
        z: yFrame.right.z * s.lx + yFrame.forward.z * s.lz,
      };
      const facing = rotateInTangentPlane(yFrame.forward, yFrame.up, s.yaw);
      const moved = advanceOnSphere(farm.center, disp, [facing], radius);
      if (
        !isFarmhouseDressingClear(
          moved.pos,
          spec.radius,
          farm,
          roads,
          foundCars,
          foundGuns,
          countrysideLandmarks,
          breakableProps,
          roadShoulderProps,
          props,
          radius,
        )
      ) {
        continue;
      }
      props.push({
        id: `${farm.id}-prop-${props.length}`,
        farmhouseId: farm.id,
        kind: spec.kind,
        asset: s.asset,
        pos: moved.pos,
        forward: moved.vectors[0],
        radius: spec.radius,
        scale: spec.scale,
        solid: spec.solid,
      });
    }

    farm.props = props;
  }
}

function isBreakablePropClear(pos, propRadius, clusterProps, placedBreakables, towns, roads, farmhouses, foundCars, radius) {
  // Keep breakables off paved Road lanes (can sit closer to the shoulder than solid buildings).
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + 1.5) {
    return false;
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    if (greatCircleDistance(pos, t.center, radius) < t.padRadius + propRadius + 8) {
      return false;
    }
  }
  for (let i = 0; i < farmhouses.length; i++) {
    const f = farmhouses[i];
    if (greatCircleDistance(pos, f.center, radius) < f.padRadius + propRadius + 8) {
      return false;
    }
    if (greatCircleDistance(pos, f.gatePos, radius) < propRadius + 12) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < propRadius + 8) {
      return false;
    }
  }
  // Keep clear of solid cluster props so smashing a breakable does not snag a solid collider.
  for (let i = 0; i < clusterProps.length; i++) {
    const sp = clusterProps[i];
    if (greatCircleDistance(pos, sp.pos, radius) < propRadius + (sp.radius ?? 1) + 2.4) {
      return false;
    }
  }
  for (let i = 0; i < placedBreakables.length; i++) {
    const prev = placedBreakables[i];
    if (greatCircleDistance(pos, prev.pos, radius) < propRadius + prev.radius + 1.1) {
      return false;
    }
  }
  return true;
}

function makeBreakableProp(id, clusterId, asset, pos, forward) {
  const spec = BREAKABLE_PROP_SPECS[asset];
  return {
    id,
    clusterId,
    kind: spec.kind,
    asset,
    pos,
    forward,
    radius: spec.radius,
    scale: spec.scale,
    solid: false,
    breakable: true,
    tint: spec.tint,
  };
}

/**
 * Populate roadside landmarks and countryside clusters with deterministic small
 * breakable props (cones, crates, light barriers) distinct from solidProps (ticket #82).
 */
function buildBreakableProps(clusters, towns, roads, farmhouses, foundCars, rand, radius) {
  const allBreakables = [];
  let nextId = 0;

  const pickAsset = (list) => list[Math.floor(rand() * list.length)];

  // Candidate offset templates around roadside landmarks (facing the Road along +z).
  const landmarkBreakableLayouts = [
    (r) => [
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.cones), lx: -3.2, lz: 5.2, yaw: 0 },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.cones), lx: 3.2, lz: 5.2, yaw: 0 },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.crates), lx: 6.4, lz: -2.4, yaw: r() * Math.PI },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.barriers), lx: 0, lz: 5.6, yaw: 0 },
    ],
    (r) => [
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.barriers), lx: -2.6, lz: 5.2, yaw: 0 },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.barriers), lx: 2.6, lz: 5.2, yaw: 0 },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.crates), lx: -6.2, lz: -2.2, yaw: r() * Math.PI },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.crates), lx: 6.0, lz: -2.8, yaw: r() * Math.PI },
    ],
    (r) => [
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.crates), lx: -3.0, lz: 5.0, yaw: r() * Math.PI },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.crates), lx: 0.4, lz: 5.4, yaw: r() * Math.PI },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.cones), lx: 3.6, lz: 5.0, yaw: 0 },
      { asset: pickAsset(BREAKABLE_PROP_ASSETS.barriers), lx: -6.8, lz: 2.0, yaw: Math.PI / 2 },
    ],
  ];

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cluster = clusters[cIdx];
    const clusterBreakables = [];
    const frame = localFrame(cluster.center, cluster.forward);

    if (cluster.kind === 'landmark') {
      const templateFn = landmarkBreakableLayouts[Math.floor(rand() * landmarkBreakableLayouts.length)];
      const slots = templateFn(rand);
      for (let s = 0; s < slots.length; s++) {
        const slot = slots[s];
        const spec = BREAKABLE_PROP_SPECS[slot.asset];
        const pose = placeInTown(cluster.center, frame, slot.lx, slot.lz, slot.yaw, radius);
        if (!isBreakablePropClear(pose.pos, spec.radius, cluster.props, clusterBreakables, towns, roads, farmhouses, foundCars, radius)) {
          continue;
        }
        const prop = makeBreakableProp(`brk-prop-${nextId++}`, cluster.id, slot.asset, pose.pos, pose.forward);
        clusterBreakables.push(prop);
        allBreakables.push(prop);
      }
    }

    cluster.breakables = clusterBreakables;
  }

  return allBreakables;
}

/**
 * Place lone countryside farmhouses along inter-Town Roads, each with a fenced
 * Yard whose gate opens directly onto the Road, a flat terrain pad, and a few
 * countryside trees (ticket #46).
 */
function buildFarmhouses(towns, roads, foundCars, terrain, rand, radius, seed = 0) {
  const farmhouses = [];
  let nextId = 0;
  const gateOffset = ROAD_WIDTH * 0.5 + 1.5; // 7.5 m from Road centerline

  for (const road of roads) {
    const dir = tangentDirection(road.startPos, road.endPos);
    if (!dir) continue;
    const otherRoads = roads.filter((r) => r.id !== road.id);
    const desired = rand() < 0.5 ? 1 : 2;
    const fracs = desired === 1
      ? [0.42 + rand() * 0.16]
      : [0.26 + rand() * 0.12, 0.62 + rand() * 0.12];

    for (const frac of fracs) {
      const distAlong = road.length * frac;
      const along = advanceOnSphere(
        road.startPos,
        { x: dir.x * distAlong, y: dir.y * distAlong, z: dir.z * distAlong },
        [dir],
        radius,
      );
      const rFrame = localFrame(along.pos, along.vectors[0]);
      const sideSign = rand() < 0.5 ? 1 : -1;
      // Gate faces back toward the Road centerline (-sideSign * right).
      const gateForward = {
        x: -rFrame.right.x * sideSign,
        y: -rFrame.right.y * sideSign,
        z: -rFrame.right.z * sideSign,
      };
      const gateMoved = advanceOnSphere(
        along.pos,
        {
          x: rFrame.right.x * gateOffset * sideSign,
          y: rFrame.right.y * gateOffset * sideSign,
          z: rFrame.right.z * gateOffset * sideSign,
        },
        [gateForward],
        radius,
      );
      const gateToDoor = 12 + Math.floor(rand() * 7); // 12 - 18 m (strictly inside 10-20 m)
      const houseAsset = TOWN_BUILDING_ASSETS.farmhouses[Math.floor(rand() * TOWN_BUILDING_ASSETS.farmhouses.length)];
      const customerAsset = TOWN_BUILDING_ASSETS.customers[Math.floor(rand() * TOWN_BUILDING_ASSETS.customers.length)];
      const farmBiome = sampleYardCenterBiome(seed, gateMoved.pos, gateMoved.vectors[0], gateToDoor, radius);
      const yard = createYardSpec({
        id: `customer-farmhouse-${nextId}`,
        location: 'farmhouse',
        roadId: road.id,
        biome: farmBiome,
        gatePos: gateMoved.pos,
        gateForward: gateMoved.vectors[0],
        gateToDoor,
        houseAsset,
        customerAsset,
        radius,
      });

      // Stay well clear of Towns, other Roads, Found Cars, and other farmhouses.
      let clear = true;
      for (const town of towns) {
        if (greatCircleDistance(town.center, yard.center, radius) < TOWN_PAD_RADIUS + 70) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      if (minDistToRoads(yard.center, otherRoads, radius) < ROAD_BUILDING_CLEARANCE + 12) continue;
      if (minDistToRoads(yard.housePos, otherRoads, radius) < ROAD_BUILDING_CLEARANCE + 12) continue;
      for (const fc of foundCars) {
        if (greatCircleDistance(fc.pos, yard.center, radius) < 26) { clear = false; break; }
        if (greatCircleDistance(fc.pos, yard.gatePos, radius) < 16) { clear = false; break; }
      }
      if (!clear) continue;
      for (const prev of farmhouses) {
        if (greatCircleDistance(prev.center, yard.center, radius) < 55) { clear = false; break; }
      }
      if (!clear) continue;

      // Place 2-3 countryside trees outside the Yard fence around the farmhouse.
      const yFrame = localFrame(yard.center, yard.forward);
      const treeOffsets = [
        { lx: -(yard.halfWidth + 4.5), lz: -yard.halfDepth - 3 },
        { lx: yard.halfWidth + 4.5, lz: -yard.halfDepth - 2 },
        { lx: (rand() < 0.5 ? -1 : 1) * (yard.halfWidth + 5), lz: 2 },
      ];
      const trees = treeOffsets.map((o) => {
        const disp = {
          x: yFrame.right.x * o.lx + yFrame.forward.x * o.lz,
          y: yFrame.right.y * o.lx + yFrame.forward.y * o.lz,
          z: yFrame.right.z * o.lx + yFrame.forward.z * o.lz,
        };
        const facing = rotateInTangentPlane(yFrame.forward, yFrame.up, rand() * Math.PI * 2);
        const moved = advanceOnSphere(yard.center, disp, [facing], radius);
        const asset = TOWN_BUILDING_ASSETS.trees[Math.floor(rand() * TOWN_BUILDING_ASSETS.trees.length)];
        return { kind: 'tree', asset, pos: moved.pos, forward: moved.vectors[0] };
      });

      const padHeight = sampleTerrainHeight(terrain, yard.center);
      nextId++;
      farmhouses.push({
        ...yard,
        padRadius: FARMHOUSE_PAD_RADIUS,
        blendRadius: FARMHOUSE_PAD_RADIUS + FARMHOUSE_PAD_BLEND,
        padHeight,
        trees,
      });
    }
  }

  return farmhouses;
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

  // Check Town plazas and main cross-streets first (matches visual plaza + cross-streets).
  for (let i = 0; i < layout.towns.length; i++) {
    const t = layout.towns[i];
    const dist = greatCircleDistance(u, t.center, radius);
    if (dist <= TOWN_ROAD_RADIUS) return true;
    if (dist <= TOWN_STREET_HALF_LEN) {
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

/**
 * Merge multiple indexed geometry chunks (`positions`, `normals`, `uvs`, `indices`)
 * into one single draw-call buffer.
 */
function mergeGeometryParts(parts) {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of parts) {
    totalVerts += p.positions.length / 3;
    totalIndices += p.indices.length;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const p of parts) {
    positions.set(p.positions, vOff * 3);
    normals.set(p.normals, vOff * 3);
    uvs.set(p.uvs, vOff * 2);
    for (let k = 0; k < p.indices.length; k++) {
      indices[iOff + k] = p.indices[k] + vOff;
    }
    vOff += p.positions.length / 3;
    iOff += p.indices.length;
  }
  return { positions, normals, uvs, indices };
}

/**
 * Build a single merged spherical-surface mesh for one Town's central plaza
 * and N-S / E-W cross-streets. Every vertex hugs `terrainSurfacePoint`, so
 * streets never float above the curved sphere and render in 1 draw call.
 */
export function buildTownStreetsData(terrain, town, opts = {}) {
  const radius = terrain.radius;
  const surfaceOffset = opts.surfaceOffset ?? ROAD_SURFACE_OFFSET * 0.8;
  const frame = localFrame(town.center, town.forward);
  const halfLen = TOWN_STREET_HALF_LEN;

  // Curved N-S and E-W cross-street ribbons hugging the sphere.
  const nEnd = moveOnSphere(town.center, { x: frame.forward.x * halfLen, y: frame.forward.y * halfLen, z: frame.forward.z * halfLen }, radius);
  const sEnd = moveOnSphere(town.center, { x: -frame.forward.x * halfLen, y: -frame.forward.y * halfLen, z: -frame.forward.z * halfLen }, radius);
  const eEnd = moveOnSphere(town.center, { x: frame.right.x * halfLen, y: frame.right.y * halfLen, z: frame.right.z * halfLen }, radius);
  const wEnd = moveOnSphere(town.center, { x: -frame.right.x * halfLen, y: -frame.right.y * halfLen, z: -frame.right.z * halfLen }, radius);

  const nsRibbon = buildRoadRibbonData(
    terrain,
    { startPos: sEnd, endPos: nEnd, length: halfLen * 2, width: ROAD_WIDTH },
    { stepMeters: 14, surfaceOffset },
  );
  const ewRibbon = buildRoadRibbonData(
    terrain,
    { startPos: wEnd, endPos: eEnd, length: halfLen * 2, width: ROAD_WIDTH },
    { stepMeters: 14, surfaceOffset: surfaceOffset + 0.01 },
  );

  // Spherical plaza fan (radius = TOWN_ROAD_RADIUS) conforming to the terrain.
  const segs = 24;
  const plazaPositions = new Float32Array((segs + 1) * 3);
  const plazaNormals = new Float32Array((segs + 1) * 3);
  const plazaUvs = new Float32Array((segs + 1) * 2);
  const plazaIndices = new Uint16Array(segs * 3);

  const cPt = terrainSurfacePoint(terrain, town.center, surfaceOffset + 0.02);
  const cN = sampleTerrainNormal(terrain, town.center);
  plazaPositions[0] = cPt.x;
  plazaPositions[1] = cPt.y;
  plazaPositions[2] = cPt.z;
  plazaNormals[0] = cN.x;
  plazaNormals[1] = cN.y;
  plazaNormals[2] = cN.z;
  plazaUvs[0] = 0.5;
  plazaUvs[1] = 0.5;

  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const disp = {
      x: (frame.right.x * cos + frame.forward.x * sin) * TOWN_ROAD_RADIUS,
      y: (frame.right.y * cos + frame.forward.y * sin) * TOWN_ROAD_RADIUS,
      z: (frame.right.z * cos + frame.forward.z * sin) * TOWN_ROAD_RADIUS,
    };
    const pos = moveOnSphere(town.center, disp, radius);
    const pt = terrainSurfacePoint(terrain, pos, surfaceOffset + 0.02);
    const n = sampleTerrainNormal(terrain, pos);
    const vi = (i + 1) * 3;
    plazaPositions[vi] = pt.x;
    plazaPositions[vi + 1] = pt.y;
    plazaPositions[vi + 2] = pt.z;
    plazaNormals[vi] = n.x;
    plazaNormals[vi + 1] = n.y;
    plazaNormals[vi + 2] = n.z;
    plazaUvs[(i + 1) * 2] = 0.5 + 0.5 * cos;
    plazaUvs[(i + 1) * 2 + 1] = 0.5 + 0.5 * sin;

    const next = i + 1 < segs ? i + 2 : 1;
    // Outward CCW winding when viewed from outside the sphere (right x forward = +up).
    plazaIndices[i * 3] = 0;
    plazaIndices[i * 3 + 1] = i + 1;
    plazaIndices[i * 3 + 2] = next;
  }

  return mergeGeometryParts([
    nsRibbon,
    ewRibbon,
    { positions: plazaPositions, normals: plazaNormals, uvs: plazaUvs, indices: plazaIndices },
  ]);
}

function isExternalLandmarkPointClear(
  pos,
  propRadius,
  towns,
  roads,
  farmhouses,
  customers,
  foundCars,
  foundGuns,
  hqStart,
  countrysideLandmarks,
  breakableProps,
  roadShoulderProps,
  placedLandmarks,
  radius,
) {
  if (minDistToRoads(pos, roads, radius) < ROAD_WIDTH * 0.5 + propRadius + 3.5) {
    return false;
  }
  if (hqStart && withinChordDistance(pos, hqStart.pos, propRadius + 14, radius)) {
    return false;
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    if (withinChordDistance(pos, t.center, t.padRadius + propRadius + 12, radius)) {
      return false;
    }
  }
  for (let i = 0; i < farmhouses.length; i++) {
    const fh = farmhouses[i];
    if (withinChordDistance(pos, fh.center, fh.padRadius + propRadius + 14, radius)) {
      return false;
    }
  }
  for (let i = 0; i < customers.length; i++) {
    const cy = customers[i];
    if (withinChordDistance(pos, cy.center, 45, radius) && overlapsYardFootprint(cy, pos, propRadius + 2.5, radius)) {
      return false;
    }
    if (cy.gatePos && withinChordDistance(pos, cy.gatePos, propRadius + 13.0, radius)) {
      return false;
    }
    if (cy.roadApproachPos && withinChordDistance(pos, cy.roadApproachPos, propRadius + 8.5, radius)) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (withinChordDistance(pos, foundCars[i].pos, propRadius + 9.0, radius)) {
      return false;
    }
  }
  for (let i = 0; i < foundGuns.length; i++) {
    if (withinChordDistance(pos, foundGuns[i].pos, propRadius + 7.5, radius)) {
      return false;
    }
  }
  for (let i = 0; i < (countrysideLandmarks ?? []).length; i++) {
    const lm = countrysideLandmarks[i];
    if (!withinChordDistance(pos, lm.center, (lm.radius ?? 10) + propRadius + 12, radius)) continue;
    for (const lp of lm.props ?? []) {
      if (withinChordDistance(pos, lp.pos, propRadius + (lp.radius ?? 1.5) + 4.5, radius)) {
        return false;
      }
    }
  }
  for (let i = 0; i < (breakableProps ?? []).length; i++) {
    const bp = breakableProps[i];
    if (withinChordDistance(pos, bp.pos, propRadius + (bp.radius ?? 0.85) + 2.5, radius)) {
      return false;
    }
  }
  for (let i = 0; i < (roadShoulderProps ?? []).length; i++) {
    const sp = roadShoulderProps[i];
    if (withinChordDistance(pos, sp.pos, propRadius + (sp.radius ?? 1.0) + 3.0, radius)) {
      return false;
    }
  }
  for (let i = 0; i < (placedLandmarks ?? []).length; i++) {
    const prev = placedLandmarks[i];
    const minSep = (prev.exclusionRadius ?? 18) + propRadius + 16;
    if (withinChordDistance(pos, prev.center, minSep, radius)) {
      return false;
    }
  }
  return true;
}

const VERTICAL_COMPLEX_BLUEPRINT = [
  // Story 2 structural piers (clear 21 m underpass span across lx = 0)
  { asset: 'supports-wide', lx: -22.0, lz: 0.0, yaw: Math.PI / 2, yOffset: 0, radius: 1.6, scale: 1.22, solid: true, kind: 'structure' },
  { asset: 'supports-wide', lx: -10.5, lz: 0.0, yaw: Math.PI / 2, yOffset: 0, radius: 1.6, scale: 1.22, solid: true, kind: 'structure' },
  { asset: 'supports-wide', lx: 10.5, lz: 0.0, yaw: Math.PI / 2, yOffset: 0, radius: 1.6, scale: 1.22, solid: true, kind: 'structure' },
  { asset: 'supports-wide', lx: 22.0, lz: 0.0, yaw: Math.PI / 2, yOffset: 0, radius: 1.6, scale: 1.22, solid: true, kind: 'structure' },
  // Merge landing support + diagonal ramp support
  { asset: 'supports-wide', lx: 8.2, lz: 5.0, yaw: 0, yOffset: 0, radius: 1.4, scale: 1.22, solid: true, kind: 'structure' },
  { asset: 'supports-wide-diagonal', lx: 15.0, lz: 5.0, yaw: Math.PI / 2, yOffset: 0, radius: 1.3, scale: 0.72, solid: true, kind: 'structure' },
  // Overhead lights gantry mounted atop Story 2 expressway deck
  { asset: 'overheadLights', lx: 0.0, lz: 0.0, yaw: Math.PI / 2, yOffset: STORY2_DECK_HEIGHT, radius: 1.2, scale: 0.45, solid: false, kind: 'structure' },
  // Story 3 flat-roof pad warehouse + rooftop solar panel array
  { asset: 'building-d', lx: -14.0, lz: 9.0, yaw: 0, yOffset: 0, radius: 4.5, scale: 1.0, solid: true, kind: 'structure' },
  { asset: 'solar-panel-landscape-group', lx: -15.4, lz: 10.2, yaw: 0, yOffset: STORY3_ROOFTOP_HEIGHT, radius: 1.2, scale: 0.52, solid: false, kind: 'structure' },
  // 3-tier stacked Pit Complex (pitsGarage -> pitsOffice -> pitsOfficeRoof)
  { asset: 'pitsGarage', lx: 16.5, lz: -11.0, yaw: -Math.PI / 2, yOffset: 0, radius: 3.6, scale: 0.42, solid: true, kind: 'structure' },
  { asset: 'pitsOffice', lx: 16.5, lz: -11.0, yaw: -Math.PI / 2, yOffset: 3.4, radius: 3.2, scale: 0.45, solid: false, kind: 'structure' },
  { asset: 'pitsOfficeRoof', lx: 16.5, lz: -11.0, yaw: -Math.PI / 2, yOffset: 6.3, radius: 3.0, scale: 0.35, solid: false, kind: 'structure' },
  // Grandstand, water-tower, spinning windmill, and stacked freight containers
  { asset: 'grandStandCovered', lx: 1.5, lz: -13.0, yaw: 0, yOffset: 0, radius: 3.6, scale: 0.4, solid: true, kind: 'structure' },
  { asset: 'water-tower', lx: -16.0, lz: -13.0, yaw: 0, yOffset: 0, radius: 2.5, scale: 0.85, solid: true, kind: 'structure' },
  { asset: 'windmill', lx: -25.0, lz: -11.0, yaw: -0.45, yOffset: 0, radius: 2.2, scale: 0.92, solid: true, kind: 'structure', spinning: true },
  { asset: 'shipping-container-a', lx: -3.5, lz: 11.5, yaw: Math.PI / 2, yOffset: 0, radius: 2.2, scale: 0.82, solid: true, kind: 'structure' },
  { asset: 'shipping-container-b', lx: -3.5, lz: 11.5, yaw: Math.PI / 2, yOffset: 2.35, radius: 2.0, scale: 0.82, solid: false, kind: 'structure' },
];

function buildVerticalLandmarks(
  seed,
  towns,
  roads,
  farmhouses,
  customers,
  foundCars,
  foundGuns,
  hqStart,
  countrysideLandmarks,
  breakableProps,
  roadShoulderProps,
  terrain,
  rand,
  radius,
) {
  const landmarks = [];
  const targetCount = 5;
  const exclusionRadius = 32;
  const padRadius = 34;
  const blendRadius = 50;

  // Prioritize corridors near HQ (Town 0) first, then distribute across inter-Town Roads.
  const orderedRoads = [...roads].sort((a, b) => {
    const aHq = a.from === 0 || a.to === 0 ? 0 : 1;
    const bHq = b.from === 0 || b.to === 0 ? 0 : 1;
    return aHq - bHq;
  });

  const tryPlaceAtAnchor = (anchorPos, anchorForward, roadId) => {
    // Fast anchor-level broadphase skip before testing individual props.
    for (let i = 0; i < towns.length; i++) {
      if (withinChordDistance(anchorPos, towns[i].center, towns[i].padRadius + exclusionRadius + 6, radius)) return false;
    }
    for (let i = 0; i < landmarks.length; i++) {
      if (withinChordDistance(anchorPos, landmarks[i].center, exclusionRadius * 2 + 24, radius)) return false;
    }
    const reach = exclusionRadius + 24;
    const nearFarmhouses = farmhouses.filter((f) => withinChordDistance(anchorPos, f.center, reach + f.padRadius, radius));
    const nearCustomers = customers.filter((c) => withinChordDistance(anchorPos, c.center, reach + 30, radius));
    const nearCars = foundCars.filter((c) => withinChordDistance(anchorPos, c.pos, reach, radius));
    const nearGuns = foundGuns.filter((g) => withinChordDistance(anchorPos, g.pos, reach, radius));
    const nearCountryside = (countrysideLandmarks ?? []).filter((l) => withinChordDistance(anchorPos, l.center, reach + (l.radius ?? 10), radius));
    const nearBreakables = (breakableProps ?? []).filter((b) => withinChordDistance(anchorPos, b.pos, reach, radius));
    const nearShoulders = (roadShoulderProps ?? []).filter((s) => withinChordDistance(anchorPos, s.pos, reach, radius));

    const frame = localFrame(anchorPos, anchorForward);
    const candidateProps = [];
    const id = `vertical-landmark-${landmarks.length}`;
    for (let i = 0; i < VERTICAL_COMPLEX_BLUEPRINT.length; i++) {
      const spec = VERTICAL_COMPLEX_BLUEPRINT[i];
      const pose = placeInTown(anchorPos, frame, spec.lx, spec.lz, spec.yaw, radius);
      if (
        spec.yOffset < 1.0 &&
        !isExternalLandmarkPointClear(
          pose.pos,
          spec.radius,
          towns,
          roads,
          nearFarmhouses,
          nearCustomers,
          nearCars,
          nearGuns,
          hqStart,
          nearCountryside,
          nearBreakables,
          nearShoulders,
          landmarks,
          radius,
        )
      ) {
        return false;
      }
      candidateProps.push({
        id: `${id}-prop-${i}`,
        landmarkId: id,
        asset: spec.asset,
        kind: spec.kind,
        pos: pose.pos,
        forward: pose.forward,
        localX: spec.lx,
        localZ: spec.lz,
        yOffset: spec.yOffset,
        radius: spec.radius,
        scale: spec.scale,
        solid: spec.solid,
        spinning: Boolean(spec.spinning),
      });
    }

    // Also verify the elevated deck centerline and ramp entry stay well clear of all Roads/Yards.
    const rampStart = placeInTown(anchorPos, frame, 22.0, 5.0, -Math.PI / 2, radius);
    const rampMid = placeInTown(anchorPos, frame, 16.25, 5.0, -Math.PI / 2, radius);
    const rampEnd = placeInTown(anchorPos, frame, 10.5, 5.0, -Math.PI / 2, radius);
    const roofPose = placeInTown(anchorPos, frame, -14.0, 9.0, 0, radius);
    const deckLeft = placeInTown(anchorPos, frame, -26.0, 0.0, 0, radius);
    const deckRight = placeInTown(anchorPos, frame, 26.0, 0.0, 0, radius);
    for (const checkPos of [anchorPos, rampStart.pos, rampMid.pos, rampEnd.pos, roofPose.pos, deckLeft.pos, deckRight.pos]) {
      if (
        !isExternalLandmarkPointClear(
          checkPos,
          3.2,
          towns,
          roads,
          nearFarmhouses,
          nearCustomers,
          nearCars,
          nearGuns,
          hqStart,
          nearCountryside,
          nearBreakables,
          nearShoulders,
          landmarks,
          radius,
        )
      ) {
        return false;
      }
    }

    const padHeight = sampleTerrainHeight(terrain, anchorPos);
    const biome = sampleBiome(seed, anchorPos).primary;
    landmarks.push({
      id,
      roadId,
      biome,
      center: anchorPos,
      forward: frame.forward,
      padHeight,
      padRadius,
      blendRadius,
      exclusionRadius,
      deck: {
        pos: anchorPos,
        forward: frame.forward,
        length: STORY2_DECK_LENGTH,
        width: STORY2_DECK_WIDTH,
        heightOffset: STORY2_DECK_HEIGHT,
        minX: -26.0,
        maxX: 26.0,
        minZ: -3.2,
        maxZ: 3.2,
      },
      ramp: {
        startPos: rampStart.pos,
        midPos: rampMid.pos,
        endPos: rampEnd.pos,
        forward: rampStart.forward,
        startX: 22.0,
        endX: 10.5,
        z: 5.0,
        width: 3.4,
        startHeight: 0,
        endHeight: STORY2_DECK_HEIGHT,
        mergeMinX: 6.0,
        mergeMaxX: 10.5,
      },
      skyRamp: {
        x: -14.0,
        width: 3.6,
        startZ: 3.2,
        endZ: 6.0,
        startHeight: STORY2_DECK_HEIGHT,
        endHeight: STORY3_ROOFTOP_HEIGHT,
      },
      rooftopPad: {
        asset: 'building-d',
        pos: roofPose.pos,
        forward: roofPose.forward,
        localX: -14.0,
        localZ: 9.0,
        halfWidth: 3.6,
        halfDepth: 3.6,
        heightOffset: STORY3_ROOFTOP_HEIGHT,
      },
      props: candidateProps,
    });
    return true;
  };

  for (let rIdx = 0; rIdx < orderedRoads.length && landmarks.length < targetCount; rIdx++) {
    const road = orderedRoads[rIdx];
    const dir = tangentDirection(road.startPos, road.endPos);
    if (!dir) continue;
    const isHqRoad = road.from === 0 || road.to === 0;
    const baseDist = isHqRoad
      ? (road.from === 0 ? 195 + rand() * 55 : road.length - (195 + rand() * 55))
      : road.length * (0.32 + rand() * 0.36);
    const candidateDists = [baseDist, road.length * 0.5, road.length * 0.25, road.length * 0.75];
    let placed = false;
    for (let dIdx = 0; dIdx < candidateDists.length && !placed; dIdx++) {
      const distAlong = Math.max(TOWN_PAD_RADIUS + 85, Math.min(road.length - TOWN_PAD_RADIUS - 85, candidateDists[dIdx]));
      const along = advanceOnSphere(
        road.startPos,
        { x: dir.x * distAlong, y: dir.y * distAlong, z: dir.z * distAlong },
        [dir],
        radius,
      );
      const rFrame = localFrame(along.pos, along.vectors[0]);
      const firstSide = rand() < 0.5 ? 1 : -1;
      for (const sideSign of [firstSide, -firstSide]) {
        const offset = 58 + rand() * 14;
        const moved = advanceOnSphere(
          along.pos,
          {
            x: rFrame.right.x * offset * sideSign,
            y: rFrame.right.y * offset * sideSign,
            z: rFrame.right.z * offset * sideSign,
          },
          [rFrame.forward],
          radius,
        );
        if (tryPlaceAtAnchor(moved.pos, moved.vectors[0], road.id)) {
          placed = true;
          break;
        }
      }
    }
  }

  return landmarks;
}

const BIOME_LANDMARK_RECIPES = {
  'pine-forest': {
    theme: 'ranger-lookout',
    exclusionRadius: 16,
    items: [
      { asset: 'tent_smallClosed', lx: 0, lz: 0, yaw: 0, radius: 2.4, scale: 1.1, solid: true, kind: 'structure' },
      { asset: 'campfire_stones', lx: 0, lz: 4.6, yaw: 0, radius: 0.9, scale: 1.25, solid: false, kind: 'clutter' },
      { asset: 'tree_pineTallA', lx: -6.8, lz: -4.2, yaw: 0.4, radius: 1.5, scale: 1.15, solid: true, kind: 'tree' },
      { asset: 'tree_pineTallA', lx: 7.2, lz: -3.5, yaw: 2.1, radius: 1.5, scale: 1.1, solid: true, kind: 'tree' },
      { asset: 'log_stack', lx: 6.4, lz: 4.0, yaw: 0.6, radius: 1.2, scale: 1.05, solid: true, kind: 'structure' },
    ],
  },
  'rocky-highlands': {
    theme: 'canyon-arch',
    exclusionRadius: 16,
    items: [
      { asset: 'rock_tallA', lx: -5.5, lz: 0, yaw: 0.2, radius: 2.2, scale: 1.25, solid: true, kind: 'rock' },
      { asset: 'rock_tallB', lx: 5.5, lz: 0, yaw: 1.4, radius: 2.2, scale: 1.25, solid: true, kind: 'rock' },
      { asset: 'stone_tallA', lx: 0, lz: -6.5, yaw: 0.8, radius: 2.0, scale: 1.2, solid: true, kind: 'rock' },
      { asset: 'bridge_stone', lx: 0, lz: 6.2, yaw: 0, radius: 2.2, scale: 1.05, solid: true, kind: 'structure' },
    ],
  },
  'managed-farmland': {
    theme: 'windmill-farm',
    exclusionRadius: 18,
    items: [
      { asset: 'windmill', lx: 0, lz: -2.0, yaw: 0.3, radius: 2.4, scale: 0.92, solid: true, kind: 'structure', spinning: true },
      { asset: 'windmill-low', lx: 8.2, lz: 2.0, yaw: -0.4, radius: 2.2, scale: 0.95, solid: true, kind: 'structure' },
      { asset: 'crop_pumpkin', lx: -5.5, lz: 4.5, yaw: 0.2, radius: 0.8, scale: 1.2, solid: false, kind: 'clutter' },
      { asset: 'crops_cornStageD', lx: -3.2, lz: 5.8, yaw: 0, radius: 0.8, scale: 1.2, solid: false, kind: 'clutter' },
      { asset: 'crops_cornStageD', lx: 2.8, lz: 5.8, yaw: 0, radius: 0.8, scale: 1.2, solid: false, kind: 'clutter' },
    ],
  },
  'suburban-outskirts': {
    theme: 'pocket-park',
    exclusionRadius: 18,
    items: [
      { asset: 'grandStandCovered', lx: 0, lz: -4.5, yaw: 0, radius: 3.6, scale: 0.38, solid: true, kind: 'structure' },
      { asset: 'tree-large', lx: -8.0, lz: 2.5, yaw: 0.5, radius: 1.4, scale: 1.1, solid: true, kind: 'tree' },
      { asset: 'tree-large', lx: 8.0, lz: 2.5, yaw: 1.8, radius: 1.4, scale: 1.1, solid: true, kind: 'tree' },
      { asset: 'bench', lx: -3.2, lz: 5.0, yaw: 0, radius: 0.85, scale: 1.1, solid: false, kind: 'clutter' },
      { asset: 'planter', lx: 3.2, lz: 5.0, yaw: 0, radius: 0.85, scale: 1.05, solid: false, kind: 'clutter' },
      { asset: 'lantern', lx: 0, lz: 6.0, yaw: 0, radius: 0.55, scale: 1.1, solid: false, kind: 'clutter' },
    ],
  },
  'industrial-yard': {
    theme: 'industrial-expressway',
    exclusionRadius: 20,
    items: [
      { asset: 'building-d', lx: 0, lz: -2.0, yaw: 0, radius: 4.5, scale: 0.95, solid: true, kind: 'structure' },
      { asset: 'water-tower', lx: -10.5, lz: -2.0, yaw: 0, radius: 2.5, scale: 0.85, solid: true, kind: 'structure' },
      { asset: 'chimney-large', lx: 10.5, lz: -2.0, yaw: 0, radius: 2.4, scale: 0.95, solid: true, kind: 'structure' },
      { asset: 'shipping-container-a', lx: -6.0, lz: 8.0, yaw: Math.PI / 2, radius: 2.2, scale: 0.85, solid: true, kind: 'structure' },
      { asset: 'shipping-container-b', lx: -6.0, lz: 8.0, yaw: Math.PI / 2, yOffset: 2.35, radius: 2.0, scale: 0.85, solid: false, kind: 'structure' },
      { asset: 'shipping-container-c', lx: 6.0, lz: 8.0, yaw: Math.PI / 2, radius: 2.2, scale: 0.85, solid: true, kind: 'structure' },
    ],
  },
};

function buildBiomeLandmarks(
  seed,
  towns,
  roads,
  farmhouses,
  customers,
  foundCars,
  foundGuns,
  hqStart,
  countrysideLandmarks,
  breakableProps,
  roadShoulderProps,
  verticalLandmarks,
  rand,
  radius,
) {
  const landmarks = [];
  const countsByBiome = Object.fromEntries(BIOME_IDS.map((b) => [b, 0]));
  const perBiomeTarget = 2;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const spinOffset = rand() * Math.PI * 2;
  const maxSamples = 260;
  const placedAll = [...(verticalLandmarks ?? [])];

  for (let s = 0; s < maxSamples; s++) {
    if (BIOME_IDS.every((b) => countsByBiome[b] >= perBiomeTarget)) break;
    const y = 1 - ((s + 0.5) / maxSamples) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * s + spinOffset;
    const center = normalize({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });
    const biome = sampleBiome(seed, center).primary;
    if (countsByBiome[biome] >= perBiomeTarget) continue;

    const recipe = BIOME_LANDMARK_RECIPES[biome];
    if (!recipe) continue;
    const reach = recipe.exclusionRadius + 24;
    let anchorBlocked = false;
    for (let i = 0; i < towns.length; i++) {
      if (withinChordDistance(center, towns[i].center, towns[i].padRadius + recipe.exclusionRadius + 10, radius)) {
        anchorBlocked = true;
        break;
      }
    }
    if (anchorBlocked) continue;
    for (let i = 0; i < placedAll.length; i++) {
      if (withinChordDistance(center, placedAll[i].center, (placedAll[i].exclusionRadius ?? 18) + recipe.exclusionRadius + 16, radius)) {
        anchorBlocked = true;
        break;
      }
    }
    if (anchorBlocked) continue;
    const nearFarmhouses = farmhouses.filter((f) => withinChordDistance(center, f.center, reach + f.padRadius, radius));
    const nearCustomers = customers.filter((c) => withinChordDistance(center, c.center, reach + 30, radius));
    const nearCars = foundCars.filter((c) => withinChordDistance(center, c.pos, reach, radius));
    const nearGuns = foundGuns.filter((g) => withinChordDistance(center, g.pos, reach, radius));
    const nearCountryside = (countrysideLandmarks ?? []).filter((l) => withinChordDistance(center, l.center, reach + (l.radius ?? 10), radius));
    const nearBreakables = (breakableProps ?? []).filter((b) => withinChordDistance(center, b.pos, reach, radius));
    const nearShoulders = (roadShoulderProps ?? []).filter((s) => withinChordDistance(center, s.pos, reach, radius));

    const baseFrame = localFrame(center);
    const yaw = rand() * Math.PI * 2;
    const forward = rotateInTangentPlane(baseFrame.forward, baseFrame.up, yaw);
    const frame = localFrame(center, forward);

    const id = `biome-landmark-${biome}-${countsByBiome[biome]}`;
    const props = [];
    let ok = true;
    for (let i = 0; i < recipe.items.length; i++) {
      const item = recipe.items[i];
      const pose = placeInTown(center, frame, item.lx, item.lz, item.yaw, radius);
      const yOffset = item.yOffset ?? 0;
      if (
        yOffset < 1.0 &&
        !isExternalLandmarkPointClear(
          pose.pos,
          item.radius,
          towns,
          roads,
          nearFarmhouses,
          nearCustomers,
          nearCars,
          nearGuns,
          hqStart,
          nearCountryside,
          nearBreakables,
          nearShoulders,
          placedAll,
          radius,
        )
      ) {
        ok = false;
        break;
      }
      props.push({
        id: `${id}-prop-${i}`,
        landmarkId: id,
        biome,
        asset: item.asset,
        kind: item.kind,
        pos: pose.pos,
        forward: pose.forward,
        yOffset,
        radius: item.radius,
        scale: item.scale,
        solid: item.solid,
        spinning: Boolean(item.spinning),
      });
    }
    if (!ok) continue;

    const entry = {
      id,
      biome,
      theme: recipe.theme,
      center,
      forward,
      exclusionRadius: recipe.exclusionRadius,
      props,
    };
    landmarks.push(entry);
    placedAll.push(entry);
    countsByBiome[biome] += 1;
  }

  return landmarks;
}

/**
 * Pure surface-elevation query for multi-story procedural vertical landmarks
 * (Story 2 elevated expressways, drivable merge ramps, Story 2->3 sky-ramps,
 * and Story 3 building-d rooftop pads).
 * @param {{ verticalLandmarks?: Array<any> } | null} layout
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [currentAltitude]
 * @param {number} [radius]
 */
export function sampleVerticalSurfaceHeight(
  layout,
  pos,
  currentAltitude = 0,
  radius = PLANET_RADIUS,
) {
  const vls = layout?.verticalLandmarks;
  if (!pos || !Array.isArray(vls) || vls.length === 0) {
    return { onStructure: false, surfaceKind: 'ground', heightOffset: 0, slope: 0, landmarkId: null };
  }

  for (let i = 0; i < vls.length; i++) {
    const vl = vls[i];
    if (!vl?.center || dot(pos, vl.center) <= 0) continue;
    if (!withinChordDistance(pos, vl.center, (vl.exclusionRadius ?? 32) + 6, radius)) continue;

    const frame = localFrame(vl.center, vl.forward);
    const dx = pos.x - vl.center.x;
    const dy = pos.y - vl.center.y;
    const dz = pos.z - vl.center.z;
    const lx = (dx * frame.right.x + dy * frame.right.y + dz * frame.right.z) * radius;
    const lz = (dx * frame.forward.x + dy * frame.forward.y + dz * frame.forward.z) * radius;

    // 1. Parallel merge ramp (climbs smoothly from 0 m at startX to 5.6 m at endX).
    const r = vl.ramp;
    if (r && Math.abs(lz - r.z) <= r.width * 0.55 && lx >= r.endX && lx <= r.startX) {
      const run = Math.max(0.01, r.startX - r.endX);
      const t = Math.max(0, Math.min(1, (r.startX - lx) / run));
      const h = r.startHeight + t * (r.endHeight - r.startHeight);
      if (currentAltitude >= h - 2.2 && currentAltitude <= h + 2.5) {
        return {
          onStructure: true,
          surfaceKind: 'ramp',
          heightOffset: h,
          slope: (r.endHeight - r.startHeight) / run,
          landmarkId: vl.id,
        };
      }
    }

    // 2. Story 2 -> Story 3 sky-ramp.
    const sr = vl.skyRamp;
    if (sr && Math.abs(lx - sr.x) <= sr.width * 0.55 && lz >= sr.startZ && lz <= sr.endZ) {
      const run = Math.max(0.01, sr.endZ - sr.startZ);
      const t = Math.max(0, Math.min(1, (lz - sr.startZ) / run));
      const h = sr.startHeight + t * (sr.endHeight - sr.startHeight);
      if (currentAltitude >= h - 2.2 && currentAltitude <= h + 2.5) {
        return {
          onStructure: true,
          surfaceKind: 'ramp',
          heightOffset: h,
          slope: (sr.endHeight - sr.startHeight) / run,
          landmarkId: vl.id,
        };
      }
    }

    // 3. Story 3 rooftop pad (only when elevated near rooftop height).
    const rp = vl.rooftopPad;
    if (
      rp &&
      Math.abs(lx - rp.localX) <= rp.halfWidth &&
      Math.abs(lz - rp.localZ) <= rp.halfDepth &&
      currentAltitude >= rp.heightOffset - 1.8
    ) {
      return {
        onStructure: true,
        surfaceKind: 'rooftop',
        heightOffset: rp.heightOffset,
        slope: 0,
        landmarkId: vl.id,
      };
    }

    // 4. Story 2 expressway deck + merge landing (only when elevated above underpass).
    const d = vl.deck;
    const onMainDeck = d && lx >= d.minX && lx <= d.maxX && lz >= d.minZ && lz <= d.maxZ;
    const onMergeLanding =
      r && lx >= r.mergeMinX && lx <= r.mergeMaxX && lz >= d.maxZ && lz <= r.z + r.width * 0.55;
    if ((onMainDeck || onMergeLanding) && currentAltitude >= d.heightOffset - 1.8) {
      return {
        onStructure: true,
        surfaceKind: 'deck',
        heightOffset: d.heightOffset,
        slope: 0,
        landmarkId: vl.id,
      };
    }
  }

  return { onStructure: false, surfaceKind: 'ground', heightOffset: 0, slope: 0, landmarkId: null };
}
