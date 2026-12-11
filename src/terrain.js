// Logic layer: seeded spherical terrain height and streaming cube-sphere chunks
// (ADR-0004, ticket #43). Pure, zero three.js dependencies.

import { PLANET_RADIUS, normalize, localFrame, surfacePoint, greatCircleDistance } from './sphere.js';
import { sampleBiomeGroundColor } from './biomes.js';

/** Nominal peak amplitude of Planet hills, in meters. */
export const TERRAIN_HILL_AMPLITUDE = 28;
/** Nominal mean chunk width in meters (cube-sphere face arc / CHUNKS_PER_FACE; ~166 m at face center, ~118 m at corners). */
export const CHUNK_SIZE = 130;
/** Cube-sphere grid subdivisions per face derived from CHUNK_SIZE. */
export const CHUNKS_PER_FACE = Math.max(1, Math.round((Math.PI * PLANET_RADIUS) / (2 * CHUNK_SIZE)));
/** Vertex grid subdivisions per chunk side. */
export const CHUNK_SEGMENTS = 12;
/** Great-circle radius from active body within which chunks are built (well past fog). */
export const CHUNK_LOAD_RADIUS = 360;
/** Great-circle radius beyond which chunks are dropped (hysteresis band avoids thrashing). */
export const CHUNK_DROP_RADIUS = 440;

const OCTAVES = [
  { freq: 4.5, weight: 0.72 },
  { freq: 9, weight: 0.22 },
  { freq: 18, weight: 0.06 },
];

// 12 standard 3D Perlin gradients.
const GRAD3 = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPermTable(seed) {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  return perm;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + t * (b - a);
}

function grad(hash, x, y, z) {
  const g = GRAD3[hash % 12];
  return g[0] * x + g[1] * y + g[2] * z;
}

function noise3D(perm, x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;

  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;

  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);

  const A = perm[X] + Y;
  const AA = perm[A] + Z;
  const AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y;
  const BA = perm[B] + Z;
  const BB = perm[B + 1] + Z;

  const x1 = lerp(grad(perm[AA], xf, yf, zf), grad(perm[BA], xf - 1, yf, zf), u);
  const x2 = lerp(grad(perm[AB], xf, yf - 1, zf), grad(perm[BB], xf - 1, yf - 1, zf), u);
  const y1 = lerp(x1, x2, v);

  const x3 = lerp(grad(perm[AA + 1], xf, yf, zf - 1), grad(perm[BA + 1], xf - 1, yf, zf - 1), u);
  const x4 = lerp(grad(perm[AB + 1], xf, yf - 1, zf - 1), grad(perm[BB + 1], xf - 1, yf - 1, zf - 1), u);
  const y2 = lerp(x3, x4, v);

  return lerp(y1, y2, w);
}

function normalizePads(pads, radius) {
  if (!Array.isArray(pads) || pads.length === 0) return [];
  return pads.map((p) => {
    const blendRadius = Math.max(p.radius, p.blendRadius ?? p.radius + 35);
    return {
      center: normalize(p.center),
      radius: p.radius,
      blendRadius,
      blendCos: Math.cos(blendRadius / radius),
      height: p.height,
    };
  });
}

/**
 * Create a deterministic terrain sampler for a Planet Seed.
 * @param {number} [seed]
 * @param {number} [radius]
 * @param {{ center: { x: number, y: number, z: number }, radius: number, blendRadius?: number, height: number }[]} [pads]
 */
export function createTerrain(seed = 1, radius = PLANET_RADIUS, pads = []) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  const perm = buildPermTable(normalizedSeed);
  const rand = mulberry32(normalizedSeed ^ 0x9e3779b9);
  // Seeded domain offsets so distinct seeds shift the 3D noise lattice too.
  const offset = {
    x: (rand() - 0.5) * 100,
    y: (rand() - 0.5) * 100,
    z: (rand() - 0.5) * 100,
  };
  return {
    seed: normalizedSeed,
    radius,
    perm,
    offset,
    amplitude: TERRAIN_HILL_AMPLITUDE,
    pads: normalizePads(pads, radius),
  };
}

