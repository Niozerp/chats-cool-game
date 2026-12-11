// Logic layer: pure chunk-prop caching, active-chunk tracking, and O(1)
// chunk-local spatial lookup for solid obstacles and breakables (ADR-0006, ticket #89).
// Pure, zero three.js or DOM dependencies.

import { isBreakableBroken } from './breakables.js';
import { generateChunkProps } from './chunkProps.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  withinChordDistance,
} from './sphere.js';
import {
  CHUNKS_PER_FACE,
  chunkCenter,
  chunkPointAt,
  updateChunkRing,
} from './terrain.js';

const DEFAULT_MAX_CACHE_SIZE = 256;
const CHUNK_BROADPHASE_PADDING = 4.0;

function computeChunkBounds(id, radius) {
  const center = chunkCenter(id, CHUNKS_PER_FACE);
  const c00 = chunkPointAt(id, 0, 0, CHUNKS_PER_FACE);
  const c10 = chunkPointAt(id, 1, 0, CHUNKS_PER_FACE);
  const c01 = chunkPointAt(id, 0, 1, CHUNKS_PER_FACE);
  const c11 = chunkPointAt(id, 1, 1, CHUNKS_PER_FACE);
  const boundingRadius = Math.max(
    greatCircleDistance(center, c00, radius),
    greatCircleDistance(center, c10, radius),
    greatCircleDistance(center, c01, radius),
    greatCircleDistance(center, c11, radius),
  );
  return { center, boundingRadius };
}

/**
 * Create a per-Run chunk prop stream state managing deterministic per-chunk
 * prop generation, caching, active-chunk membership, and spatial queries.
 * @param {{ seed: number, layout?: any, terrain?: any, radius?: number, maxCacheSize?: number }} opts
 */
export function createChunkPropStream({
  seed,
  layout = null,
  terrain = null,
  radius = terrain?.radius ?? layout?.radius ?? PLANET_RADIUS,
  maxCacheSize = DEFAULT_MAX_CACHE_SIZE,
} = {}) {
  const stream = {
    seed: Math.trunc(Number(seed)) >>> 0,
    layout,
    terrain,
    radius,
    maxCacheSize: Math.max(32, Math.trunc(Number(maxCacheSize) || DEFAULT_MAX_CACHE_SIZE)),
    cache: new Map(),
    activeChunkIds: new Set(),
    version: 0,
    querySolidObstacles(pos, maxDist, planetRadius = stream.radius) {
      return queryChunkSolidObstacles(stream, pos, maxDist, planetRadius);
    },
    queryBreakables(pos, maxDist, planetRadius = stream.radius) {
      return queryChunkBreakables(stream, pos, maxDist, planetRadius);
    },
  };
  return stream;
}

/**
 * Return cached deterministic prop record for `id`, generating it on demand if absent.
 * @param {ReturnType<typeof createChunkPropStream>} stream
 * @param {string} id
 */
export function getChunkProps(stream, id) {
  let rec = stream.cache.get(id);
  if (rec) return rec;
  const generated = generateChunkProps(stream.seed, id, stream.layout, stream.terrain);
  const { center, boundingRadius } = computeChunkBounds(id, stream.radius);
  rec = {
    ...generated,
    center,
    boundingRadius,
  };
  stream.cache.set(id, rec);
  return rec;
}

function pruneInactiveCache(stream) {
  if (stream.cache.size <= stream.maxCacheSize) return;
  for (const id of stream.cache.keys()) {
    if (stream.cache.size <= stream.maxCacheSize) break;
    if (!stream.activeChunkIds.has(id)) {
      stream.cache.delete(id);
    }
  }
}

/**
 * Synchronize the stream's active chunk set with `activeIds` (typically from
 * `updateChunkRing`), populating the cache for newly active chunks.
 * @param {ReturnType<typeof createChunkPropStream>} stream
 * @param {Iterable<string>} activeIds
 */
export function syncChunkPropStream(stream, activeIds) {
  const nextActive = activeIds instanceof Set ? activeIds : new Set(activeIds);
  const added = [];
  const removed = [];

  for (const id of nextActive) {
    if (!stream.activeChunkIds.has(id)) {
      added.push(id);
    }
  }
  for (const id of stream.activeChunkIds) {
    if (!nextActive.has(id)) {
      removed.push(id);
    }
  }

  if (added.length === 0 && removed.length === 0) {
    return { changed: false, added, removed, activeChunkIds: stream.activeChunkIds };
  }

  for (let i = 0; i < removed.length; i++) {
    stream.activeChunkIds.delete(removed[i]);
  }
  for (let i = 0; i < added.length; i++) {
    const id = added[i];
    stream.activeChunkIds.add(id);
    getChunkProps(stream, id);
  }

  pruneInactiveCache(stream);
  stream.version += 1;
  return { changed: true, added, removed, activeChunkIds: stream.activeChunkIds };
}

