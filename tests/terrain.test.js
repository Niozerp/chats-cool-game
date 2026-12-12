import { describe, it, expect } from 'vitest';
import {
  createTerrain,
  sampleTerrainHeight,
  sampleTerrainNormal,
  terrainSurfacePoint,
  updateChunkRing,
  chunkCenter,
  chunkId,
  chunkPointAt,
  buildChunkGeometryData,
  TERRAIN_HILL_AMPLITUDE,
  CHUNK_SIZE,
  CHUNKS_PER_FACE,
  CHUNK_LOAD_RADIUS,
  CHUNK_DROP_RADIUS,
} from '../src/game/terrain.js';
import { sampleBiome, sampleBiomeGroundColor } from '../src/game/biomes.js';
import { PLANET_RADIUS, localFrame, moveOnSphere, greatCircleDistance, horizonDistance } from '../src/game/sphere.js';

function sampleSpherePoints(count) {
  // Golden-angle Fibonacci spiral for uniform deterministic coverage of the sphere.
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    pts.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });
  }
  return pts;
}

describe('Seeded terrain height (ticket #43)', () => {
  it('produces identical heights for the same Seed and different heights for a different Seed', () => {
    const a1 = createTerrain(42);
    const a2 = createTerrain(42);
    const b = createTerrain(99);
    const pts = sampleSpherePoints(64);

    let diffs = 0;
    for (const p of pts) {
      const h1 = sampleTerrainHeight(a1, p);
      const h2 = sampleTerrainHeight(a2, p);
      const hb = sampleTerrainHeight(b, p);
      expect(h1).toBe(h2);
      if (Math.abs(h1 - hb) > 0.01) diffs++;
    }
    expect(diffs).toBeGreaterThan(50);
  });

  it('produces gentle hills tens of meters high with bounded slopes everywhere on the sphere', () => {
    const terrain = createTerrain(12345);
    const pts = sampleSpherePoints(500);
    let minH = Infinity;
    let maxH = -Infinity;
    let maxSlope = 0;
    const step = 2; // meters

    for (const p of pts) {
      const h = sampleTerrainHeight(terrain, p);
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;

      const frame = localFrame(p);
      const hFwd = sampleTerrainHeight(terrain, moveOnSphere(p, {
        x: frame.forward.x * step,
        y: frame.forward.y * step,
        z: frame.forward.z * step,
      }, PLANET_RADIUS));
      const hRight = sampleTerrainHeight(terrain, moveOnSphere(p, {
        x: frame.right.x * step,
        y: frame.right.y * step,
        z: frame.right.z * step,
      }, PLANET_RADIUS));
      const slope = Math.hypot((hFwd - h) / step, (hRight - h) / step);
      if (slope > maxSlope) maxSlope = slope;
    }

    const relief = maxH - minH;
    expect(TERRAIN_HILL_AMPLITUDE).toBeGreaterThanOrEqual(20);
    expect(relief).toBeGreaterThan(20);
    expect(relief).toBeLessThan(80);
    // Gentle hills: max grade well under 35% (~19 deg) so the Car never gets stuck.
    expect(maxSlope).toBeLessThan(0.35);
  });

  it('computes unit outward terrainSurfacePoint and sampleTerrainNormal tilted by the hill slope', () => {
    const terrain = createTerrain(777);
    const pos = { x: 0, y: 1, z: 0 };
    const h = sampleTerrainHeight(terrain, pos);
    const pt = terrainSurfacePoint(terrain, pos, 2.5);
    expect(Math.hypot(pt.x, pt.y, pt.z)).toBeCloseTo(PLANET_RADIUS + h + 2.5, 6);

    const n = sampleTerrainNormal(terrain, pos);
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 9);
    // Outward normal on a gentle hill stays closely aligned with radial up.
    const dotUp = n.x * pos.x + n.y * pos.y + n.z * pos.z;
    expect(dotUp).toBeGreaterThan(0.9);
    expect(dotUp).toBeLessThanOrEqual(1);
  });
});