/**
 * Replace the flattened Town pads on a terrain sampler.
 * @param {ReturnType<typeof createTerrain>} terrain
 * @param {{ center: { x: number, y: number, z: number }, radius: number, blendRadius?: number, height: number }[]} pads
 */
export function setTerrainPads(terrain, pads) {
  terrain.pads = normalizePads(pads, terrain.radius);
  return terrain;
}

/**
 * Sample terrain elevation in meters relative to PLANET_RADIUS at unit direction `pos`.
 * @param {ReturnType<typeof createTerrain>} terrain
 * @param {{ x: number, y: number, z: number }} pos
 * @returns {number}
 */
export function sampleTerrainHeight(terrain, pos) {
  const u = normalize(pos);
  let sum = 0;
  for (let i = 0; i < OCTAVES.length; i++) {
    const { freq, weight } = OCTAVES[i];
    const n = noise3D(
      terrain.perm,
      u.x * freq + terrain.offset.x,
      u.y * freq + terrain.offset.y,
      u.z * freq + terrain.offset.z,
    );
    sum += n * weight;
  }
  // 3D Perlin noise has typical range ~[-0.7, 0.7]; scale so hills span tens of meters.
  let h = sum * terrain.amplitude * 1.4;
  const pads = terrain.pads;
  if (pads && pads.length > 0) {
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      const dDot = u.x * pad.center.x + u.y * pad.center.y + u.z * pad.center.z;
      if (dDot < pad.blendCos) continue;
      const dist = greatCircleDistance(u, pad.center, terrain.radius);
      if (dist <= pad.radius) return pad.height;
      if (dist < pad.blendRadius) {
        const s = (dist - pad.radius) / (pad.blendRadius - pad.radius);
        const t = s * s * (3 - 2 * s);
        h = pad.height + (h - pad.height) * t;
      }
    }
  }
  return h;
}

/**
 * 3D world-space point on (or above) the hilly terrain surface at unit direction `pos`.
 * @param {ReturnType<typeof createTerrain>} terrain
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [planetRadius]
 * @param {number} [altitude]
 * @returns {{ x: number, y: number, z: number }}
 */
export function terrainSurfacePoint(terrain, pos, altitude = 0) {
  const h = sampleTerrainHeight(terrain, pos);
  return surfacePoint(pos, terrain.radius, h + altitude);
}

const NORMAL_STEP = 1.0; // meters in tangent plane for finite-difference normal

/**
 * Outward unit surface normal of the hilly terrain at unit direction `pos`.
 * Computed via central finite differences in the local tangent frame so adjacent
 * chunks share identical normals at shared boundary vertices.
 * @param {ReturnType<typeof createTerrain>} terrain
 * @param {{ x: number, y: number, z: number }} pos
 * @returns {{ x: number, y: number, z: number }}
 */
export function sampleTerrainNormal(terrain, pos) {
  const frame = localFrame(pos);
  const { up, forward, right } = frame;
  const eps = NORMAL_STEP / terrain.radius;
  const hF1 = sampleTerrainHeight(terrain, {
    x: up.x + forward.x * eps, y: up.y + forward.y * eps, z: up.z + forward.z * eps,
  });
  const hF0 = sampleTerrainHeight(terrain, {
    x: up.x - forward.x * eps, y: up.y - forward.y * eps, z: up.z - forward.z * eps,
  });
  const hR1 = sampleTerrainHeight(terrain, {
    x: up.x + right.x * eps, y: up.y + right.y * eps, z: up.z + right.z * eps,
  });
  const hR0 = sampleTerrainHeight(terrain, {
    x: up.x - right.x * eps, y: up.y - right.y * eps, z: up.z - right.z * eps,
  });
  const dhDf = (hF1 - hF0) / (2 * NORMAL_STEP);
  const dhDr = (hR1 - hR0) / (2 * NORMAL_STEP);
  return normalize({
    x: up.x - forward.x * dhDf - right.x * dhDr,
    y: up.y - forward.y * dhDf - right.y * dhDr,
    z: up.z - forward.z * dhDf - right.z * dhDr,
  });
}

