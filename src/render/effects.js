// Render-layer particle bursts: pooled single-InstancedMesh particles for
// drift smoke, Zombie pop-apart pieces (no blood), coin sparkles, and confetti.
import * as THREE from 'three';

const BASE_MAX_PARTICLES = 240;
const ULTRA_MAX_PARTICLES = 300;
const TOY_POP_ACCENTS = [0x8fd175, 0xfacc15, 0x38bdf8, 0xc084fc, 0xfb923c];

function tangentBasis(up) {
  const ux = up.x;
  const uy = up.y;
  const uz = up.z;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const nx = ux / uLen;
  const ny = uy / uLen;
  const nz = uz / uLen;
  // Pick a reference axis not parallel to up.
  const rx = Math.abs(ny) < 0.9 ? 0 : 1;
  const ry = Math.abs(ny) < 0.9 ? 1 : 0;
  const rz = 0;
  // t1 = normalize(ref x up)
  let t1x = ry * nz - rz * ny;
  let t1y = rz * nx - rx * nz;
  let t1z = rx * ny - ry * nx;
  const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1Len;
  t1y /= t1Len;
  t1z /= t1Len;
  // t2 = up x t1
  const t2x = ny * t1z - nz * t1y;
  const t2y = nz * t1x - nx * t1z;
  const t2z = nx * t1y - ny * t1x;
  return { nx, ny, nz, t1x, t1y, t1z, t2x, t2y, t2z };
}

export function createParticleSystem(scene) {
  const geo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.InstancedMesh(geo, mat, ULTRA_MAX_PARTICLES);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);

  const dummy = new THREE.Object3D();
  const colorTmp = new THREE.Color();
  const particles = [];
  let particleScale = 1;
  let maxParticles = BASE_MAX_PARTICLES;

  function setParticleScale(scale) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
    particleScale = Math.max(0.4, Math.min(1.25, s));
    maxParticles = Math.min(ULTRA_MAX_PARTICLES, Math.max(32, Math.round(BASE_MAX_PARTICLES * particleScale)));
    if (particles.length > maxParticles) {
      particles.splice(0, particles.length - maxParticles);
    }
  }

  function scaledCount(count) {
    return Math.max(2, Math.round(count * particleScale));
  }

  function pushParticle(p) {
    if (particles.length >= maxParticles) {
      particles.shift();
    }
    particles.push(p);
  }

  function spawnBurst(x, y, z, color, count = 10, speed = 5, life = 0.55) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      const vy = speed * (0.4 + Math.random() * 0.9);
      pushParticle({
        x, y, z,
        vx: Math.cos(angle) * spd,
        vy,
        vz: Math.sin(angle) * spd,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        spin: 4.5,
        scale: 1.0,
        color,
        up: null,
        life,
        maxLife: life,
        gravity: 14,
      });
    }
  }

  function spawnSmoke(x, y, z, up = { x: 0, y: 1, z: 0 }) {
    const rise = 1.2 + Math.random() * 0.8;
    pushParticle({
      x: x + up.x * 0.15 + (Math.random() - 0.5) * 0.5,
      y: y + up.y * 0.15 + (Math.random() - 0.5) * 0.5,
      z: z + up.z * 0.15 + (Math.random() - 0.5) * 0.5,
      vx: up.x * rise + (Math.random() - 0.5) * 0.8,
      vy: up.y * rise + (Math.random() - 0.5) * 0.8,
      vz: up.z * rise + (Math.random() - 0.5) * 0.8,
      rx: Math.random() * Math.PI,
      ry: Math.random() * Math.PI,
      spin: 3.0,
      scale: 1.3,
      color: 0xf4f6f8,
      up,
      life: 0.42,
      maxLife: 0.42,
      gravity: -1,
    });
  }

  function spawnRadialBurst(x, y, z, up, {
    count,
    angleJitter,
    outMin,
    outRange,
    upMin,
    upRange,
    lift,
    spin,
    scaleFor,
    colorFor,
    lifeFor,
    maxLife,
    gravity,
  }) {
    const b = tangentBasis(up);
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + angleJitter();
      const outSpd = outMin + Math.random() * outRange;
      const upSpd = upMin + Math.random() * upRange;
      const c = Math.cos(angle) * outSpd;
      const s = Math.sin(angle) * outSpd;
      pushParticle({
        x: x + b.nx * lift,
        y: y + b.ny * lift,
        z: z + b.nz * lift,
        vx: b.t1x * c + b.t2x * s + b.nx * upSpd,
        vy: b.t1y * c + b.t2y * s + b.ny * upSpd,
        vz: b.t1z * c + b.t2z * s + b.nz * upSpd,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        spin,
        scale: scaleFor(i),
        color: colorFor(i),
        up: { x: b.nx, y: b.ny, z: b.nz },
        life: lifeFor(i),
        maxLife,
        gravity,
      });
    }
  }

  // Toy-box Zombie pop-apart pieces on death (no blood): tumbling boxy bits
  // tinted to the Zombie's non-red toy color and bright toy accents.
  function spawnPop(x, y, z, up = { x: 0, y: 1, z: 0 }, color = 0x8fd175, count = 8) {
    spawnRadialBurst(x, y, z, up, {
      count: scaledCount(count),
      angleJitter: () => (Math.random() - 0.5) * 0.5,
      outMin: 3.2,
      outRange: 3.8,
      upMin: 3.5,
      upRange: 3.5,
      lift: 0.25,
      spin: 8.5,
      scaleFor: () => 0.85 + Math.random() * 0.55,
      colorFor: (i) => (i % 3 === 0 ? TOY_POP_ACCENTS[i % TOY_POP_ACCENTS.length] : color),
      lifeFor: () => 0.55 + Math.random() * 0.25,
      maxLife: 0.8,
      gravity: 16,
    });
  }

  function spawnSparkle(x, y, z, up = { x: 0, y: 1, z: 0 }, color = 0xfbbf24, count = 6) {
    spawnRadialBurst(x, y, z, up, {
      count: scaledCount(count),
      angleJitter: () => Math.random() * 0.4,
      outMin: 1.6,
      outRange: 1.8,
      upMin: 2.4,
      upRange: 2.0,
      lift: 0.2,
      spin: 9.0,
      scaleFor: () => 0.65,
      colorFor: () => color,
      lifeFor: () => 0.38,
      maxLife: 0.38,
      gravity: 4,
    });
  }

  function spawnConfetti(x, y, z) {
    const colors = [0xff4455, 0xffcc22, 0x33ddff, 0x44ee66, 0xff66dd];
    for (const c of colors) spawnBurst(x, y, z, c, 6, 7, 1.1);
  }

  function update(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      if (p.up) {
        p.vx -= p.up.x * p.gravity * dt;
        p.vy -= p.up.y * p.gravity * dt;
        p.vz -= p.up.z * p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      } else {
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y = Math.max(0.05, p.y + p.vy * dt);
        p.z += p.vz * dt;
      }
      p.rx += dt * p.spin;
      p.ry += dt * (p.spin * 1.2);
    }

    const count = Math.min(particles.length, maxParticles);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const ratio = Math.max(0.08, p.life / p.maxLife);
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, 0);
      dummy.scale.setScalar(ratio * p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, colorTmp.setHex(p.color));
    }
    mesh.count = count;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  return {
    spawnBurst,
    spawnSmoke,
    spawnPop,
    spawnSparkle,
    spawnConfetti,
    update,
    setParticleScale,
    getActiveCount: () => particles.length,
  };
}
