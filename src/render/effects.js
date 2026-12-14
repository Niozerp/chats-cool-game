// Multi-shape zero-allocation pooled VFX and ground decal/ribbon system
// (cubes/debris, soft smoke puffs, velocity-aligned HDR sparks, ground decal
// rings, and pooled rear tire skid ribbons) scaled by graphics quality tier
// (40% Low, 75% Medium, 100% High, 125% Ultra) (ADR-0008, ticket #117).
import * as THREE from 'three';
import { setSurfaceQuaternion } from './surfaceMath.js';

export const POOL_BASE_CAPS = Object.freeze({
  cubes: 140,
  smoke: 80,
  sparks: 100,
  decalRings: 40,
  skids: 120,
});

const ULTRA_SCALE = 1.25;
const MIN_SCALE = 0.4;
const TOY_POP_ACCENTS = [0x8fd175, 0xfacc15, 0x38bdf8, 0xc084fc, 0xfb923c];
const DEFAULT_UP = { x: 0, y: 1, z: 0 };
const DEFAULT_FWD = { x: 0, y: 0, z: 1 };

const _zAxis = new THREE.Vector3(0, 0, 1);
const _velDir = new THREE.Vector3();
const _qTmp = new THREE.Quaternion();

/**
 * Create a fixed-capacity zero-allocation ring-buffer pool.
 * Pre-allocates `Math.ceil(baseCap * maxScale)` reusable slot objects so
 * spawning, recycling, and oldest-slot overwriting produce zero GC churn.
 * @template T
 * @param {number} baseCap
 * @param {{ minCap?: number, maxScale?: number, createSlot: () => T }} opts
 */
export function createRingPool(baseCap, { minCap = 4, maxScale = ULTRA_SCALE, createSlot }) {
  const safeBase = Math.max(1, Math.round(baseCap));
  const floorCap = Math.max(1, Math.min(safeBase, Math.round(minCap)));
  const maxCap = Math.max(floorCap, Math.ceil(safeBase * maxScale));

  /** @type {Array<T & { _active: boolean, _seq: number, life: number, maxLife: number }>} */
  const slots = new Array(maxCap);
  for (let i = 0; i < maxCap; i++) {
    const slot = createSlot();
    slot._active = false;
    slot._seq = 0;
    slot.life = 0;
    slot.maxLife = 1;
    slots[i] = slot;
  }

  let effectiveCap = Math.min(maxCap, Math.max(floorCap, safeBase));
  let activeCount = 0;
  let writeCursor = 0;
  let seqCounter = 0;

  function setScale(scale) {
    const s = Number.isFinite(scale) && scale > 0 ? Math.max(MIN_SCALE, Math.min(maxScale, scale)) : 1;
    const nextCap = Math.min(maxCap, Math.max(floorCap, Math.round(safeBase * s)));
    if (nextCap < effectiveCap) {
      for (let i = nextCap; i < effectiveCap; i++) {
        if (slots[i]._active) {
          slots[i]._active = false;
          activeCount--;
        }
      }
    }
    effectiveCap = nextCap;
    if (writeCursor >= effectiveCap) writeCursor = 0;
    return effectiveCap;
  }

  function acquire(life = 0.5) {
    const dur = Number.isFinite(life) && life > 0 ? life : 0.05;
    let chosenIdx = -1;
    if (activeCount < effectiveCap) {
      for (let step = 0; step < effectiveCap; step++) {
        const idx = (writeCursor + step) % effectiveCap;
        if (!slots[idx]._active) {
          chosenIdx = idx;
          break;
        }
      }
    }
    if (chosenIdx < 0) {
      // Pool full: overwrite the oldest active slot (lowest sequence number).
      let oldestSeq = Infinity;
      chosenIdx = 0;
      for (let i = 0; i < effectiveCap; i++) {
        if (slots[i]._active && slots[i]._seq < oldestSeq) {
          oldestSeq = slots[i]._seq;
          chosenIdx = i;
        }
      }
    } else {
      activeCount++;
    }
    const slot = slots[chosenIdx];
    slot._active = true;
    slot._seq = ++seqCounter;
    slot.life = dur;
    slot.maxLife = dur;
    writeCursor = (chosenIdx + 1) % effectiveCap;
    return slot;
  }

  function step(dt, updater = null) {
    const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;
    for (let i = 0; i < effectiveCap; i++) {
      const slot = slots[i];
      if (!slot._active) continue;
      slot.life -= delta;
      if (slot.life <= 0) {
        slot._active = false;
        activeCount--;
        continue;
      }
      if (updater) updater(slot, delta);
    }
  }

  function forEachActive(fn) {
    for (let i = 0; i < effectiveCap; i++) {
      const slot = slots[i];
      if (slot._active) fn(slot, i);
    }
  }

  function clear() {
    for (let i = 0; i < maxCap; i++) {
      slots[i]._active = false;
      slots[i].life = 0;
    }
    activeCount = 0;
    writeCursor = 0;
  }

  return {
    slots,
    acquire,
    step,
    forEachActive,
    clear,
    setScale,
    getActiveCount: () => activeCount,
    getEffectiveCap: () => effectiveCap,
    getMaxCap: () => maxCap,
  };
}