describe('Streaming terrain chunk ring (ticket #43)', () => {
  it('loads a ring beyond the fog horizon, builds ahead, and drops behind on movement', () => {
    const start = { x: 0, y: 1, z: 0 };
    const first = updateChunkRing(new Set(), start);
    expect(first.toDrop).toEqual([]);
    expect(first.toLoad.length).toBeGreaterThan(15);
    expect(first.active.size).toBe(first.toLoad.length);
    // Guaranteed coverage past desktop driving horizon (~170-210 m).
    expect(CHUNK_LOAD_RADIUS).toBeGreaterThan(horizonDistance(14, PLANET_RADIUS) + 100);
    expect(CHUNK_DROP_RADIUS).toBeGreaterThan(CHUNK_LOAD_RADIUS);

    // Move 600 m forward: new chunks build ahead and old chunks drop behind.
    const ahead = moveOnSphere(start, { x: 0, y: 0, z: 600 }, PLANET_RADIUS);
    const second = updateChunkRing(first.active, ahead);
    expect(second.toLoad.length).toBeGreaterThan(0);
    expect(second.toDrop.length).toBeGreaterThan(0);
    for (const id of second.toDrop) {
      expect(second.active.has(id)).toBe(false);
      expect(greatCircleDistance(ahead, chunkCenter(id), PLANET_RADIUS)).toBeGreaterThan(CHUNK_DROP_RADIUS);
    }
    // Ring size stays bounded around the player.
    expect(second.active.size).toBeLessThan(80);
  });

  it('keeps chunks in the hysteresis band between loadRadius and dropRadius', () => {
    const start = { x: 0, y: 1, z: 0 };
    const first = updateChunkRing(new Set(), start);
    // Step 25 m: far enough to push outer chunks past loadRadius, not past dropRadius.
    const nudged = moveOnSphere(start, { x: 0, y: 0, z: 25 }, PLANET_RADIUS);
    const next = updateChunkRing(first.active, nudged);
    expect(next.toDrop).toEqual([]);
    expect(CHUNK_SIZE).toBeGreaterThan(50);
    expect(CHUNKS_PER_FACE).toBeGreaterThanOrEqual(12);
  });

  it('builds outward-wound chunk geometry on all 6 faces with seamless shared edges', () => {
    const terrain = createTerrain(2026);
    const segs = 4;
    for (let face = 0; face < 6; face++) {
      const geo = buildChunkGeometryData(terrain, chunkId(face, 0, 0), { segments: segs });
      expect(geo.positions.length).toBe((segs + 1) * (segs + 1) * 3);
      expect(geo.normals.length).toBe(geo.positions.length);
      expect(geo.colors.length).toBe(geo.positions.length);
      expect(geo.indices.length).toBe(segs * segs * 6);

      // Check every triangle winds outward (CCW viewed from outside the sphere).
      for (let i = 0; i < geo.indices.length; i += 3) {
        const ia = geo.indices[i] * 3;
        const ib = geo.indices[i + 1] * 3;
        const ic = geo.indices[i + 2] * 3;
        const ax = geo.positions[ia], ay = geo.positions[ia + 1], az = geo.positions[ia + 2];
        const bx = geo.positions[ib] - ax, by = geo.positions[ib + 1] - ay, bz = geo.positions[ib + 2] - az;
        const cx = geo.positions[ic] - ax, cy = geo.positions[ic + 1] - ay, cz = geo.positions[ic + 2] - az;
        const nx = by * cz - bz * cy;
        const ny = bz * cx - bx * cz;
        const nz = bx * cy - by * cx;
        expect(nx * ax + ny * ay + nz * az).toBeGreaterThan(0);
      }
    }

    // Shared edge between adjacent chunks on the same face matches bit-for-bit.
    const left = buildChunkGeometryData(terrain, chunkId(2, 4, 4), { segments: segs });
    const right = buildChunkGeometryData(terrain, chunkId(2, 5, 4), { segments: segs });
    const stride = segs + 1;
    for (let r = 0; r <= segs; r++) {
      const li = (r * stride + segs) * 3;
      const ri = (r * stride + 0) * 3;
      expect(left.positions[li]).toBeCloseTo(right.positions[ri], 4);
      expect(left.positions[li + 1]).toBeCloseTo(right.positions[ri + 1], 4);
      expect(left.positions[li + 2]).toBeCloseTo(right.positions[ri + 2], 4);
      expect(left.normals[li]).toBeCloseTo(right.normals[ri], 4);
      expect(left.normals[li + 1]).toBeCloseTo(right.normals[ri + 1], 4);
      expect(left.normals[li + 2]).toBeCloseTo(right.normals[ri + 2], 4);
    }
  });
});

