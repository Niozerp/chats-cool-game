import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  POOL_BASE_CAPS,
  createParticleSystem,
  createRingPool,
} from '../src/render/effects.js';

describe('Zero-allocation ring-buffer pool logic (ticket #117)', () => {
  it('recycles pre-allocated slot objects, overwrites oldest when full, and expires cleanly', () => {
    const createdSlots = [];
    const pool = createRingPool(4, {
      minCap: 2,
      createSlot: () => {
        const slot = { id: null, life: 0, maxLife: 1 };
        createdSlots.push(slot);
        return slot;
      },
    });

    // Pre-allocated for Ultra (1.25x baseCap = 5).
    expect(createdSlots).toHaveLength(5);
    expect(pool.getEffectiveCap()).toBe(4);

    const s1 = pool.acquire(1.0);
    s1.id = 'a';
    const s2 = pool.acquire(1.0);
    s2.id = 'b';
    const s3 = pool.acquire(1.0);
    s3.id = 'c';
    const s4 = pool.acquire(1.0);
    s4.id = 'd';
    expect(pool.getActiveCount()).toBe(4);

    // Acquiring past capacity overwrites the oldest slot (s1) without allocating a new object.
    const s5 = pool.acquire(1.0);
    expect(s5).toBe(s1);
    s5.id = 'e';
    expect(pool.getActiveCount()).toBe(4);
    expect(createdSlots).toHaveLength(5);

    const activeIds = [];
    pool.forEachActive((slot) => activeIds.push(slot.id));
    expect(activeIds.sort()).toEqual(['b', 'c', 'd', 'e']);

    // Expire all slots.
    pool.step(1.2);
    expect(pool.getActiveCount()).toBe(0);
  });

  it('scales effective capacity across Low/Medium/High/Ultra tiers and trims excess on step-down', () => {
    const pool = createRingPool(100, {
      minCap: 8,
      createSlot: () => ({ life: 0, maxLife: 1 }),
    });

    pool.setScale(1.25);
    expect(pool.getEffectiveCap()).toBe(125);
    for (let i = 0; i < 125; i++) pool.acquire(2.0);
    expect(pool.getActiveCount()).toBe(125);

    pool.setScale(1.0);
    expect(pool.getEffectiveCap()).toBe(100);
    expect(pool.getActiveCount()).toBe(100);

    pool.setScale(0.75);
    expect(pool.getEffectiveCap()).toBe(75);
    expect(pool.getActiveCount()).toBe(75);

    pool.setScale(0.4);
    expect(pool.getEffectiveCap()).toBe(40);
    expect(pool.getActiveCount()).toBe(40);

    // Tiny pool respects minCap floor even on Low.
    const critPool = createRingPool(10, {
      minCap: 6,
      createSlot: () => ({ life: 0, maxLife: 1 }),
    });
    critPool.setScale(0.4);
    expect(critPool.getEffectiveCap()).toBe(6);
  });
});

