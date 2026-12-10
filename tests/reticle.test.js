import { describe, it, expect } from 'vitest';
import { reticleWorldPoint, rayTargetHit, RETICLE_DISTANCE } from '../src/reticle.js';
import { HIT_RADIUS } from '../src/gun.js';
import { CAR_GUN_ARC, clampGunArc } from '../src/carModels.js';

describe('reticleWorldPoint', () => {
  it('projects RETICLE_DISTANCE meters along the yaw', () => {
    const pt = reticleWorldPoint({ x: 0, z: 0 }, 0); // yaw 0 = +z
    expect(pt.x).toBeCloseTo(0);
    expect(pt.z).toBeCloseTo(RETICLE_DISTANCE);
    const pt2 = reticleWorldPoint({ x: 1, z: 2 }, Math.PI / 2); // yaw 90° = +x
    expect(pt2.x).toBeCloseTo(1 + RETICLE_DISTANCE);
    expect(pt2.z).toBeCloseTo(2);
    expect(RETICLE_DISTANCE).toBe(18);
  });
});

describe('rayTargetHit', () => {
  const origin = { x: 0, z: 0 };

  it('hits a target near the ray inside the distance', () => {
    // Target 10m ahead of yaw 0, 0.5m off the line (within HIT_RADIUS 1).
    expect(rayTargetHit(origin, 0, [{ x: 0.5, z: 10 }])).toBe(true);
  });

  it('misses a target too far off the line', () => {
    expect(rayTargetHit(origin, 0, [{ x: 3, z: 10 }])).toBe(false);
  });

  it('misses a target behind the origin or past the ray end', () => {
    expect(rayTargetHit(origin, 0, [{ x: 0, z: -5 }])).toBe(false);
    expect(rayTargetHit(origin, 0, [{ x: 0, z: 20 }])).toBe(false);
  });

  it('uses the same circular radius as gun.js detectHits', () => {
    expect(rayTargetHit(origin, 0, [{ x: HIT_RADIUS, z: 10 }])).toBe(true);
    expect(rayTargetHit(origin, 0, [{ x: HIT_RADIUS + 0.01, z: 10 }])).toBe(false);
  });
});

describe('clampGunArc (ticket #33)', () => {
  it('clamps to ±60°', () => {
    expect(clampGunArc(0)).toBe(0);
    expect(clampGunArc(CAR_GUN_ARC)).toBe(CAR_GUN_ARC);
    expect(clampGunArc(-CAR_GUN_ARC)).toBe(-CAR_GUN_ARC);
    expect(clampGunArc(CAR_GUN_ARC + 0.5)).toBe(CAR_GUN_ARC);
    expect(clampGunArc(-CAR_GUN_ARC - 0.5)).toBe(-CAR_GUN_ARC);
    expect(CAR_GUN_ARC).toBeCloseTo(Math.PI / 3);
  });
});