describe('Flattened Town pads on terrain (ticket #45)', () => {
  it('flattens terrain height and normal inside a pad and blends smoothly outside', () => {
    const center = { x: 0, y: 1, z: 0 };
    const raw = createTerrain(42);
    const padHeight = sampleTerrainHeight(raw, center);
    const pads = [{ center, radius: 100, blendRadius: 140, height: padHeight }];
    const terrain = createTerrain(42, PLANET_RADIUS, pads);

    // Everywhere well inside the pad sits at the exact padHeight with radial normal.
    for (const offset of [{ x: 0, z: 0 }, { x: 45, z: 0 }, { x: 0, z: -70 }, { x: -60, z: 60 }]) {
      const p = moveOnSphere(center, { x: offset.x, y: 0, z: offset.z }, PLANET_RADIUS);
      expect(sampleTerrainHeight(terrain, p)).toBeCloseTo(padHeight, 6);
      const n = sampleTerrainNormal(terrain, p);
      const dotUp = n.x * p.x + n.y * p.y + n.z * p.z;
      expect(dotUp).toBeGreaterThan(0.9999);
    }

    // Outside blendRadius the terrain matches the unflattened height.
    const far = moveOnSphere(center, { x: 200, y: 0, z: 0 }, PLANET_RADIUS);
    expect(sampleTerrainHeight(terrain, far)).toBeCloseTo(sampleTerrainHeight(raw, far), 6);
  });
});

describe('Biome vertex coloring on terrain chunks (ticket #88)', () => {
  it('writes smooth Biome ground vertex colors that match seamlessly across shared chunk edges', () => {
    const terrain = createTerrain(2026);
    const segs = 4;
    const left = buildChunkGeometryData(terrain, chunkId(2, 4, 4), { segments: segs });
    const right = buildChunkGeometryData(terrain, chunkId(2, 5, 4), { segments: segs });
    const stride = segs + 1;

    // Shared edge vertex colors match seamlessly between adjacent chunks.
    for (let r = 0; r <= segs; r++) {
      const li = (r * stride + segs) * 3;
      const ri = (r * stride + 0) * 3;
      expect(left.colors[li]).toBeCloseTo(right.colors[ri], 5);
      expect(left.colors[li + 1]).toBeCloseTo(right.colors[ri + 1], 5);
      expect(left.colors[li + 2]).toBeCloseTo(right.colors[ri + 2], 5);
    }

    // Center vertex color reflects the Biome ground color at chunkCenter, not uniform > 0.78 white.
    const centerDir = chunkPointAt(chunkId(2, 4, 4), 0.5, 0.5);
    const centerExpected = chunkCenter(chunkId(2, 4, 4));
    expect(centerDir.x).toBeCloseTo(centerExpected.x, 6);
    expect(centerDir.y).toBeCloseTo(centerExpected.y, 6);
    expect(centerDir.z).toBeCloseTo(centerExpected.z, 6);

    const h = sampleTerrainHeight(terrain, centerDir);
    const expectedRgb = sampleBiomeGroundColor(terrain.seed, centerDir, h, terrain.amplitude);
    const midIdx = (2 * stride + 2) * 3;
    expect(left.colors[midIdx]).toBeCloseTo(expectedRgb.r, 5);
    expect(left.colors[midIdx + 1]).toBeCloseTo(expectedRgb.g, 5);
    expect(left.colors[midIdx + 2]).toBeCloseTo(expectedRgb.b, 5);

    // Chunks in different Biomes produce distinct average vertex colors.
    const colorByBiome = new Map();
    for (let ix = 0; ix < CHUNKS_PER_FACE && colorByBiome.size < 5; ix++) {
      for (let iy = 0; iy < CHUNKS_PER_FACE && colorByBiome.size < 5; iy++) {
        const id = chunkId(0, ix, iy);
        const b = sampleBiome(terrain.seed, chunkCenter(id)).primary;
        if (colorByBiome.has(b)) continue;
        const geo = buildChunkGeometryData(terrain, id, { segments: 2 });
        const ci = (1 * 3 + 1) * 3;
        colorByBiome.set(b, [geo.colors[ci], geo.colors[ci + 1], geo.colors[ci + 2]]);
      }
    }
    expect(colorByBiome.size).toBe(5);
    const pine = colorByBiome.get('pine-forest');
    const rocky = colorByBiome.get('rocky-highlands');
    const diff = Math.hypot(pine[0] - rocky[0], pine[1] - rocky[1], pine[2] - rocky[2]);
    expect(diff).toBeGreaterThan(0.12);
  });
});
