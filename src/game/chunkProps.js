// Logic layer: pure deterministic per-chunk Biome prop generator (ADR-0006, ticket #88).
// Pure, zero three.js or DOM dependencies.

import { BIOME_ASSETS } from '../assets/biomeAssets.js';
import { BIOME_DEFINITIONS, sampleBiome } from './biomes.js';
import { BREAKABLE_PROP_SPECS } from './breakables.js';
import { ROAD_WIDTH, distanceToRoadSegment } from './planetGenerator.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
  rotateInTangentPlane,
  withinChordDistance,
} from './sphere.js';
import {
  CHUNKS_PER_FACE,
  chunkCenter,
  chunkPointAt,
  mulberry32,
} from './terrain.js';
import { overlapsYardFootprint } from './yard.js';

/** Minimum target props per open 130x130 m chunk (ADR-0006). */
export const CHUNK_PROP_MIN = 85;
/** Maximum target props per open 130x130 m chunk (ADR-0006). */
export const CHUNK_PROP_MAX = 155;
/** Minimum center-to-center distance (meters) between any two solid obstacles. */
export const SOLID_MIN_CENTER_SPACING = 7.0;
/** Minimum collider edge-to-edge gap (meters) between any two solid obstacles (3.6 m Car weave gap). */
export const SOLID_MIN_EDGE_GAP = 4.5;

const CHUNK_PROPS_SEED_SALT = 0x2f6e2b1d;
// Cube-sphere face corners have 60-degree grid angles (sin 60° ≈ 0.866);
// dividing edge inset by 0.84 guarantees perpendicular edge distance even at face corners.
const CUBE_CORNER_SIN_GUARD = 0.84;
const SOLID_EDGE_SAFETY_BUFFER = 0.5;
const MAX_BUILDINGS_PER_CHUNK = 3;

const FARMLAND_ORCHARD_ASSETS = [
  'tree_oak',
  'tree_default_fall',
  'tree_simple',
  'tree_small',
];
const FARMLAND_FENCE_ASSETS = ['fence_simple', 'fence_planks'];
const FARMLAND_CROP_ASSETS = [
  'crops_wheatStageA',
  'crops_wheatStageB',
  'crops_cornStageC',
  'crops_cornStageD',
  'crop_pumpkin',
  'crop_carrot',
  'crop_melon',
];