// Reusable tangent basis scratch object to keep every spawn zero-allocation.
const _basis = { nx: 0, ny: 1, nz: 0, t1x: 1, t1y: 0, t1z: 0, t2x: 0, t2y: 0, t2z: 1 };

function fillTangentBasis(up) {
  const ux = up?.x ?? 0;
  const uy = up?.y ?? 1;
  const uz = up?.z ?? 0;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const nx = ux / uLen;
  const ny = uy / uLen;
  const nz = uz / uLen;
  const rx = Math.abs(ny) < 0.9 ? 0 : 1;
  const ry = Math.abs(ny) < 0.9 ? 1 : 0;
  const rz = 0;
  let t1x = ry * nz - rz * ny;
  let t1y = rz * nx - rx * nz;
  let t1z = rx * ny - ry * nx;
  const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1Len;
  t1y /= t1Len;
  t1z /= t1Len;
  _basis.nx = nx;
  _basis.ny = ny;
  _basis.nz = nz;
  _basis.t1x = t1x;
  _basis.t1y = t1y;
  _basis.t1z = t1z;
  _basis.t2x = ny * t1z - nz * t1y;
  _basis.t2y = nz * t1x - nx * t1z;
  _basis.t2z = nx * t1y - ny * t1x;
  return _basis;
}

function makeBallisticSlot() {
  return {
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    ux: 0, uy: 1, uz: 0,
    rx: 0, ry: 0, spin: 0,
    scale: 1, endScale: 0.1,
    color: 0xffffff,
    hdrScale: 1,
    gravity: 14,
    drag: 0,
  };
}

function makeDecalRingSlot() {
  return {
    x: 0, y: 0, z: 0,
    ux: 0, uy: 1, uz: 0,
    fx: 0, fy: 0, fz: 1,
    startRadius: 0.5,
    endRadius: 3.0,
    color: 0xffffff,
    hdrScale: 1.5,
  };
}

function makeSkidSlot() {
  return {
    x: 0, y: 0, z: 0,
    ux: 0, uy: 1, uz: 0,
    fx: 0, fy: 0, fz: 1,
    width: 0.34,
    length: 0.85,
    color: 0x202530,
  };
}

function createPoolMesh(geometry, material, maxCap, renderOrder = 0) {
  const mesh = new THREE.InstancedMesh(geometry, material, maxCap);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.count = 0;
  if (renderOrder !== 0) mesh.renderOrder = renderOrder;
  return mesh;
}

