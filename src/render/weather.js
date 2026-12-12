// Render-only atmospheric Biome particles & light weather (ticket #118).
// Pooled single-InstancedMesh system (<= 1 draw call, zero per-frame allocations,
// active strictly on Medium+ quality tiers, zero Car physics or visibility impact).
import * as THREE from 'three';
import { getBiomeIdentity, sampleBiome } from '../game/biomes.js';
import { PLANET_RADIUS, localFrame } from '../game/sphere.js';
import { sampleTerrainHeight } from '../game/terrain.js';

export const WEATHER_BASE_PARTICLE_COUNT = 64;
export const WEATHER_MAX_PARTICLES = Math.round(WEATHER_BASE_PARTICLE_COUNT * 1.25); // 80 on Ultra
const RING_RADIUS = 24;
const ALTITUDE_MIN = 1.6;
const ALTITUDE_SPAN = 10.5;

function normalizeTier(tierOrProfile) {
  if (typeof tierOrProfile === 'string') return tierOrProfile.toLowerCase();
  if (tierOrProfile && typeof tierOrProfile.tier === 'string') {
    return tierOrProfile.tier.toLowerCase();
  }
  return 'medium';
}

export function isWeatherEnabledForTier(tierOrProfile) {
  return normalizeTier(tierOrProfile) !== 'low';
}

export function getWeatherParticleBudget(tierOrProfile) {
  const tier = normalizeTier(tierOrProfile);
  if (tier === 'low') return 0;
  if (tier === 'medium') return Math.round(WEATHER_BASE_PARTICLE_COUNT * 0.75);
  if (tier === 'ultra') return WEATHER_MAX_PARTICLES;
  return WEATHER_BASE_PARTICLE_COUNT;
}

export function getBiomeWeatherConfig(biomeId) {
  return getBiomeIdentity(biomeId).weather;
}

/**
 * Create the zero-allocation pooled Biome atmospheric particle system.
 * Uses one shared InstancedMesh with pre-allocated instanceColor buffer.
 * @param {THREE.Scene} scene
 * @param {{ sampleBiomeFn?: typeof sampleBiome }} [opts]
 */
export function createBiomeWeatherSystem(scene, opts = {}) {
  const sampleBiomeFn = opts.sampleBiomeFn ?? sampleBiome;

  const geometry = new THREE.OctahedronGeometry(0.14, 0);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, WEATHER_MAX_PARTICLES);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;

  // Pre-allocate instanceColor for every slot before first draw (Three.js rule).
  const initColor = new THREE.Color(0xffffff);
  const initMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < WEATHER_MAX_PARTICLES; i++) {
    mesh.setMatrixAt(i, initMatrix);
    mesh.setColorAt(i, initColor);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);

  // Fixed pre-allocated particle state slots (deterministic golden-ratio spread).
  const slots = new Array(WEATHER_MAX_PARTICLES);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < WEATHER_MAX_PARTICLES; i++) {
    const frac = (i + 0.5) / WEATHER_MAX_PARTICLES;
    const r = Math.sqrt(frac) * RING_RADIUS;
    const a = golden * i;
    slots[i] = {
      ox: Math.cos(a) * r,
      oz: Math.sin(a) * r,
      alt: ALTITUDE_MIN + ((i * 0.6180339887) % 1) * ALTITUDE_SPAN,
      phase: (i * 1.7320508) % (Math.PI * 2),
      spin: (i % 2 === 0 ? 1 : -1) * (0.7 + (i % 5) * 0.18),
      useAccent: i % 3 === 0,
    };
  }

  // Scratch objects reused every frame — zero per-frame allocations.
  const dummy = new THREE.Object3D();
  const primaryColor = new THREE.Color(0xffffff);
  const accentColor = new THREE.Color(0xffffff);

  let activeTier = 'medium';
  let activeBudget = getWeatherParticleBudget('medium');
  let activeBiome = 'suburban-outskirts';
  let clock = 0;
  let lastColorBiome = null;

  function applyBudget() {
    if (activeBudget <= 0) {
      mesh.visible = false;
      mesh.count = 0;
    } else {
      mesh.visible = true;
      mesh.count = activeBudget;
    }
  }
  applyBudget();

  function setQualityProfile(profile) {
    activeTier = normalizeTier(profile);
    activeBudget = getWeatherParticleBudget(activeTier);
    applyBudget();
  }

  function reset() {
    clock = 0;
    lastColorBiome = null;
  }

  function update(dt, focusPos, terrain, seed = 0) {
    if (activeBudget <= 0 || !focusPos) {
      mesh.visible = false;
      mesh.count = 0;
      return;
    }
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    clock += step;

    const sampled = sampleBiomeFn(seed, focusPos);
    activeBiome = sampled?.primary ?? 'suburban-outskirts';
    const cfg = getBiomeWeatherConfig(activeBiome);

    mesh.visible = true;
    mesh.count = activeBudget;
    material.opacity = cfg.opacity;

    if (lastColorBiome !== activeBiome) {
      primaryColor.setHex(cfg.colorHex);
      accentColor.setHex(cfg.accentHex);
      for (let i = 0; i < WEATHER_MAX_PARTICLES; i++) {
        mesh.setColorAt(i, slots[i].useAccent ? accentColor : primaryColor);
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      lastColorBiome = activeBiome;
    }

    const frame = localFrame(focusPos);
    const planetRadius = terrain?.radius ?? PLANET_RADIUS;
    const groundH = terrain ? sampleTerrainHeight(terrain, focusPos) : 0;
    const baseR = planetRadius + groundH;
    const scale = cfg.size / 0.14;

    for (let i = 0; i < activeBudget; i++) {
      const s = slots[i];
      // Drift horizontally and vertically within the local wrap box around focusPos.
      s.ox += cfg.driftSpeed * step;
      s.alt -= cfg.fallSpeed * step;
      if (s.ox > RING_RADIUS) s.ox -= RING_RADIUS * 2;
      else if (s.ox < -RING_RADIUS) s.ox += RING_RADIUS * 2;
      if (s.alt < ALTITUDE_MIN) s.alt += ALTITUDE_SPAN;
      else if (s.alt > ALTITUDE_MIN + ALTITUDE_SPAN) s.alt -= ALTITUDE_SPAN;

      const sway = Math.sin(clock * cfg.swayFreq + s.phase) * cfg.swayAmp;
      const lx = s.ox;
      const lz = s.oz + sway;
      const r = baseR + s.alt;

      dummy.position.set(
        frame.up.x * r + frame.right.x * lx + frame.forward.x * lz,
        frame.up.y * r + frame.right.y * lx + frame.forward.y * lz,
        frame.up.z * r + frame.right.z * lx + frame.forward.z * lz,
      );
      dummy.rotation.set(clock * s.spin + s.phase, clock * s.spin * 0.7, s.phase);
      dummy.scale.set(scale, scale * 0.72, scale * 1.25);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    mesh,
    setQualityProfile,
    update,
    reset,
    getState() {
      return {
        enabled: activeBudget > 0,
        tier: activeTier,
        activeCount: activeBudget,
        maxCount: WEATHER_MAX_PARTICLES,
        biome: activeBiome,
        drawCalls: activeBudget > 0 ? 1 : 0,
        altersCarPhysics: false,
      };
    },
  };
}
