// Logic layer: pure deterministic per-chunk Biome prop generator (ADR-0006, ticket #88).
// Pure, zero three.js or DOM dependencies.

import { BIOME_ASSETS } from './biomeAssets.js';
import { BIOME_DEFINITIONS, sampleBiome } from './biomes.js';
import { BREAKABLE_PROP_SPECS } from './breakables.js';
import { ROAD_WIDTH, distanceToRoadSegment } from './planetGenerator.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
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
export const CHUNK_PROP_MIN = 25;
/** Maximum target props per open 130x130 m chunk (ADR-0006). */
export const CHUNK_PROP_MAX = 55;
/** Minimum center-to-center distance (meters) between any two solid obstacles. */
export const SOLID_MIN_CENTER_SPACING = 7.0;
/** Minimum collider edge-to-edge gap (meters) between any two solid obstacles (3.6 m Car weave gap). */
export const SOLID_MIN_EDGE_GAP = 4.5;

const CHUNK_PROPS_SEED_SALT = 0x2f6e2b1d;
// Cube-sphere face corners have 60-degree grid angles (sin 60° ≈ 0.866);
// dividing edge inset by 0.84 guarantees perpendicular edge distance even at face corners.
const CUBE_CORNER_SIN_GUARD = 0.84;
const SOLID_EDGE_SAFETY_BUFFER = 0.5;
const MAX_SOLID_PROP_RADIUS = 3.0;