export function createParticleSystem(scene) {
  const cubePool = createRingPool(POOL_BASE_CAPS.cubes, { minCap: 16, createSlot: makeBallisticSlot });
  const smokePool = createRingPool(POOL_BASE_CAPS.smoke, { minCap: 12, createSlot: makeBallisticSlot });
  const sparkPool = createRingPool(POOL_BASE_CAPS.sparks, { minCap: 16, createSlot: makeBallisticSlot });
  const decalRingPool = createRingPool(POOL_BASE_CAPS.decalRings, { minCap: 8, createSlot: makeDecalRingSlot });
  const skidPool = createRingPool(POOL_BASE_CAPS.skids, { minCap: 20, createSlot: makeSkidSlot });

  // 1. Tumbling toy cubes / debris / confetti
  const cubeMesh = createPoolMesh(
    new THREE.BoxGeometry(0.24, 0.24, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.05 }),
    cubePool.getMaxCap(),
  );

  // 2. Soft smoke puffs (drift smoke, Wreck smoke, landing dust)
  const smokeMesh = createPoolMesh(
    new THREE.IcosahedronGeometry(0.3, 1),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
    smokePool.getMaxCap(),
    1,
  );

  // 3. Velocity-aligned elongated HDR sparks (Drift Boost, wall scrapes, impacts, coins)
  const sparkMesh = createPoolMesh(
    new THREE.BoxGeometry(0.08, 0.08, 0.52),
    new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    sparkPool.getMaxCap(),
    2,
  );

  // 4. Expanding ground decal rings (landing rings, explosion shockwaves, Spitter telegraphs)
  const decalRingGeo = new THREE.RingGeometry(0.68, 1.0, 28);
  decalRingGeo.rotateX(-Math.PI / 2);
  const decalRingMesh = createPoolMesh(
    decalRingGeo,
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      toneMapped: false,
    }),
    decalRingPool.getMaxCap(),
    2,
  );

  // 5. Pooled rear tire skid ribbons hugging local terrain normal
  const skidGeo = new THREE.PlaneGeometry(1.0, 1.0);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMesh = createPoolMesh(
    skidGeo,
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    skidPool.getMaxCap(),
    1,
  );

  scene.add(cubeMesh, smokeMesh, sparkMesh, decalRingMesh, skidMesh);

  const dummy = new THREE.Object3D();
  const colorTmp = new THREE.Color();
  const scratchUp = { x: 0, y: 1, z: 0 };
  const scratchFwd = { x: 0, y: 0, z: 1 };
  let particleScale = 1;

  function setParticleScale(scale) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
    particleScale = Math.max(MIN_SCALE, Math.min(ULTRA_SCALE, s));
    cubePool.setScale(particleScale);
    smokePool.setScale(particleScale);
    sparkPool.setScale(particleScale);
    decalRingPool.setScale(particleScale);
    skidPool.setScale(particleScale);
  }

  function scaledCount(count, { critical = false, min = 2 } = {}) {
    const floor = critical ? Math.max(1, Math.min(count, min)) : Math.min(count, min);
    return Math.max(floor, Math.round(count * particleScale));
  }

  function spawnBurst(x, y, z, color, count = 10, speed = 5, life = 0.55, up = DEFAULT_UP) {
    const b = fillTangentBasis(up);
    const n = scaledCount(count);
    for (let i = 0; i < n; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      const upSpd = speed * (0.4 + Math.random() * 0.9);
      const c = Math.cos(angle) * spd;
      const s = Math.sin(angle) * spd;
      const slot = cubePool.acquire(life);
      slot.x = x;
      slot.y = y;
      slot.z = z;
      slot.vx = b.t1x * c + b.t2x * s + b.nx * upSpd;
      slot.vy = b.t1y * c + b.t2y * s + b.ny * upSpd;
      slot.vz = b.t1z * c + b.t2z * s + b.nz * upSpd;
      slot.ux = b.nx;
      slot.uy = b.ny;
      slot.uz = b.nz;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.spin = 4.5;
      slot.scale = 1.0;
      slot.endScale = 0.08;
      slot.color = color;
      slot.hdrScale = 1;
      slot.gravity = 14;
      slot.drag = 0;
    }
  }

  function spawnSmoke(x, y, z, up = DEFAULT_UP, opts = {}) {
    const b = fillTangentBasis(up);
    const count = opts.count !== undefined ? scaledCount(opts.count, { min: 1 }) : 1;
    const color = opts.color ?? 0xf4f6f8;
    const baseScale = opts.scale ?? 0.95;
    const life = opts.life ?? 0.52;
    const speed = opts.speed ?? 1.4;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spread = (0.25 + Math.random() * 0.55) * speed;
      const rise = (0.9 + Math.random() * 0.7) * speed;
      const c = Math.cos(angle) * spread;
      const s = Math.sin(angle) * spread;
      const slot = smokePool.acquire(life * (0.85 + Math.random() * 0.3));
      slot.x = x + b.nx * 0.18 + (Math.random() - 0.5) * 0.35;
      slot.y = y + b.ny * 0.18 + (Math.random() - 0.5) * 0.35;
      slot.z = z + b.nz * 0.18 + (Math.random() - 0.5) * 0.35;
      slot.vx = b.t1x * c + b.t2x * s + b.nx * rise;
      slot.vy = b.t1y * c + b.t2y * s + b.ny * rise;
      slot.vz = b.t1z * c + b.t2z * s + b.nz * rise;
      slot.ux = b.nx;
      slot.uy = b.ny;
      slot.uz = b.nz;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.spin = 1.8;
      slot.scale = baseScale;
      slot.endScale = baseScale * 2.15;
      slot.color = color;
      slot.hdrScale = 1;
      slot.gravity = -0.9;
      slot.drag = 1.6;
    }
  }

  // Toy-box Zombie pop-apart pieces on death (no blood): tumbling boxy bits
  // tinted to the Zombie's non-red toy color and bright toy accents.
  // Optional `opts` (or a plain direction vector) biases burst velocity along
  // the kill impulse without allocating (ticket #120).
  function spawnPop(x, y, z, up = DEFAULT_UP, color = 0x8fd175, count = 8, opts = null) {
    const b = fillTangentBasis(up);
    const n = scaledCount(count);
    const rawDir = opts && typeof opts.x === 'number' ? opts : opts?.dir ?? null;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let hasDir = false;
    if (rawDir && Number.isFinite(rawDir.x) && Number.isFinite(rawDir.y) && Number.isFinite(rawDir.z)) {
      const dDotN = rawDir.x * b.nx + rawDir.y * b.ny + rawDir.z * b.nz;
      dx = rawDir.x - b.nx * dDotN;
      dy = rawDir.y - b.ny * dDotN;
      dz = rawDir.z - b.nz * dDotN;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 1e-5) {
        dx /= dLen;
        dy /= dLen;
        dz /= dLen;
        hasDir = true;
      }
    }
    const impulseSpeed = Number.isFinite(opts?.impulseSpeed) ? opts.impulseSpeed : 6.5;
    const scaleMult = Number.isFinite(opts?.scale) && opts.scale > 0 ? opts.scale : 1;
    for (let i = 0; i < n; i++) {
      const angle = (i / Math.max(1, n)) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const outSpd = (hasDir ? 2.1 : 3.2) + Math.random() * (hasDir ? 2.6 : 3.8);
      const upSpd = 3.5 + Math.random() * 3.5;
      const fwdSpd = hasDir ? impulseSpeed * (0.55 + Math.random() * 0.7) : 0;
      const c = Math.cos(angle) * outSpd;
      const s = Math.sin(angle) * outSpd;
      const slot = cubePool.acquire(0.55 + Math.random() * 0.25);
      slot.x = x + b.nx * 0.25;
      slot.y = y + b.ny * 0.25;
      slot.z = z + b.nz * 0.25;
      slot.vx = b.t1x * c + b.t2x * s + b.nx * upSpd + dx * fwdSpd;
      slot.vy = b.t1y * c + b.t2y * s + b.ny * upSpd + dy * fwdSpd;
      slot.vz = b.t1z * c + b.t2z * s + b.nz * upSpd + dz * fwdSpd;
      slot.ux = b.nx;
      slot.uy = b.ny;
      slot.uz = b.nz;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.spin = 8.5;
      slot.scale = (0.85 + Math.random() * 0.55) * scaleMult;
      slot.endScale = 0.08;
      slot.color = i % 3 === 0 ? TOY_POP_ACCENTS[i % TOY_POP_ACCENTS.length] : color;
      slot.hdrScale = 1;
      slot.gravity = 16;
      slot.drag = 0;
    }
  }

  function spawnSparks(x, y, z, up = DEFAULT_UP, opts = {}) {
    const b = fillTangentBasis(up);
    const rawCount = opts.count ?? 6;
    const n = scaledCount(rawCount, { critical: Boolean(opts.critical), min: opts.critical ? 1 : 2 });
    const color = opts.color ?? 0xffb703;
    const speed = opts.speed ?? 6.5;
    const life = opts.life ?? 0.34;
    const hdrScale = opts.hdrScale ?? 1.65;
    const dir = opts.dir ?? null;
    for (let i = 0; i < n; i++) {
      const angle = (i / Math.max(1, n)) * Math.PI * 2 + Math.random() * 0.45;
      const outSpd = speed * (0.45 + Math.random() * 0.65);
      const upSpd = speed * (0.35 + Math.random() * 0.55);
      const c = Math.cos(angle) * outSpd;
      const s = Math.sin(angle) * outSpd;
      const slot = sparkPool.acquire(life * (0.8 + Math.random() * 0.35));
      slot.x = x + b.nx * 0.16;
      slot.y = y + b.ny * 0.16;
      slot.z = z + b.nz * 0.16;
      slot.vx = b.t1x * c + b.t2x * s + b.nx * upSpd + (dir ? dir.x * speed * 0.5 : 0);
      slot.vy = b.t1y * c + b.t2y * s + b.ny * upSpd + (dir ? dir.y * speed * 0.5 : 0);
      slot.vz = b.t1z * c + b.t2z * s + b.nz * upSpd + (dir ? dir.z * speed * 0.5 : 0);
      slot.ux = b.nx;
      slot.uy = b.ny;
      slot.uz = b.nz;
      slot.rx = 0;
      slot.ry = 0;
      slot.spin = 0;
      slot.scale = opts.scale ?? 1.0;
      slot.endScale = 0.12;
      slot.color = color;
      slot.hdrScale = hdrScale;
      slot.gravity = opts.gravity ?? 12;
      slot.drag = 0.8;
    }
  }

  function spawnSparkle(x, y, z, up = DEFAULT_UP, color = 0xfbbf24, count = 6, opts = null) {
    spawnSparks(x, y, z, up, {
      color,
      count,
      speed: opts?.speed ?? 3.8,
      life: opts?.life ?? 0.38,
      scale: opts?.scale ?? 0.72,
      gravity: opts?.gravity ?? 4,
      hdrScale: opts?.hdrScale ?? 1.6,
      critical: Boolean(opts?.critical),
    });
  }

  function spawnDecalRing(x, y, z, up = DEFAULT_UP, opts = {}) {
    const b = fillTangentBasis(up);
    const slot = decalRingPool.acquire(opts.life ?? 0.45);
    slot.x = x + b.nx * 0.14;
    slot.y = y + b.ny * 0.14;
    slot.z = z + b.nz * 0.14;
    slot.ux = b.nx;
    slot.uy = b.ny;
    slot.uz = b.nz;
    slot.fx = b.t1x;
    slot.fy = b.t1y;
    slot.fz = b.t1z;
    slot.startRadius = opts.startRadius ?? 0.6;
    slot.endRadius = opts.endRadius ?? 4.0;
    slot.color = opts.color ?? 0xffb703;
    slot.hdrScale = opts.hdrScale ?? 1.5;
  }

  function emitSkidSegment(x, y, z, up = DEFAULT_UP, forward = DEFAULT_FWD, opts = {}) {
    const b = fillTangentBasis(up);
    const slot = skidPool.acquire(opts.life ?? 3.5);
    slot.x = x + b.nx * 0.08;
    slot.y = y + b.ny * 0.08;
    slot.z = z + b.nz * 0.08;
    slot.ux = b.nx;
    slot.uy = b.ny;
    slot.uz = b.nz;
    slot.fx = forward?.x ?? b.t1x;
    slot.fy = forward?.y ?? b.t1y;
    slot.fz = forward?.z ?? b.t1z;
    slot.width = opts.width ?? 0.34;
    slot.length = opts.length ?? 0.9;
    slot.color = opts.color ?? 0x202530;
  }

  function spawnConfetti(x, y, z, up = DEFAULT_UP) {
    const colors = [0xff4455, 0xffcc22, 0x33ddff, 0x44ee66, 0xff66dd];
    for (const c of colors) spawnBurst(x, y, z, c, 6, 7, 1.1, up);
  }

  function stepBallistic(slot, dt) {
    slot.vx -= slot.ux * slot.gravity * dt;
    slot.vy -= slot.uy * slot.gravity * dt;
    slot.vz -= slot.uz * slot.gravity * dt;
    if (slot.drag > 0) {
      const damp = Math.max(0, 1 - slot.drag * dt);
      slot.vx *= damp;
      slot.vy *= damp;
      slot.vz *= damp;
    }
    slot.x += slot.vx * dt;
    slot.y += slot.vy * dt;
    slot.z += slot.vz * dt;
    slot.rx += dt * slot.spin;
    slot.ry += dt * (slot.spin * 1.2);
  }

  function syncMeshCount(mesh, count) {
    mesh.count = count;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function update(dt) {
    cubePool.step(dt, stepBallistic);
    smokePool.step(dt, stepBallistic);
    sparkPool.step(dt, stepBallistic);
    decalRingPool.step(dt);
    skidPool.step(dt);

    // 1. Tumbling cubes
    let cubeIdx = 0;
    const cubeSlots = cubePool.slots;
    for (let i = 0, cap = cubePool.getEffectiveCap(); i < cap; i++) {
      const p = cubeSlots[i];
      if (!p._active) continue;
      const ratio = Math.max(0.08, p.life / p.maxLife);
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, 0);
      dummy.scale.setScalar(ratio * p.scale);
      dummy.updateMatrix();
      cubeMesh.setMatrixAt(cubeIdx, dummy.matrix);
      cubeMesh.setColorAt(cubeIdx, colorTmp.setHex(p.color));
      cubeIdx++;
    }
    syncMeshCount(cubeMesh, cubeIdx);

    // 2. Soft expanding smoke puffs
    let smokeIdx = 0;
    const smokeSlots = smokePool.slots;
    for (let i = 0, cap = smokePool.getEffectiveCap(); i < cap; i++) {
      const p = smokeSlots[i];
      if (!p._active) continue;
      const progress = 1 - Math.max(0, p.life / p.maxLife);
      const radius = p.scale + (p.endScale - p.scale) * progress;
      const fadeScale = Math.max(0.05, 1 - progress * progress);
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, 0);
      dummy.scale.setScalar(radius * fadeScale);
      dummy.updateMatrix();
      smokeMesh.setMatrixAt(smokeIdx, dummy.matrix);
      smokeMesh.setColorAt(smokeIdx, colorTmp.setHex(p.color));
      smokeIdx++;
    }
    syncMeshCount(smokeMesh, smokeIdx);

    // 3. Velocity-aligned elongated HDR sparks
    let sparkIdx = 0;
    const sparkSlots = sparkPool.slots;
    for (let i = 0, cap = sparkPool.getEffectiveCap(); i < cap; i++) {
      const p = sparkSlots[i];
      if (!p._active) continue;
      const ratio = Math.max(0.08, p.life / p.maxLife);
      dummy.position.set(p.x, p.y, p.z);
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      if (speed > 1e-4) {
        _velDir.set(p.vx / speed, p.vy / speed, p.vz / speed);
        _qTmp.setFromUnitVectors(_zAxis, _velDir);
        dummy.quaternion.copy(_qTmp);
      } else {
        dummy.quaternion.identity();
      }
      const stretch = Math.min(2.2, 0.75 + speed * 0.14);
      dummy.scale.set(p.scale * ratio, p.scale * ratio, p.scale * stretch * ratio);
      dummy.updateMatrix();
      sparkMesh.setMatrixAt(sparkIdx, dummy.matrix);
      sparkMesh.setColorAt(sparkIdx, colorTmp.setHex(p.color).multiplyScalar(p.hdrScale * ratio));
      sparkIdx++;
    }
    syncMeshCount(sparkMesh, sparkIdx);

    // 4. Expanding ground decal rings aligned to local sphere normal
    let ringIdx = 0;
    const ringSlots = decalRingPool.slots;
    for (let i = 0, cap = decalRingPool.getEffectiveCap(); i < cap; i++) {
      const p = ringSlots[i];
      if (!p._active) continue;
      const ratio = Math.max(0, p.life / p.maxLife);
      const progress = 1 - ratio;
      const r = p.startRadius + (p.endRadius - p.startRadius) * (1 - (1 - progress) * (1 - progress));
      dummy.position.set(p.x, p.y, p.z);
      scratchUp.x = p.ux;
      scratchUp.y = p.uy;
      scratchUp.z = p.uz;
      scratchFwd.x = p.fx;
      scratchFwd.y = p.fy;
      scratchFwd.z = p.fz;
      setSurfaceQuaternion(dummy, scratchUp, scratchFwd);
      dummy.scale.set(r, 1, r);
      dummy.updateMatrix();
      decalRingMesh.setMatrixAt(ringIdx, dummy.matrix);
      decalRingMesh.setColorAt(ringIdx, colorTmp.setHex(p.color).multiplyScalar(p.hdrScale * ratio));
      ringIdx++;
    }
    syncMeshCount(decalRingMesh, ringIdx);

    // 5. Pooled rear tire skid ribbons
    let skidIdx = 0;
    const skidSlots = skidPool.slots;
    for (let i = 0, cap = skidPool.getEffectiveCap(); i < cap; i++) {
      const p = skidSlots[i];
      if (!p._active) continue;
      const ratio = Math.max(0, p.life / p.maxLife);
      const widthFade = ratio < 0.25 ? ratio / 0.25 : 1;
      dummy.position.set(p.x, p.y, p.z);
      scratchUp.x = p.ux;
      scratchUp.y = p.uy;
      scratchUp.z = p.uz;
      scratchFwd.x = p.fx;
      scratchFwd.y = p.fy;
      scratchFwd.z = p.fz;
      setSurfaceQuaternion(dummy, scratchUp, scratchFwd);
      dummy.scale.set(p.width * widthFade, 1, p.length);
      dummy.updateMatrix();
      skidMesh.setMatrixAt(skidIdx, dummy.matrix);
      skidMesh.setColorAt(skidIdx, colorTmp.setHex(p.color));
      skidIdx++;
    }
    syncMeshCount(skidMesh, skidIdx);
  }

  function clear() {
    cubePool.clear();
    smokePool.clear();
    sparkPool.clear();
    decalRingPool.clear();
    skidPool.clear();
    cubeMesh.count = 0;
    smokeMesh.count = 0;
    sparkMesh.count = 0;
    decalRingMesh.count = 0;
    skidMesh.count = 0;
  }

  function getPoolCounts() {
    const cubes = cubePool.getActiveCount();
    const smoke = smokePool.getActiveCount();
    const sparks = sparkPool.getActiveCount();
    const decalRings = decalRingPool.getActiveCount();
    const skids = skidPool.getActiveCount();
    return { cubes, smoke, sparks, decalRings, skids, total: cubes + smoke + sparks + decalRings + skids };
  }

  function getPoolCaps() {
    const cubes = cubePool.getEffectiveCap();
    const smoke = smokePool.getEffectiveCap();
    const sparks = sparkPool.getEffectiveCap();
    const decalRings = decalRingPool.getEffectiveCap();
    const skids = skidPool.getEffectiveCap();
    return { cubes, smoke, sparks, decalRings, skids, total: cubes + smoke + sparks + decalRings + skids };
  }

  return {
    meshes: {
      cubes: cubeMesh,
      smoke: smokeMesh,
      sparks: sparkMesh,
      decalRings: decalRingMesh,
      skids: skidMesh,
    },
    spawnBurst,
    spawnSmoke,
    spawnPop,
    spawnSparks,
    spawnSparkle,
    spawnDecalRing,
    emitSkidSegment,
    spawnConfetti,
    update,
    clear,
    setParticleScale,
    getPoolCounts,
    getPoolCaps,
    getActiveCount: () => getPoolCounts().total,
  };
}