describe('Multi-shape pooled VFX system (ticket #117)', () => {
  it('creates 5 fixed-capacity InstancedMesh pools with HDR bloom-ready sparks and decal rings', () => {
    const scene = new THREE.Scene();
    const vfx = createParticleSystem(scene);

    expect(scene.children).toHaveLength(5);
    for (const child of scene.children) {
      expect(child.isInstancedMesh).toBe(true);
      expect(child.castShadow).toBe(false);
      expect(child.receiveShadow).toBe(false);
      expect(child.frustumCulled).toBe(false);
    }
    expect(vfx.meshes.sparks.material.toneMapped).toBe(false);
    expect(vfx.meshes.decalRings.material.toneMapped).toBe(false);

    expect(vfx.getPoolCaps()).toEqual({
      cubes: POOL_BASE_CAPS.cubes,
      smoke: POOL_BASE_CAPS.smoke,
      sparks: POOL_BASE_CAPS.sparks,
      decalRings: POOL_BASE_CAPS.decalRings,
      skids: POOL_BASE_CAPS.skids,
      total:
        POOL_BASE_CAPS.cubes +
        POOL_BASE_CAPS.smoke +
        POOL_BASE_CAPS.sparks +
        POOL_BASE_CAPS.decalRings +
        POOL_BASE_CAPS.skids,
    });
  });

  it('routes all 5 VFX shapes into their own pools, updates transforms, and expires cleanly', () => {
    const scene = new THREE.Scene();
    const vfx = createParticleSystem(scene);
    const up = { x: 0, y: 1, z: 0 };
    const fwd = { x: 0, y: 0, z: 1 };

    vfx.spawnPop(0, 10, 0, up, 0x8fd175, 6);
    vfx.spawnSmoke(0, 10, 0, up, { count: 3 });
    vfx.spawnSparks(0, 10, 0, up, { color: 0xffb703, count: 5, speed: 6 });
    vfx.spawnDecalRing(0, 10, 0, up, { color: 0xff6b4a, startRadius: 0.6, endRadius: 4.5, life: 0.45 });
    vfx.emitSkidSegment(0, 10, 0, up, fwd, { width: 0.34, length: 0.9, life: 3.5 });

    expect(vfx.getPoolCounts()).toEqual({
      cubes: 6,
      smoke: 3,
      sparks: 5,
      decalRings: 1,
      skids: 1,
      total: 16,
    });

    vfx.update(0.1);
    expect(vfx.meshes.cubes.count).toBe(6);
    expect(vfx.meshes.smoke.count).toBe(3);
    expect(vfx.meshes.sparks.count).toBe(5);
    expect(vfx.meshes.decalRings.count).toBe(1);
    expect(vfx.meshes.skids.count).toBe(1);

    // After 1.5 s, transient VFX expire while 3.5 s tire skid persists.
    vfx.update(1.5);
    expect(vfx.getPoolCounts().cubes).toBe(0);
    expect(vfx.getPoolCounts().smoke).toBe(0);
    expect(vfx.getPoolCounts().sparks).toBe(0);
    expect(vfx.getPoolCounts().decalRings).toBe(0);
    expect(vfx.getPoolCounts().skids).toBe(1);

    // After another 2.5 s, skid expires too.
    vfx.update(2.5);
    expect(vfx.getActiveCount()).toBe(0);
    expect(vfx.meshes.skids.count).toBe(0);
  });

  it('scales caps across 40/75/100/125% tiers while preserving gameplay-critical cues on Low', () => {
    const scene = new THREE.Scene();
    const vfx = createParticleSystem(scene);

    vfx.setParticleScale(0.4);
    const lowCaps = vfx.getPoolCaps();
    expect(lowCaps.cubes).toBe(Math.round(POOL_BASE_CAPS.cubes * 0.4));
    expect(lowCaps.smoke).toBe(Math.round(POOL_BASE_CAPS.smoke * 0.4));
    expect(lowCaps.sparks).toBe(Math.round(POOL_BASE_CAPS.sparks * 0.4));
    expect(lowCaps.decalRings).toBeGreaterThanOrEqual(8);
    expect(lowCaps.skids).toBe(Math.round(POOL_BASE_CAPS.skids * 0.4));

    // Critical decal ring & critical spark cue always emit >= 1 slot even on Low.
    vfx.spawnDecalRing(0, 10, 0, { x: 0, y: 1, z: 0 }, { color: 0x38ff9c, critical: true });
    vfx.spawnSparks(0, 10, 0, { x: 0, y: 1, z: 0 }, { color: 0xffb703, count: 1, critical: true });
    expect(vfx.getPoolCounts().decalRings).toBe(1);
    expect(vfx.getPoolCounts().sparks).toBeGreaterThanOrEqual(1);

    vfx.setParticleScale(1.25);
    expect(vfx.getPoolCaps().cubes).toBe(Math.round(POOL_BASE_CAPS.cubes * 1.25));

    vfx.clear();
    expect(vfx.getActiveCount()).toBe(0);
    expect(vfx.meshes.decalRings.count).toBe(0);
  });
});
