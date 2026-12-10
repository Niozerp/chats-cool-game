// Render-layer particle bursts: drift smoke, crate splinters, hit sparks, confetti.
import * as THREE from 'three';

export function createParticleSystem(scene) {
  const geo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  const particles = [];

  function spawnBurst(x, y, z, color, count = 10, speed = 5, life = 0.55) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      const vy = speed * (0.4 + Math.random() * 0.9);
      scene.add(mesh);
      particles.push({
        mesh,
        mat,
        vx: Math.cos(angle) * spd,
        vy,
        vz: Math.sin(angle) * spd,
        life,
        maxLife: life,
        gravity: 14,
      });
    }
  }

  function spawnSmoke(x, y, z, up = { x: 0, y: 1, z: 0 }) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xf4f6f8, transparent: true, opacity: 0.65 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      x + up.x * 0.15 + (Math.random() - 0.5) * 0.5,
      y + up.y * 0.15 + (Math.random() - 0.5) * 0.5,
      z + up.z * 0.15 + (Math.random() - 0.5) * 0.5,
    );
    mesh.scale.setScalar(1.3);
    scene.add(mesh);
    const rise = 1.2 + Math.random() * 0.8;
    particles.push({
      mesh,
      mat,
      vx: up.x * rise + (Math.random() - 0.5) * 0.8,
      vy: up.y * rise + (Math.random() - 0.5) * 0.8,
      vz: up.z * rise + (Math.random() - 0.5) * 0.8,
      up,
      life: 0.42,
      maxLife: 0.42,
      gravity: -1,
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
        scene.remove(p.mesh);
        particles.splice(i, 1);
        continue;
      }
      if (p.up) {
        p.vx -= p.up.x * p.gravity * dt;
        p.vy -= p.up.y * p.gravity * dt;
        p.vz -= p.up.z * p.gravity * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
      } else {
        p.vy -= p.gravity * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y = Math.max(0.05, p.mesh.position.y + p.vy * dt);
        p.mesh.position.z += p.vz * dt;
      }
      p.mesh.rotation.x += dt * 4;
      p.mesh.rotation.y += dt * 5;
      const ratio = p.life / p.maxLife;
      p.mesh.scale.setScalar(Math.max(0.1, ratio * 1.2));
      p.mat.opacity = ratio;
    }
  }

  return { spawnBurst, spawnSmoke, spawnConfetti, update };
}
