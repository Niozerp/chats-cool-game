import { describe, expect, it } from 'vitest';
import { BIOME_IDS } from '../src/assets/biomeAssets.js';
import {
  BIOME_DEFINITIONS,
  sampleBiome,
  sampleBiomeGroundColor,
} from '../src/game/biomes.js';
import { PLANET_RADIUS, localFrame, moveOnSphere } from '../src/game/sphere.js';

function sampleSpherePoints(count) {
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

describe('Seeded 5-Biome spherical field (ticket #88)', () => {
  it('returns identical primary Biome, blend weights, and color for the same (seed, unitPos) and varies across seeds', () => {
    const pts = sampleSpherePoints(64);
    let primaryDiffs = 0;

    for (const p of pts) {
      const a1 = sampleBiome(42, p);
      const a2 = sampleBiome(42, p);
      const b = sampleBiome(999, p);

      expect(a1.primary).toBe(a2.primary);
      expect(a1.weights).toEqual(a2.weights);
      expect(a1.color).toEqual(a2.color);
      expect(BIOME_IDS).toContain(a1.primary);

      if (a1.primary !== b.primary) primaryDiffs++;
    }

    expect(primaryDiffs).toBeGreaterThan(30);
  });

  it('covers all 5 Biomes with balanced area share across multiple seeds', () => {
    const pts = sampleSpherePoints(600);

    for (const seed of [1, 42, 2026]) {
      const counts = Object.fromEntries(BIOME_IDS.map((id) => [id, 0]));
      for (const p of pts) {
        const sample = sampleBiome(seed, p);
        counts[sample.primary] += 1;
      }

      for (const id of BIOME_IDS) {
        expect(BIOME_DEFINITIONS[id], `definition for ${id}`).toBeDefined();
        // Each of the 5 Biomes should cover at least 10% and at most 35% of the sphere.
        const share = counts[id] / pts.length;
        expect(share, `seed ${seed} share for ${id}`).toBeGreaterThan(0.1);
        expect(share, `seed ${seed} share for ${id}`).toBeLessThan(0.35);
      }
    }
  });

  it('produces normalized blend weights summing to 1 and smooth color transitions along great-circle walks', () => {
    const pts = sampleSpherePoints(120);
    for (const p of pts) {
      const s = sampleBiome(42, p);
      let sum = 0;
      let bestId = null;
      let bestWeight = -1;
      for (const id of BIOME_IDS) {
        const w = s.weights[id];
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
        sum += w;
        if (w > bestWeight) {
          bestWeight = w;
          bestId = id;
        }
      }
      expect(sum).toBeCloseTo(1, 6);
      expect(s.primary).toBe(bestId);
      expect(s.color.r).toBeGreaterThanOrEqual(0);
      expect(s.color.r).toBeLessThanOrEqual(1);
      expect(s.color.g).toBeGreaterThanOrEqual(0);
      expect(s.color.g).toBeLessThanOrEqual(1);
      expect(s.color.b).toBeGreaterThanOrEqual(0);
      expect(s.color.b).toBeLessThanOrEqual(1);
    }

    // Walk along an equatorial great circle in 10 m steps and verify smooth color gradient
    // with no single-step color cliff and multiple Biome transitions.
    let pos = { x: 1, y: 0, z: 0 };
    const stepMeters = 10;
    const totalSteps = 400; // 4000 m transect
    let prev = sampleBiome(42, pos);
    let maxColorDelta = 0;
    let transitions = 0;
    let blendedSamples = 0;

    for (let i = 0; i < totalSteps; i++) {
      const frame = localFrame(pos, { x: 0, y: 0, z: 1 });
      pos = moveOnSphere(
        pos,
        {
          x: frame.forward.x * stepMeters,
          y: frame.forward.y * stepMeters,
          z: frame.forward.z * stepMeters,
        },
        PLANET_RADIUS,
      );
      const cur = sampleBiome(42, pos);
      const delta = Math.hypot(
        cur.color.r - prev.color.r,
        cur.color.g - prev.color.g,
        cur.color.b - prev.color.b,
      );
      if (delta > maxColorDelta) maxColorDelta = delta;
      if (cur.primary !== prev.primary) transitions += 1;
      if (cur.weights[cur.primary] < 0.95) blendedSamples += 1;
      prev = cur;
    }

    expect(transitions).toBeGreaterThanOrEqual(4);
    expect(blendedSamples).toBeGreaterThan(10);
    // Smooth blend band prevents sudden single-step jumps.
    expect(maxColorDelta).toBeLessThan(0.08);
  });

  it('partitions the Planet into ~350 to 500 m Biome regions on average', () => {
    // Measure average contiguous Biome run length across 3 orthogonal great-circle transects
    // (total ~28,274 m sampled at 25 m steps).
    const stepMeters = 25;
    const stepsPerCircle = Math.floor((2 * Math.PI * PLANET_RADIUS) / stepMeters);
    const transects = [
      { start: { x: 1, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 } },
      { start: { x: 0, y: 1, z: 0 }, dir: { x: 1, y: 0, z: 0 } },
      { start: { x: 0, y: 0, z: 1 }, dir: { x: 0, y: 1, z: 0 } },
    ];

    let totalRuns = 0;
    let totalDistance = 0;

    for (const { start, dir } of transects) {
      let pos = start;
      let fwd = dir;
      let prevBiome = sampleBiome(42, pos).primary;
      let runs = 1;
      for (let i = 0; i < stepsPerCircle; i++) {
        const frame = localFrame(pos, fwd);
        const nextPos = moveOnSphere(
          pos,
          {
            x: frame.forward.x * stepMeters,
            y: frame.forward.y * stepMeters,
            z: frame.forward.z * stepMeters,
          },
          PLANET_RADIUS,
        );
        // Keep moving along the same great circle.
        const tangent = {
          x: nextPos.x - pos.x,
          y: nextPos.y - pos.y,
          z: nextPos.z - pos.z,
        };
        pos = nextPos;
        fwd = tangent;
        const b = sampleBiome(42, pos).primary;
        if (b !== prevBiome) {
          runs += 1;
          prevBiome = b;
        }
      }
      totalRuns += runs;
      totalDistance += stepsPerCircle * stepMeters;
    }

    const avgRunMeters = totalDistance / totalRuns;
    // Chord lengths across ~350-500 m diameter regions (with occasional same-biome neighbors)
    // average around 320 to 560 m.
    expect(avgRunMeters).toBeGreaterThan(300);
    expect(avgRunMeters).toBeLessThan(600);
  });

  it('applies bounded elevation shading to Biome ground colors', () => {
    const pos = { x: 0, y: 1, z: 0 };
    const low = sampleBiomeGroundColor(42, pos, -25, 28);
    const high = sampleBiomeGroundColor(42, pos, 25, 28);

    expect(high.r).toBeGreaterThan(low.r);
    expect(high.g).toBeGreaterThan(low.g);
    expect(high.b).toBeGreaterThan(low.b);
    for (const c of [low, high]) {
      expect(c.r).toBeGreaterThanOrEqual(0);
      expect(c.r).toBeLessThanOrEqual(1);
      expect(c.g).toBeGreaterThanOrEqual(0);
      expect(c.g).toBeLessThanOrEqual(1);
      expect(c.b).toBeGreaterThanOrEqual(0);
      expect(c.b).toBeLessThanOrEqual(1);
    }
  });
});