function hashChunkSeed(seed, chunkId) {
  let h = ((Math.trunc(Number(seed)) >>> 0) ^ CHUNK_PROPS_SEED_SALT) >>> 0;
  for (let i = 0; i < chunkId.length; i++) {
    h = Math.imul(h ^ chunkId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Compute center, minimum U/V spans, and bounding great-circle radius for a cube-sphere chunk.
 * Shared with `src/chunkPropStream.js`.
 * @param {string} id
 * @param {number} [radius]
 */
export function computeChunkBounds(id, radius = PLANET_RADIUS) {
  const center = chunkCenter(id, CHUNKS_PER_FACE);
  const c00 = chunkPointAt(id, 0, 0, CHUNKS_PER_FACE);
  const c10 = chunkPointAt(id, 1, 0, CHUNKS_PER_FACE);
  const c01 = chunkPointAt(id, 0, 1, CHUNKS_PER_FACE);
  const c11 = chunkPointAt(id, 1, 1, CHUNKS_PER_FACE);

  const minSpanU = Math.min(
    greatCircleDistance(c00, c10, radius),
    greatCircleDistance(c01, c11, radius),
  );
  const minSpanV = Math.min(
    greatCircleDistance(c00, c01, radius),
    greatCircleDistance(c10, c11, radius),
  );
  const boundingRadius = Math.max(
    greatCircleDistance(center, c00, radius),
    greatCircleDistance(center, c10, radius),
    greatCircleDistance(center, c01, radius),
    greatCircleDistance(center, c11, radius),
  );
  return { center, minSpanU, minSpanV, boundingRadius };
}

function isLargeBuildingAsset(asset) {
  return asset.startsWith('building-');
}

function classifySolidAsset(asset) {
  // Real GLB half-diagonals: suburban building-type-a..t up to 9.46 m,
  // industrial building-a..t up to 8.57 m. Use true footprint radii so
  // buildings never overhang Roads or overlap neighboring obstacles.
  if (asset.startsWith('building-type-')) {
    return { kind: 'structure', baseRadius: 7.6, scaleMin: 0.92, scaleMax: 1.02 };
  }
  if (asset.startsWith('building-')) {
    return { kind: 'structure', baseRadius: 6.6, scaleMin: 0.92, scaleMax: 1.02 };
  }
  if (
    asset.startsWith('pitsGarage') ||
    asset === 'pitsOffice' ||
    asset === 'water-tower' ||
    asset === 'windmill-low' ||
    asset.startsWith('chimney-')
  ) {
    return { kind: 'structure', baseRadius: 3.6, scaleMin: 0.94, scaleMax: 1.05 };
  }
  if (
    asset.startsWith('shipping-container') ||
    asset.startsWith('detail-tank') ||
    asset.startsWith('billboard') ||
    asset.startsWith('bannerTower') ||
    asset.startsWith('solar-panel') ||
    asset.startsWith('tent_') ||
    asset === 'radarEquipment'
  ) {
    return { kind: 'structure', baseRadius: 2.2, scaleMin: 0.92, scaleMax: 1.08 };
  }
  if (
    asset.startsWith('fence') ||
    asset.startsWith('lightPost')
  ) {
    return { kind: 'structure', baseRadius: 1.1, scaleMin: 0.95, scaleMax: 1.05 };
  }
  if (
    asset.startsWith('rock_') ||
    asset.startsWith('stone_') ||
    asset.startsWith('rocks-')
  ) {
    return { kind: 'rock', baseRadius: 1.7, scaleMin: 0.88, scaleMax: 1.15 };
  }
  if (asset.startsWith('stump_') || asset === 'log_stack') {
    return { kind: 'tree', baseRadius: 1.1, scaleMin: 0.9, scaleMax: 1.12 };
  }
  return { kind: 'tree', baseRadius: 1.25, scaleMin: 0.88, scaleMax: 1.18 };
}

function classifyClutterAsset(asset) {
  if (asset.startsWith('crops_') || asset.startsWith('crop_')) {
    return { kind: 'clutter', baseRadius: 0.75, scaleMin: 0.9, scaleMax: 1.15 };
  }
  if (
    asset.startsWith('flower_') ||
    asset.startsWith('mushroom_') ||
    asset.startsWith('grass_')
  ) {
    return { kind: 'clutter', baseRadius: 0.55, scaleMin: 0.85, scaleMax: 1.2 };
  }
  if (
    asset.startsWith('bench') ||
    asset.startsWith('planter') ||
    asset.startsWith('driveway-') ||
    asset.startsWith('path-stones-') ||
    asset === 'barrierWall'
  ) {
    return { kind: 'clutter', baseRadius: 0.95, scaleMin: 0.95, scaleMax: 1.05 };
  }
  return { kind: 'clutter', baseRadius: 0.7, scaleMin: 0.85, scaleMax: 1.18 };
}

function isClearOfPropList(pos, propRadius, list, minDistFn, radius) {
  for (let i = 0; i < list.length; i++) {
    const other = list[i];
    if (!other?.pos) continue;
    const minD = minDistFn(propRadius, other.radius ?? 1.0);
    if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
    if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
  }
  return true;
}

function emptyExclusionContext(fullyBlocked = false, towns = []) {
  return {
    fullyBlocked,
    towns,
    roads: [],
    layoutSolids: [],
    layoutBreakables: [],
    layoutClutter: [],
    farmhouses: [],
    yards: [],
    foundCars: [],
    foundGuns: [],
    landmarkExclusions: [],
    hqStart: null,
  };
}

function buildExclusionContext(center, chunkRadius, layout, radius) {
  if (!layout) {
    return emptyExclusionContext(false);
  }

  const towns = [];
  let fullyBlocked = false;
  if (Array.isArray(layout.towns)) {
    for (let i = 0; i < layout.towns.length; i++) {
      const town = layout.towns[i];
      if (!town?.center) continue;
      const padR = town.padRadius ?? 105;
      const d = greatCircleDistance(center, town.center, radius);
      if (d + chunkRadius <= padR) {
        fullyBlocked = true;
        break;
      }
      if (d <= chunkRadius + padR + 30) {
        towns.push(town);
      }
    }
  }
  if (fullyBlocked) {
    return emptyExclusionContext(true, towns);
  }

  const nearbyPropReach = chunkRadius + 15;
  const roads = [];
  const layoutSolids = [];
  const layoutBreakables = [];
  const layoutClutter = [];
  const seenSolidIds = new Set();

  const pushSolidIfNear = (sp) => {
    if (!sp?.pos) return;
    if (sp.id && seenSolidIds.has(sp.id)) return;
    if (withinChordDistance(center, sp.pos, nearbyPropReach, radius)) {
      if (sp.id) seenSolidIds.add(sp.id);
      layoutSolids.push(sp);
    }
  };

  if (Array.isArray(layout.roads)) {
    for (let i = 0; i < layout.roads.length; i++) {
      const road = layout.roads[i];
      if (!road?.startPos || !road?.endPos) continue;
      const roadMargin = (road.width ?? ROAD_WIDTH) * 0.5 + 25;
      if (distanceToRoadSegment(center, road.startPos, road.endPos, radius) <= chunkRadius + roadMargin) {
        roads.push(road);
        if (Array.isArray(road.shoulderSolids)) {
          for (let j = 0; j < road.shoulderSolids.length; j++) {
            pushSolidIfNear(road.shoulderSolids[j]);
          }
        }
        if (Array.isArray(road.shoulderBreakables)) {
          for (let j = 0; j < road.shoulderBreakables.length; j++) {
            const bp = road.shoulderBreakables[j];
            if (bp?.pos && withinChordDistance(center, bp.pos, nearbyPropReach, radius)) {
              layoutBreakables.push(bp);
            }
          }
        }
        if (Array.isArray(road.shoulderClutter)) {
          for (let j = 0; j < road.shoulderClutter.length; j++) {
            const cp = road.shoulderClutter[j];
            if (cp?.pos && withinChordDistance(center, cp.pos, nearbyPropReach, radius)) {
              layoutClutter.push(cp);
            }
          }
        }
      }
    }
  }

  if (Array.isArray(layout.solidProps)) {
    for (let i = 0; i < layout.solidProps.length; i++) {
      pushSolidIfNear(layout.solidProps[i]);
    }
  }

  if (Array.isArray(layout.countrysideLandmarks)) {
    for (let i = 0; i < layout.countrysideLandmarks.length; i++) {
      const lm = layout.countrysideLandmarks[i];
      if (!lm?.props) continue;
      for (let j = 0; j < lm.props.length; j++) {
        const lp = lm.props[j];
        if (!lp?.pos) continue;
        if (lp.solid) {
          pushSolidIfNear(lp);
        } else if (withinChordDistance(center, lp.pos, nearbyPropReach, radius)) {
          layoutClutter.push(lp);
        }
      }
    }
  }

  if (Array.isArray(layout.breakableProps)) {
    for (let i = 0; i < layout.breakableProps.length; i++) {
      const bp = layout.breakableProps[i];
      if (bp?.pos && withinChordDistance(center, bp.pos, nearbyPropReach, radius)) {
        layoutBreakables.push(bp);
      }
    }
  }
  if (Array.isArray(layout.hazardProps)) {
    for (let i = 0; i < layout.hazardProps.length; i++) {
      const hp = layout.hazardProps[i];
      if (hp?.pos && withinChordDistance(center, hp.pos, nearbyPropReach, radius)) {
        layoutBreakables.push(hp);
      }
    }
  }

  const farmhouses = [];
  if (Array.isArray(layout.farmhouses)) {
    for (let i = 0; i < layout.farmhouses.length; i++) {
      const fh = layout.farmhouses[i];
      if (!fh?.center) continue;
      const maxD = chunkRadius + (fh.padRadius ?? 26) + 35;
      if (withinChordDistance(center, fh.center, maxD, radius)) {
        farmhouses.push(fh);
      }
    }
  }

  const yards = [];
  if (Array.isArray(layout.customers)) {
    for (let i = 0; i < layout.customers.length; i++) {
      const y = layout.customers[i];
      if (!y?.center) continue;
      if (withinChordDistance(center, y.center, chunkRadius + 45, radius)) {
        yards.push(y);
      }
    }
  }

  const foundCars = [];
  if (Array.isArray(layout.foundCars)) {
    for (let i = 0; i < layout.foundCars.length; i++) {
      const fc = layout.foundCars[i];
      if (!fc?.pos) continue;
      if (withinChordDistance(center, fc.pos, chunkRadius + 25, radius)) {
        foundCars.push(fc);
      }
    }
  }

  const foundGuns = [];
  if (Array.isArray(layout.foundGuns)) {
    for (let i = 0; i < layout.foundGuns.length; i++) {
      const fg = layout.foundGuns[i];
      if (!fg?.pos) continue;
      if (withinChordDistance(center, fg.pos, chunkRadius + 25, radius)) {
        foundGuns.push(fg);
      }
    }
  }

  const landmarkExclusions = [];
  const addLandmarkExclusion = (lm) => {
    if (!lm?.center) return;
    const exR = lm.exclusionRadius ?? 20;
    if (withinChordDistance(center, lm.center, chunkRadius + exR + 12, radius)) {
      landmarkExclusions.push({ center: lm.center, exclusionRadius: exR });
      for (const p of lm.props ?? []) {
        if ((p.yOffset ?? 0) >= 1.0) continue;
        if (p.solid) pushSolidIfNear(p);
        else if (withinChordDistance(center, p.pos, nearbyPropReach, radius)) layoutClutter.push(p);
      }
    }
  };
  if (Array.isArray(layout.verticalLandmarks)) {
    for (let i = 0; i < layout.verticalLandmarks.length; i++) {
      addLandmarkExclusion(layout.verticalLandmarks[i]);
    }
  }
  if (Array.isArray(layout.biomeLandmarks)) {
    for (let i = 0; i < layout.biomeLandmarks.length; i++) {
      addLandmarkExclusion(layout.biomeLandmarks[i]);
    }
  }

  let hqStart = null;
  if (layout.hqStart?.pos && withinChordDistance(center, layout.hqStart.pos, chunkRadius + 30, radius)) {
    hqStart = layout.hqStart;
  }

  return {
    fullyBlocked: false,
    towns,
    roads,
    layoutSolids,
    layoutBreakables,
    layoutClutter,
    farmhouses,
    yards,
    foundCars,
    foundGuns,
    landmarkExclusions,
    hqStart,
  };
}

const solidWeaveMinDist = (rA, rB) =>
  Math.max(SOLID_MIN_CENTER_SPACING, rA + rB + SOLID_MIN_EDGE_GAP);

function isCandidateClearOfLayout(pos, propRadius, tier, ctx, radius) {
  const isSolid = tier === 'solid';
  const isBreakable = tier === 'breakable';

  // 1. HQ Start
  if (ctx.hqStart && greatCircleDistance(pos, ctx.hqStart.pos, radius) < propRadius + 14) {
    return false;
  }

  // 2. Roads (strictly keep pavement + tier-appropriate shoulder clear)
  const roadShoulder = isSolid ? 3.5 : isBreakable ? 1.5 : 1.0;
  for (let i = 0; i < ctx.roads.length; i++) {
    const road = ctx.roads[i];
    const halfW = (road.width ?? ROAD_WIDTH) * 0.5;
    if (distanceToRoadSegment(pos, road.startPos, road.endPos, radius) < halfW + propRadius + roadShoulder) {
      return false;
    }
  }

  // 2b. Sibling layout solids (road.shoulderSolids, layout.solidProps, countrysideLandmarks solids)
  if (ctx.layoutSolids.length > 0) {
    const minDistFn = isSolid
      ? solidWeaveMinDist
      : (rA, rB) => rA + rB + (isBreakable ? 1.5 : 1.0);
    if (!isClearOfPropList(pos, propRadius, ctx.layoutSolids, minDistFn, radius)) {
      return false;
    }
  }

  // 2c. Sibling layout breakables (layout.breakableProps, road.shoulderBreakables)
  if (ctx.layoutBreakables.length > 0) {
    const pad = isSolid ? 2.0 : isBreakable ? 1.0 : 0.6;
    if (!isClearOfPropList(pos, propRadius, ctx.layoutBreakables, (rA, rB) => rA + rB + pad, radius)) {
      return false;
    }
  }

  // 2d. Sibling layout clutter (road.shoulderClutter, non-solid countrysideLandmarks props)
  if (ctx.layoutClutter.length > 0) {
    const pad = isSolid ? 1.5 : 0.6;
    if (!isClearOfPropList(pos, propRadius, ctx.layoutClutter, (rA, rB) => rA + rB + pad, radius)) {
      return false;
    }
  }

  // 3. Towns (plaza, cross-streets, Restaurants + pickupPos, Shops, Town houses)
  const townMargin = isSolid ? 4.0 : 2.0;
  for (let i = 0; i < ctx.towns.length; i++) {
    const town = ctx.towns[i];
    const padR = town.padRadius ?? 105;
    if (greatCircleDistance(pos, town.center, radius) < padR + propRadius + townMargin) {
      return false;
    }
    if (town.restaurant?.pickupPos) {
      const pickupR = (town.restaurant.pickupRadius ?? 7.5) + propRadius + 4;
      if (greatCircleDistance(pos, town.restaurant.pickupPos, radius) < pickupR) return false;
    }
    if (town.restaurant?.pos && greatCircleDistance(pos, town.restaurant.pos, radius) < propRadius + 12) {
      return false;
    }
    if (Array.isArray(town.shops)) {
      for (let s = 0; s < town.shops.length; s++) {
        if (greatCircleDistance(pos, town.shops[s].pos, radius) < propRadius + 12) return false;
      }
    }
  }

  // 4. Farmhouses (pad, gate, drive-up approach, yard footprint)
  const fhPadMargin = isSolid ? 10.0 : 6.0;
  const fhGateMargin = isSolid ? 14.0 : 10.0;
  for (let i = 0; i < ctx.farmhouses.length; i++) {
    const fh = ctx.farmhouses[i];
    if (greatCircleDistance(pos, fh.center, radius) < (fh.padRadius ?? 26) + propRadius + fhPadMargin) {
      return false;
    }
    if (fh.gatePos && greatCircleDistance(pos, fh.gatePos, radius) < propRadius + fhGateMargin) {
      return false;
    }
    if (fh.roadApproachPos && greatCircleDistance(pos, fh.roadApproachPos, radius) < propRadius + 8) {
      return false;
    }
    if (overlapsYardFootprint(fh, pos, propRadius + (isSolid ? 4 : 2), radius)) {
      return false;
    }
  }

  // 5. All Customer Yards (Town Yards + Farmhouses + any synthetic Yards)
  const yardMargin = isSolid ? 4.0 : 2.0;
  const gateMargin = isSolid ? 12.0 : 8.0;
  for (let i = 0; i < ctx.yards.length; i++) {
    const y = ctx.yards[i];
    if (overlapsYardFootprint(y, pos, propRadius + yardMargin, radius)) return false;
    if (y.gatePos && greatCircleDistance(pos, y.gatePos, radius) < propRadius + gateMargin) {
      return false;
    }
    if (y.roadApproachPos && greatCircleDistance(pos, y.roadApproachPos, radius) < propRadius + 6) {
      return false;
    }
  }

  // 6. Found Cars
  const carMargin = isSolid ? 10.0 : 7.0;
  for (let i = 0; i < ctx.foundCars.length; i++) {
    if (greatCircleDistance(pos, ctx.foundCars[i].pos, radius) < propRadius + carMargin) {
      return false;
    }
  }

  // 7. Found Guns
  const gunMargin = isSolid ? 9.0 : 6.0;
  for (let i = 0; i < ctx.foundGuns.length; i++) {
    if (greatCircleDistance(pos, ctx.foundGuns[i].pos, radius) < propRadius + gunMargin) {
      return false;
    }
  }

  // 8. Vertical landmarks and signature Biome landmark footprints
  for (let i = 0; i < (ctx.landmarkExclusions?.length ?? 0); i++) {
    const ex = ctx.landmarkExclusions[i];
    if (greatCircleDistance(pos, ex.center, radius) < ex.exclusionRadius + propRadius) {
      return false;
    }
  }

  return true;
}

function isClearOfProps(pos, propRadius, tier, solidProps, breakableProps, clutterProps, radius) {
  if (tier === 'solid') {
    return isClearOfPropList(pos, propRadius, solidProps, solidWeaveMinDist, radius);
  }

  if (tier === 'breakable') {
    if (!isClearOfPropList(pos, propRadius, solidProps, (rA, rB) => rA + rB + 1.5, radius)) {
      return false;
    }
    return isClearOfPropList(pos, propRadius, breakableProps, (rA, rB) => rA + rB + 0.25, radius);
  }

  // Clutter: keep clear of solids, breakables, and other clutter footprints.
  if (!isClearOfPropList(pos, propRadius, solidProps, (rA, rB) => rA + rB + 0.5, radius)) {
    return false;
  }
  if (!isClearOfPropList(pos, propRadius, breakableProps, (rA, rB) => rA + rB + 0.5, radius)) {
    return false;
  }
  return isClearOfPropList(pos, propRadius, clutterProps, (rA, rB) => rA + rB + 0.4, radius);
}

function makeChunkProp({ chunkId, tier, tierIndex, biome, kind, asset, pos, yaw, scale, propRadius, tint = null }) {
  const frame = localFrame(pos);
  const forward = rotateInTangentPlane(frame.forward, frame.up, yaw);
  const tierTag = tier === 'solid' ? 'sld' : tier === 'breakable' ? 'brk' : 'clt';
  const prop = {
    id: `chunk-${chunkId}-${tierTag}-${tierIndex}`,
    chunkId,
    tier,
    biome,
    kind,
    asset,
    pos,
    forward,
    yaw,
    scale,
    radius: propRadius,
    solid: tier === 'solid',
    breakable: tier === 'breakable',
  };
  if (tint !== null) prop.tint = tint;
  return prop;
}

/**
 * Deterministically generate all Biome props for one 130x130 m cube-sphere chunk
 * from `(seed, chunkId, layout, terrain)` (ADR-0006, ticket #88).
 *
 * Produces 25 to 55 props in open chunks across three layers:
 * - `solidProps`: solid obstacles (>= 7 m center spacing, >= 4.5 m edge gap,
 *   inset from chunk borders so adjacent chunks never violate the weave gap)
 * - `breakableProps`: shatterable crates/cones/barriers/barrels grouped in small
 *   natural clusters with stable chunk-scoped IDs containing `chunkId`
 * - `clutterProps`: non-solid ground dressing (bushes, grass, rocks, crops, flowers)
 *
 * @param {number} seed
 * @param {string} chunkId
 * @param {ReturnType<import('./planetGenerator.js').generatePlanetLayout> | null} layout
 * @param {ReturnType<import('./terrain.js').createTerrain> | null} [terrain]
 */
export function generateChunkProps(seed, chunkId, layout = null, terrain = null) {
  const normalizedSeed = Math.trunc(Number(seed)) >>> 0;
  const radius = terrain?.radius ?? layout?.radius ?? PLANET_RADIUS;
  const { center, minSpanU, minSpanV, boundingRadius: chunkRadius } = computeChunkBounds(
    chunkId,
    radius,
  );
  const primaryBiome = sampleBiome(normalizedSeed, center).primary;

  const ctx = buildExclusionContext(center, chunkRadius, layout, radius);
  if (ctx.fullyBlocked) {
    return {
      chunkId,
      seed: normalizedSeed,
      primaryBiome,
      props: [],
      solidProps: [],
      breakableProps: [],
      clutterProps: [],
    };
  }

  const rand = mulberry32(hashChunkSeed(normalizedSeed, chunkId));
  const def = BIOME_DEFINITIONS[primaryBiome];
  const targetTotal = Math.max(
    CHUNK_PROP_MIN,
    Math.min(
      CHUNK_PROP_MAX,
      Math.round(def.targetProps.min + rand() * (def.targetProps.max - def.targetProps.min)),
    ),
  );

  const solidTarget = Math.max(4, Math.round(targetTotal * def.tierWeights.solid));
  const breakableTarget = Math.max(3, Math.round(targetTotal * def.tierWeights.breakable));
  const clutterTarget = Math.max(8, targetTotal - solidTarget - breakableTarget);

  const solidProps = [];
  const breakableProps = [];
  const clutterProps = [];
  let placedBuildings = 0;

  // Per-prop chunk-border inset guarantees cross-chunk edge gap >= SOLID_MIN_EDGE_GAP
  // for any pair of props (dA + dB >= rA + rB + SOLID_MIN_EDGE_GAP) without forcing
  // small trees away from chunk borders because of large building radii.
  const solidInsetForRadius = (propRadius) => {
    const req =
      Math.max(SOLID_MIN_CENTER_SPACING * 0.5, propRadius + SOLID_MIN_EDGE_GAP * 0.5) +
      SOLID_EDGE_SAFETY_BUFFER;
    return {
      u: Math.min(0.42, req / (minSpanU * CUBE_CORNER_SIN_GUARD)),
      v: Math.min(0.42, req / (minSpanV * CUBE_CORNER_SIN_GUARD)),
    };
  };
  const farmlandRowInset = solidInsetForRadius(1.6);
  // Inset breakable cluster anchors so 2.4 m cluster satellites stay strictly inside the chunk.
  const brkInsetU = Math.min(0.18, 4.2 / minSpanU);
  const brkInsetV = Math.min(0.18, 4.2 / minSpanV);

  const placeProp = (tier, tierIndex) => {
    const maxAttempts = tier === 'solid' ? 22 : 12;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let tu = rand();
      let tv = rand();
      if (tier === 'breakable') {
        tu = brkInsetU + tu * (1 - 2 * brkInsetU);
        tv = brkInsetV + tv * (1 - 2 * brkInsetV);
      }

      const probePos = chunkPointAt(chunkId, tu, tv, CHUNKS_PER_FACE);
      const probeBiome = sampleBiome(normalizedSeed, probePos).primary;
      const catalog = BIOME_ASSETS[probeBiome];

      let asset;
      let kind;
      let scale;
      let propRadius;
      let tint = null;
      let pos = probePos;
      let biome = probeBiome;

      if (tier === 'solid') {
        const pickSolidPool = (cat) => {
          if (placedBuildings >= MAX_BUILDINGS_PER_CHUNK) {
            const nonBuildings = cat.solid.filter((a) => !isLargeBuildingAsset(a));
            if (nonBuildings.length > 0) return nonBuildings;
          }
          return cat.solid;
        };
        const pool = pickSolidPool(catalog);
        asset = pool[Math.floor(rand() * pool.length)];
        let cls = classifySolidAsset(asset);
        kind = cls.kind;
        scale = cls.scaleMin + rand() * (cls.scaleMax - cls.scaleMin);
        propRadius = cls.baseRadius * scale;
        const inset = solidInsetForRadius(propRadius);
        const clampedU = inset.u + tu * (1 - 2 * inset.u);
        const clampedV = inset.v + tv * (1 - 2 * inset.v);
        pos = chunkPointAt(chunkId, clampedU, clampedV, CHUNKS_PER_FACE);
        biome = sampleBiome(normalizedSeed, pos).primary;
        if (biome !== probeBiome) {
          // Clamping crossed a Biome boundary; re-pick from the destination Biome's catalog.
          const destPool = pickSolidPool(BIOME_ASSETS[biome]);
          asset = destPool[Math.floor(rand() * destPool.length)];
          cls = classifySolidAsset(asset);
          kind = cls.kind;
          scale = cls.scaleMin + rand() * (cls.scaleMax - cls.scaleMin);
          propRadius = cls.baseRadius * scale;
          const destInset = solidInsetForRadius(propRadius);
          if (
            clampedU < destInset.u ||
            clampedU > 1 - destInset.u ||
            clampedV < destInset.v ||
            clampedV > 1 - destInset.v
          ) {
            continue;
          }
        }
      } else if (tier === 'breakable') {
        asset = catalog.breakables[Math.floor(rand() * catalog.breakables.length)];
        const spec = BREAKABLE_PROP_SPECS[asset];
        kind = spec?.kind ?? 'crate';
        scale = spec?.scale ?? 1.0;
        propRadius = spec?.radius ?? 0.85;
        tint = spec?.tint ?? 0xd97706;
      } else {
        asset = catalog.clutter[Math.floor(rand() * catalog.clutter.length)];
        const cls = classifyClutterAsset(asset);
        kind = cls.kind;
        scale = cls.scaleMin + rand() * (cls.scaleMax - cls.scaleMin);
        propRadius = cls.baseRadius * scale;
      }

      if (!isCandidateClearOfLayout(pos, propRadius, tier, ctx, radius)) continue;
      if (!isClearOfProps(pos, propRadius, tier, solidProps, breakableProps, clutterProps, radius)) {
        continue;
      }

      if (tier === 'solid' && isLargeBuildingAsset(asset)) {
        placedBuildings++;
      }

      return makeChunkProp({
        chunkId,
        tier,
        tierIndex,
        biome,
        kind,
        asset,
        pos,
        yaw: rand() * Math.PI * 2,
        scale,
        propRadius,
        tint,
      });
    }
    return null;
  };

  // In Managed Farmland, place a short aligned orchard/fence row (2-3 solid props
  // sharing heading) where space permits, keeping >= 7 m center / >= 4.5 m edge gap.
  const placeFarmlandAlignedRow = (tier, assetPool, stepMeters, rowLength, insetU, insetV) => {
    const isSolid = tier === 'solid';
    const asset = assetPool[Math.floor(rand() * assetPool.length)];
    const cls = isSolid ? classifySolidAsset(asset) : classifyClutterAsset(asset);
    const rowYaw = rand() * Math.PI * 2;

    for (let attempt = 0; attempt < 6; attempt++) {
      const alongU = rand() < 0.5;
      const stepU = alongU ? stepMeters / minSpanU : 0;
      const stepV = alongU ? 0 : stepMeters / minSpanV;
      const maxStartU = 1 - insetU - stepU * (rowLength - 1);
      const maxStartV = 1 - insetV - stepV * (rowLength - 1);
      if (maxStartU <= insetU || maxStartV <= insetV) continue;

      const startU = insetU + rand() * (maxStartU - insetU);
      const startV = insetV + rand() * (maxStartV - insetV);
      const tentative = [];
      const targetList = isSolid ? solidProps : clutterProps;

      for (let k = 0; k < rowLength; k++) {
        const tu = startU + stepU * k;
        const tv = startV + stepV * k;
        const pos = chunkPointAt(chunkId, tu, tv, CHUNKS_PER_FACE);
        if (sampleBiome(normalizedSeed, pos).primary !== 'managed-farmland') continue;

        const scale = cls.scaleMin + rand() * (cls.scaleMax - cls.scaleMin);
        const propRadius = cls.baseRadius * scale;
        if (!isCandidateClearOfLayout(pos, propRadius, tier, ctx, radius)) continue;

        const checkSolids = isSolid ? [...solidProps, ...tentative] : solidProps;
        const checkClutter = isSolid ? clutterProps : [...clutterProps, ...tentative];
        if (!isClearOfProps(pos, propRadius, tier, checkSolids, breakableProps, checkClutter, radius)) {
          continue;
        }

        tentative.push(
          makeChunkProp({
            chunkId,
            tier,
            tierIndex: targetList.length + tentative.length,
            biome: 'managed-farmland',
            kind: cls.kind,
            asset,
            pos,
            yaw: rowYaw,
            scale,
            propRadius,
          }),
        );
      }

      if (tentative.length >= 2) {
        for (let i = 0; i < tentative.length; i++) {
          targetList.push(tentative[i]);
        }
        return true;
      }
    }
    return false;
  };

  if (primaryBiome === 'managed-farmland' && solidTarget >= 2) {
    const useOrchard = rand() < 0.6;
    const rowLen = Math.min(solidTarget, rand() < 0.5 ? 2 : 3);
    placeFarmlandAlignedRow(
      'solid',
      useOrchard ? FARMLAND_ORCHARD_ASSETS : FARMLAND_FENCE_ASSETS,
      useOrchard ? 8.4 : 7.6,
      rowLen,
      farmlandRowInset.u,
      farmlandRowInset.v,
    );
  }

  while (solidProps.length < solidTarget) {
    const p = placeProp('solid', solidProps.length);
    if (!p) break;
    solidProps.push(p);
  }

  // Place chunk breakables in small natural clusters (2-3 props grouped around
  // an anchor with ~1.4-2.4 m local spacing) instead of scattering every prop solo.
  while (breakableProps.length < breakableTarget) {
    const anchor = placeProp('breakable', breakableProps.length);
    if (!anchor) break;
    breakableProps.push(anchor);

    const remaining = breakableTarget - breakableProps.length;
    if (remaining <= 0) break;
    const extraCount = Math.min(remaining, rand() < 0.5 ? 1 : 2);
    const aFrame = localFrame(anchor.pos, anchor.forward);

    for (let s = 0; s < extraCount; s++) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const ang = rand() * Math.PI * 2;
        const localDist = 1.4 + rand() * 1.0;
        const disp = {
          x: (aFrame.forward.x * Math.cos(ang) + aFrame.right.x * Math.sin(ang)) * localDist,
          y: (aFrame.forward.y * Math.cos(ang) + aFrame.right.y * Math.sin(ang)) * localDist,
          z: (aFrame.forward.z * Math.cos(ang) + aFrame.right.z * Math.sin(ang)) * localDist,
        };
        const pos = moveOnSphere(anchor.pos, disp, radius);
        const biome = sampleBiome(normalizedSeed, pos).primary;
        const catalog = BIOME_ASSETS[biome];
        const asset = catalog.breakables[Math.floor(rand() * catalog.breakables.length)];
        const spec = BREAKABLE_PROP_SPECS[asset];
        const kind = spec?.kind ?? 'crate';
        const scale = spec?.scale ?? 1.0;
        const propRadius = spec?.radius ?? 0.85;
        const tint = spec?.tint ?? 0xd97706;

        if (!isCandidateClearOfLayout(pos, propRadius, 'breakable', ctx, radius)) continue;
        if (!isClearOfProps(pos, propRadius, 'breakable', solidProps, breakableProps, clutterProps, radius)) {
          continue;
        }

        breakableProps.push(
          makeChunkProp({
            chunkId,
            tier: 'breakable',
            tierIndex: breakableProps.length,
            biome,
            kind,
            asset,
            pos,
            yaw: rand() * Math.PI * 2,
            scale,
            propRadius,
            tint,
          }),
        );
        break;
      }
    }
  }

  if (primaryBiome === 'managed-farmland' && clutterTarget >= 3) {
    placeFarmlandAlignedRow('clutter', FARMLAND_CROP_ASSETS, 2.8, 3, 0.08, 0.08);
  }

  while (clutterProps.length < clutterTarget) {
    const p = placeProp('clutter', clutterProps.length);
    if (!p) break;
    clutterProps.push(p);
  }

  const props = [...solidProps, ...breakableProps, ...clutterProps];
  return {
    chunkId,
    seed: normalizedSeed,
    primaryBiome,
    props,
    solidProps,
    breakableProps,
    clutterProps,
  };
}