// Six right-handed cube faces: cross(axisU, axisV) === normal for outward CCW winding.
const CUBE_FACES = [
  { normal: { x: 1, y: 0, z: 0 }, axisU: { x: 0, y: 0, z: -1 }, axisV: { x: 0, y: 1, z: 0 } },
  { normal: { x: -1, y: 0, z: 0 }, axisU: { x: 0, y: 0, z: 1 }, axisV: { x: 0, y: 1, z: 0 } },
  { normal: { x: 0, y: 1, z: 0 }, axisU: { x: 1, y: 0, z: 0 }, axisV: { x: 0, y: 0, z: -1 } },
  { normal: { x: 0, y: -1, z: 0 }, axisU: { x: 1, y: 0, z: 0 }, axisV: { x: 0, y: 0, z: 1 } },
  { normal: { x: 0, y: 0, z: 1 }, axisU: { x: 1, y: 0, z: 0 }, axisV: { x: 0, y: 1, z: 0 } },
  { normal: { x: 0, y: 0, z: -1 }, axisU: { x: -1, y: 0, z: 0 }, axisV: { x: 0, y: 1, z: 0 } },
];

export function cubeFacePoint(faceIndex, u, v) {
  const f = CUBE_FACES[faceIndex];
  return normalize({
    x: f.normal.x + f.axisU.x * u + f.axisV.x * v,
    y: f.normal.y + f.axisU.y * u + f.axisV.y * v,
    z: f.normal.z + f.axisU.z * u + f.axisV.z * v,
  });
}

export function chunkId(face, ix, iy) {
  return `${face}:${ix}:${iy}`;
}

export function parseChunkId(id) {
  const parts = id.split(':');
  return { face: Number(parts[0]), ix: Number(parts[1]), iy: Number(parts[2]) };
}

export function chunkUvBounds(id, chunksPerFace = CHUNKS_PER_FACE) {
  const { face, ix, iy } = typeof id === 'string' ? parseChunkId(id) : id;
  return {
    face,
    ix,
    iy,
    u0: -1 + (ix * 2) / chunksPerFace,
    u1: -1 + ((ix + 1) * 2) / chunksPerFace,
    v0: -1 + (iy * 2) / chunksPerFace,
    v1: -1 + ((iy + 1) * 2) / chunksPerFace,
  };
}

export function chunkPointAt(id, tu, tv, chunksPerFace = CHUNKS_PER_FACE) {
  const { face, u0, u1, v0, v1 } = chunkUvBounds(id, chunksPerFace);
  return cubeFacePoint(face, u0 + (u1 - u0) * tu, v0 + (v1 - v0) * tv);
}

export function chunkCenter(id, chunksPerFace = CHUNKS_PER_FACE) {
  return chunkPointAt(id, 0.5, 0.5, chunksPerFace);
}

// Precomputed unit centers for the cube-sphere grid so streaming checks are fast dot products.
let defaultChunkGrid = null;
function getChunkGrid() {
  if (defaultChunkGrid) return defaultChunkGrid;
  defaultChunkGrid = [];
  for (let face = 0; face < 6; face++) {
    for (let iy = 0; iy < CHUNKS_PER_FACE; iy++) {
      for (let ix = 0; ix < CHUNKS_PER_FACE; ix++) {
        const id = chunkId(face, ix, iy);
        const center = chunkCenter({ face, ix, iy });
        defaultChunkGrid.push({ id, center });
      }
    }
  }
  return defaultChunkGrid;
}

/**
 * Compute streaming chunk ring transitions around unit position `pos`.
 * Chunks within CHUNK_LOAD_RADIUS are added; active chunks beyond CHUNK_DROP_RADIUS are dropped.
 * @param {Set<string>} activeIds
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [planetRadius]
 * @returns {{ active: Set<string>, toLoad: string[], toDrop: string[] }}
 */