function hashChunkSeed(seed, chunkId) {
  let h = ((Math.trunc(Number(seed)) >>> 0) ^ CHUNK_PROPS_SEED_SALT) >>> 0;
  for (let i = 0; i < chunkId.length; i++) {
    h = Math.imul(h ^ chunkId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function classifySolidAsset(asset) {
  if (
    asset.startsWith('building-') ||
    asset.startsWith('pitsGarage') ||
    asset === 'pitsOffice' ||
    asset === 'water-tower' ||
    asset === 'windmill-low'
  ) {
    return { kind: 'structure', baseRadius: 2.8, scaleMin: 0.95, scaleMax: 1.05 };
  }
  if (
    asset.startsWith('shipping-container') ||
    asset.startsWith('detail-tank') ||
    asset.startsWith('chimney-') ||
    asset.startsWith('billboard') ||
    asset.startsWith('bannerTower') ||
    asset.startsWith('solar-panel') ||
    asset.startsWith('tent_') ||
    asset === 'radarEquipment'
  ) {
    return { kind: 'structure', baseRadius: 1.9, scaleMin: 0.92, scaleMax: 1.08 };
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

function buildExclusionContext(center, chunkRadius, layout, radius) {
  if (!layout) {
    return {
      fullyBlocked: false,
      towns: [],
      roads: [],
      roadShoulderSolids: [],
      farmhouses: [],
      yards: [],
      foundCars: [],
      foundGuns: [],
      hqStart: null,
    };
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
    return {
      fullyBlocked: true,
      towns,
      roads: [],
      roadShoulderSolids: [],
      farmhouses: [],
      yards: [],
      foundCars: [],
      foundGuns: [],
      hqStart: null,
    };
  }

  const roads = [];
  const roadShoulderSolids = [];
  if (Array.isArray(layout.roads)) {
    for (let i = 0; i < layout.roads.length; i++) {
      const road = layout.roads[i];
      if (!road?.startPos || !road?.endPos) continue;
      const roadMargin = (road.width ?? ROAD_WIDTH) * 0.5 + 25;
      if (distanceToRoadSegment(center, road.startPos, road.endPos, radius) <= chunkRadius + roadMargin) {
        roads.push(road);
        if (Array.isArray(road.shoulderSolids)) {
          for (let j = 0; j < road.shoulderSolids.length; j++) {
            const sp = road.shoulderSolids[j];
            if (withinChordDistance(center, sp.pos, chunkRadius + 15, radius)) {
              roadShoulderSolids.push(sp);
            }
          }
        }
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

  let hqStart = null;
  if (layout.hqStart?.pos && withinChordDistance(center, layout.hqStart.pos, chunkRadius + 30, radius)) {
    hqStart = layout.hqStart;
  }

  return {
    fullyBlocked: false,
    towns,
    roads,
    roadShoulderSolids,
    farmhouses,
    yards,
    foundCars,
    foundGuns,
    hqStart,
  };
}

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
  if (ctx.roadShoulderSolids && ctx.roadShoulderSolids.length > 0) {
    for (let i = 0; i < ctx.roadShoulderSolids.length; i++) {
      const sp = ctx.roadShoulderSolids[i];
      const minD = isSolid
        ? Math.max(SOLID_MIN_CENTER_SPACING, propRadius + sp.radius + SOLID_MIN_EDGE_GAP)
        : propRadius + sp.radius + 1.2;
      if (!withinChordDistance(pos, sp.pos, minD + 0.5, radius)) continue;
      if (greatCircleDistance(pos, sp.pos, radius) < minD) return false;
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

  return true;
}

function isClearOfProps(pos, propRadius, tier, solidProps, breakableProps, clutterProps, radius) {
  if (tier === 'solid') {
    for (let i = 0; i < solidProps.length; i++) {
      const other = solidProps[i];
      const minCenter = Math.max(
        SOLID_MIN_CENTER_SPACING,
        propRadius + other.radius + SOLID_MIN_EDGE_GAP,
      );
      if (!withinChordDistance(pos, other.pos, minCenter + 0.5, radius)) continue;
      if (greatCircleDistance(pos, other.pos, radius) < minCenter) return false;
    }
    return true;
  }

  if (tier === 'breakable') {
    for (let i = 0; i < solidProps.length; i++) {
      const other = solidProps[i];
      const minD = propRadius + other.radius + 1.5;
      if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
      if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
    }
    for (let i = 0; i < breakableProps.length; i++) {
      const other = breakableProps[i];
      const minD = propRadius + other.radius + 0.8;
      if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
      if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
    }
    return true;
  }

  // Clutter: keep clear of solids, breakables, and other clutter footprints.
  for (let i = 0; i < solidProps.length; i++) {
    const other = solidProps[i];
    const minD = propRadius + other.radius + 0.5;
    if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
    if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
  }
  for (let i = 0; i < breakableProps.length; i++) {
    const other = breakableProps[i];
    const minD = propRadius + other.radius + 0.5;
    if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
    if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
  }
  for (let i = 0; i < clutterProps.length; i++) {
    const other = clutterProps[i];
    const minD = propRadius + other.radius + 0.4;
    if (!withinChordDistance(pos, other.pos, minD + 0.5, radius)) continue;
    if (greatCircleDistance(pos, other.pos, radius) < minD) return false;
  }
  return true;
}

/**
 * Deterministically generate all Biome props for one 130x130 m cube-sphere chunk
 * from `(seed, chunkId, layout, terrain)` (ADR-0006, ticket #88).
 *
 * Produces 25 to 55 props in open chunks across three layers:
 * - `solidProps`: solid obstacles (>= 7 m center spacing, >= 4.5 m edge gap,
 *   inset from chunk borders so adjacent chunks never violate the weave gap)
 * - `breakableProps`: shatterable crates/cones/barriers/barrels with stable
 *   chunk-scoped IDs containing `chunkId` for Run-scoped persistence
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
  const center = chunkCenter(chunkId, CHUNKS_PER_FACE);
  const primaryBiome = sampleBiome(normalizedSeed, center).primary;

  const c00 = chunkPointAt(chunkId, 0, 0, CHUNKS_PER_FACE);
  const c10 = chunkPointAt(chunkId, 1, 0, CHUNKS_PER_FACE);
  const c01 = chunkPointAt(chunkId, 0, 1, CHUNKS_PER_FACE);
  const c11 = chunkPointAt(chunkId, 1, 1, CHUNKS_PER_FACE);

  const minSpanU = Math.min(
    greatCircleDistance(c00, c10, radius),
    greatCircleDistance(c01, c11, radius),
  );
  const minSpanV = Math.min(
    greatCircleDistance(c00, c01, radius),
    greatCircleDistance(c10, c11, radius),
  );
  const chunkRadius = Math.max(
    greatCircleDistance(center, c00, radius),
    greatCircleDistance(center, c10, radius),
    greatCircleDistance(center, c01, radius),
    greatCircleDistance(center, c11, radius),
  );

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

  const solidRequiredEdge =
    Math.max(SOLID_MIN_CENTER_SPACING * 0.5, MAX_SOLID_PROP_RADIUS + SOLID_MIN_EDGE_GAP * 0.5) +
    SOLID_EDGE_SAFETY_BUFFER;
  const solidInsetU = Math.min(0.42, solidRequiredEdge / (minSpanU * CUBE_CORNER_SIN_GUARD));
  const solidInsetV = Math.min(0.42, solidRequiredEdge / (minSpanV * CUBE_CORNER_SIN_GUARD));
  const brkInsetU = Math.min(0.15, 1.8 / minSpanU);
  const brkInsetV = Math.min(0.15, 1.8 / minSpanV);

  const placeProp = (tier, tierIndex) => {
    const maxAttempts = tier === 'solid' ? 14 : 10;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let tu = rand();
      let tv = rand();
      if (tier === 'solid') {
        tu = solidInsetU + tu * (1 - 2 * solidInsetU);
        tv = solidInsetV + tv * (1 - 2 * solidInsetV);
      } else if (tier === 'breakable') {
        tu = brkInsetU + tu * (1 - 2 * brkInsetU);
        tv = brkInsetV + tv * (1 - 2 * brkInsetV);
      }

      const pos = chunkPointAt(chunkId, tu, tv, CHUNKS_PER_FACE);
      const biome = sampleBiome(normalizedSeed, pos).primary;
      const catalog = BIOME_ASSETS[biome];

      let asset;
      let kind;
      let scale;
      let propRadius;
      let tint = null;

      if (tier === 'solid') {
        asset = catalog.solid[Math.floor(rand() * catalog.solid.length)];
        const cls = classifySolidAsset(asset);
        kind = cls.kind;
        scale = cls.scaleMin + rand() * (cls.scaleMax - cls.scaleMin);
        propRadius = cls.baseRadius * scale;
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

      const yaw = rand() * Math.PI * 2;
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
    return null;
  };

  for (let i = 0; i < solidTarget; i++) {
    const p = placeProp('solid', solidProps.length);
    if (p) solidProps.push(p);
  }
  for (let i = 0; i < breakableTarget; i++) {
    const p = placeProp('breakable', breakableProps.length);
    if (p) breakableProps.push(p);
  }
  for (let i = 0; i < clutterTarget; i++) {
    const p = placeProp('clutter', clutterProps.length);
    if (p) clutterProps.push(p);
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