/**
 * Convenience helper: recompute the active chunk ring around `pos` via
 * `updateChunkRing` (`CHUNK_LOAD_RADIUS = 360`, `CHUNK_DROP_RADIUS = 440`)
 * and sync the prop stream in one step.
 * @param {ReturnType<typeof createChunkPropStream>} stream
 * @param {{ x: number, y: number, z: number }} pos
 */
export function updateChunkPropStreamForPos(stream, pos) {
  const { active } = updateChunkRing(stream.activeChunkIds, pos, stream.radius);
  return syncChunkPropStream(stream, active);
}

/**
 * Collect all solid, clutter, and unbroken breakable props across all active
 * chunks for batched `InstancedMesh` rendering.
 * @param {ReturnType<typeof createChunkPropStream> | null} stream
 * @param {ReturnType<import('./breakables.js').createBreakablesState> | null} [breakablesState]
 */
export function collectActiveChunkProps(stream, breakablesState = null) {
  const solidProps = [];
  const clutterProps = [];
  const breakableProps = [];
  if (!stream || stream.activeChunkIds.size === 0) {
    return { solidProps, clutterProps, breakableProps };
  }

  for (const id of stream.activeChunkIds) {
    const rec = getChunkProps(stream, id);
    for (let i = 0; i < rec.solidProps.length; i++) {
      solidProps.push(rec.solidProps[i]);
    }
    for (let i = 0; i < rec.clutterProps.length; i++) {
      clutterProps.push(rec.clutterProps[i]);
    }
    for (let i = 0; i < rec.breakableProps.length; i++) {
      const bp = rec.breakableProps[i];
      if (!isBreakableBroken(breakablesState, bp.id)) {
        breakableProps.push(bp);
      }
    }
  }

  return { solidProps, clutterProps, breakableProps };
}

/**
 * O(1) chunk-local spatial query for solid obstacles within `maxDist` meters
 * of `pos` across active chunks. Never returns non-solid clutter or breakables.
 * @param {ReturnType<typeof createChunkPropStream> | null} stream
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} maxDist
 * @param {number} [planetRadius]
 */
export function queryChunkSolidObstacles(
  stream,
  pos,
  maxDist,
  planetRadius = stream?.radius ?? PLANET_RADIUS,
) {
  const results = [];
  if (!stream || !pos || stream.activeChunkIds.size === 0) return results;

  for (const id of stream.activeChunkIds) {
    const rec = stream.cache.get(id);
    if (!rec || rec.solidProps.length === 0) continue;
    const chunkReach = maxDist + rec.boundingRadius + CHUNK_BROADPHASE_PADDING;
    if (!withinChordDistance(pos, rec.center, chunkReach, planetRadius)) continue;
    const list = rec.solidProps;
    for (let i = 0; i < list.length; i++) {
      const prop = list[i];
      if (!prop || prop.solid === false) continue;
      if (withinChordDistance(pos, prop.pos, maxDist + prop.radius, planetRadius)) {
        results.push(prop);
      }
    }
  }

  return results;
}

/**
 * O(1) chunk-local spatial query for breakable props within `maxDist` meters
 * of `pos` across active chunks.
 * @param {ReturnType<typeof createChunkPropStream> | null} stream
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} maxDist
 * @param {number} [planetRadius]
 */
export function queryChunkBreakables(
  stream,
  pos,
  maxDist,
  planetRadius = stream?.radius ?? PLANET_RADIUS,
) {
  const results = [];
  if (!stream || !pos || stream.activeChunkIds.size === 0) return results;

  for (const id of stream.activeChunkIds) {
    const rec = stream.cache.get(id);
    if (!rec || rec.breakableProps.length === 0) continue;
    const chunkReach = maxDist + rec.boundingRadius + CHUNK_BROADPHASE_PADDING;
    if (!withinChordDistance(pos, rec.center, chunkReach, planetRadius)) continue;
    const list = rec.breakableProps;
    for (let i = 0; i < list.length; i++) {
      const prop = list[i];
      if (!prop || !prop.breakable) continue;
      if (withinChordDistance(pos, prop.pos, maxDist + prop.radius, planetRadius)) {
        results.push(prop);
      }
    }
  }

  return results;
}

/**
 * Clear active chunk set and prop cache (e.g. on new Run).
 * @param {ReturnType<typeof createChunkPropStream> | null} stream
 */
export function clearChunkPropStream(stream) {
  if (!stream) return;
  stream.activeChunkIds.clear();
  stream.cache.clear();
  stream.version = 0;
}