export function updateChunkRing(activeIds, pos, planetRadius = PLANET_RADIUS) {
  const u = normalize(pos);
  const loadCos = Math.cos(CHUNK_LOAD_RADIUS / planetRadius);
  const dropCos = Math.cos(CHUNK_DROP_RADIUS / planetRadius);

  const grid = getChunkGrid();
  const active = new Set(activeIds);
  const toLoad = [];
  const toDrop = [];

  for (let i = 0; i < grid.length; i++) {
    const c = grid[i];
    const d = u.x * c.center.x + u.y * c.center.y + u.z * c.center.z;
    const isActive = active.has(c.id);
    if (!isActive && d >= loadCos) {
      active.add(c.id);
      toLoad.push({ id: c.id, dot: d });
    } else if (isActive && d < dropCos) {
      active.delete(c.id);
      toDrop.push(c.id);
    }
  }

  // Sort loads nearest-first so incremental per-frame builds prioritize closer terrain.
  toLoad.sort((a, b) => b.dot - a.dot);
  return { active, toLoad: toLoad.map((item) => item.id), toDrop };
}

/**
 * Build pure typed-array geometry data for one cube-sphere terrain chunk.
 * Vertices along shared chunk edges evaluate identical unit directions and
 * finite-difference normals, so adjacent chunks join with zero cracks or seams.
 * @param {ReturnType<typeof createTerrain>} terrain
 * @param {string} id
 * @param {{ planetRadius?: number, chunksPerFace?: number, segments?: number }} [opts]
 */
export function buildChunkGeometryData(terrain, id, opts = {}) {
  const planetRadius = terrain.radius;
  const segments = opts.segments ?? CHUNK_SEGMENTS;
  const { face, ix, iy } = parseChunkId(id);

  const stride = segments + 1;
  const vertCount = stride * stride;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const indices = new Uint16Array(segments * segments * 6);

  const u0 = -1 + (ix * 2) / CHUNKS_PER_FACE;
  const u1 = -1 + ((ix + 1) * 2) / CHUNKS_PER_FACE;
  const v0 = -1 + (iy * 2) / CHUNKS_PER_FACE;
  const v1 = -1 + ((iy + 1) * 2) / CHUNKS_PER_FACE;

  let vi = 0;
  for (let row = 0; row <= segments; row++) {
    const tv = row / segments;
    const v = v0 + (v1 - v0) * tv;
    for (let col = 0; col <= segments; col++) {
      const tu = col / segments;
      const u = u0 + (u1 - u0) * tu;
      const dir = cubeFacePoint(face, u, v);
      const h = sampleTerrainHeight(terrain, dir);
      const r = planetRadius + h;
      const n = sampleTerrainNormal(terrain, dir);

      positions[vi] = dir.x * r;
      positions[vi + 1] = dir.y * r;
      positions[vi + 2] = dir.z * r;
      normals[vi] = n.x;
      normals[vi + 1] = n.y;
      normals[vi + 2] = n.z;

      // Smooth Biome ground palette + subtle elevation shading (ticket #88).
      const rgb = sampleBiomeGroundColor(terrain.seed, dir, h, terrain.amplitude);
      colors[vi] = rgb.r;
      colors[vi + 1] = rgb.g;
      colors[vi + 2] = rgb.b;
      vi += 3;
    }
  }

  let ii = 0;
  for (let row = 0; row < segments; row++) {
    for (let col = 0; col < segments; col++) {
      const a = row * stride + col;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Outward CCW winding matching cross(axisU, axisV) === normal.
      indices[ii++] = a;
      indices[ii++] = b;
      indices[ii++] = d;
      indices[ii++] = a;
      indices[ii++] = d;
      indices[ii++] = c;
    }
  }

  return { id, positions, normals, colors, indices };
}
