// 5-phase atmospheric lighting cycle, Kenney Space WebP skyboxes, procedural
// spherical skyDome fallback, and lazy Medium+ PMREM IBL (ADR-0008, ticket #117).
import * as THREE from 'three';
import { resolveAssetUrl } from '../assets/assetIndex.js';
import { setSurfaceQuaternion } from './surfaceMath.js';

export const ATMOSPHERE_CYCLE_SECONDS = 660; // 11-minute continuous cycle (132 s per phase)
export const MIN_SUN_ELEVATION_Y = 13;
export const DUSK_GLOW_THRESHOLD = 0.2;

// Literal quoted asset keys scanned by scripts/standaloneAssets.mjs for Vite pruning & hashing.
export const SKYBOX_ASSET_KEYS = Object.freeze({
  day: 'skybox-space-day',
  band: 'skybox-space-band',
  nebula: 'skybox-space-nebula',
  galaxy: 'skybox-space-galaxy',
  dark: 'skybox-space-dark',
});

export const ATMOSPHERE_PHASES = Object.freeze([
  Object.freeze({
    id: 'morning',
    name: 'Sunny Morning',
    skyboxKey: 'day',
    skyboxAsset: SKYBOX_ASSET_KEYS.day,
    skyTop: 0x4ea8f5,
    skyHorizon: 0xcff0ff,
    skyBottom: 0x7fb86a,
    fogColor: 0xc8ecff,
    sunColor: 0xfff7e6,
    sunIntensity: 2.35,
    sunOffset: Object.freeze({ x: 34, y: 48, z: 28 }),
    hemiSky: 0xbfe5ff,
    hemiGround: 0x7ca262,
    hemiIntensity: 1.05,
    rimColor: 0xfff5db,
    envIntensity: 1.05,
    duskGlow: 0.0,
  }),
  Object.freeze({
    id: 'golden',
    name: 'Golden Hour',
    skyboxKey: 'band',
    skyboxAsset: SKYBOX_ASSET_KEYS.band,
    skyTop: 0x3f7ec8,
    skyHorizon: 0xffcfa0,
    skyBottom: 0x88844f,
    fogColor: 0xf6cfa8,
    sunColor: 0xffc36d,
    sunIntensity: 2.5,
    sunOffset: Object.freeze({ x: 52, y: 24, z: 18 }),
    hemiSky: 0xffdfa8,
    hemiGround: 0x6d7548,
    hemiIntensity: 0.92,
    rimColor: 0xffd280,
    envIntensity: 1.0,
    duskGlow: 0.22,
  }),
  Object.freeze({
    id: 'sunset',
    name: 'Coral Sunset',
    skyboxKey: 'nebula',
    skyboxAsset: SKYBOX_ASSET_KEYS.nebula,
    skyTop: 0x3a3b7c,
    skyHorizon: 0xff8a74,
    skyBottom: 0x5f4a54,
    fogColor: 0xee8d7d,
    sunColor: 0xff7d57,
    sunIntensity: 2.2,
    sunOffset: Object.freeze({ x: 58, y: 13, z: -12 }),
    hemiSky: 0xff9f8c,
    hemiGround: 0x4b4252,
    hemiIntensity: 0.85,
    rimColor: 0xff9e82,
    envIntensity: 0.9,
    duskGlow: 0.62,
  }),
  Object.freeze({
    id: 'dusk',
    name: 'Twilight Dusk',
    skyboxKey: 'galaxy',
    skyboxAsset: SKYBOX_ASSET_KEYS.galaxy,
    skyTop: 0x131d3d,
    skyHorizon: 0x3e3564,
    skyBottom: 0x1e2538,
    fogColor: 0x28274a,
    sunColor: 0x8bb6ff,
    sunIntensity: 1.25,
    sunOffset: Object.freeze({ x: -36, y: 34, z: -26 }),
    hemiSky: 0x526cb3,
    hemiGround: 0x232a3b,
    hemiIntensity: 0.72,
    rimColor: 0x7be8ff,
    envIntensity: 0.72,
    duskGlow: 1.0,
  }),
  Object.freeze({
    id: 'dawn',
    name: 'Dawn',
    skyboxKey: 'dark',
    skyboxAsset: SKYBOX_ASSET_KEYS.dark,
    skyTop: 0x548fd8,
    skyHorizon: 0xffc9b8,
    skyBottom: 0x6e9468,
    fogColor: 0xf4cdc1,
    sunColor: 0xffd7b0,
    sunIntensity: 2.05,
    sunOffset: Object.freeze({ x: -46, y: 22, z: 26 }),
    hemiSky: 0xffd6cc,
    hemiGround: 0x637d5a,
    hemiIntensity: 0.95,
    rimColor: 0xffe0cf,
    envIntensity: 0.96,
    duskGlow: 0.28,
  }),
]);

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpHex(hexA, hexB, t) {
  const rA = (hexA >> 16) & 0xff;
  const gA = (hexA >> 8) & 0xff;
  const bA = hexA & 0xff;
  const rB = (hexB >> 16) & 0xff;
  const gB = (hexB >> 8) & 0xff;
  const bB = hexB & 0xff;
  const r = Math.round(rA + (rB - rA) * t);
  const g = Math.round(gA + (gB - gA) * t);
  const b = Math.round(bA + (bB - bA) * t);
  return (r << 16) | (g << 8) | b;
}

/**
 * Convert raw phase duskGlow (0..1) into the emissive activation factor (0..1).
 * Zero during Sunny Morning, ramping cleanly across Coral Sunset into full 1.0 at Twilight Dusk.
 * @param {number} duskGlow
 * @param {number} [threshold]
 * @returns {number}
 */
export function computeDuskFactor(duskGlow, threshold = DUSK_GLOW_THRESHOLD) {
  const denom = Math.max(1e-4, 1 - threshold);
  return clamp01((duskGlow - threshold) / denom);
}

/**
 * Sample continuous 5-phase lighting state at `elapsedSeconds` in the cycle.
 * Pure and headless (safe in Vitest without DOM or WebGL).
 * @param {number} elapsedSeconds
 * @param {number} [cycleSeconds]
 */
export function sampleAtmosphereState(elapsedSeconds, cycleSeconds = ATMOSPHERE_CYCLE_SECONDS) {
  const period = Number.isFinite(cycleSeconds) && cycleSeconds > 0 ? cycleSeconds : ATMOSPHERE_CYCLE_SECONDS;
  const raw = Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0;
  const wrapped = ((raw % period) + period) % period;
  const count = ATMOSPHERE_PHASES.length;
  const phaseCoord = (wrapped / period) * count;
  const fromIndex = Math.floor(phaseCoord) % count;
  const toIndex = (fromIndex + 1) % count;
  const frac = phaseCoord - Math.floor(phaseCoord);

  const a = ATMOSPHERE_PHASES[fromIndex];
  const b = ATMOSPHERE_PHASES[toIndex];
  const dominantIndex = Math.round(phaseCoord) % count;
  const dominant = ATMOSPHERE_PHASES[dominantIndex];
  const nextDominant = ATMOSPHERE_PHASES[(dominantIndex + 1) % count];

  const duskGlow = lerp(a.duskGlow, b.duskGlow, frac);
  const duskFactor = computeDuskFactor(duskGlow);

  return {
    elapsedSeconds: wrapped,
    cycleSeconds: period,
    phaseCoord,
    phaseIndex: dominantIndex,
    phaseId: dominant.id,
    phaseName: dominant.name,
    fromIndex,
    toIndex,
    blend: frac,
    skyboxKey: dominant.skyboxKey,
    skyboxAsset: dominant.skyboxAsset,
    nextSkyboxAsset: nextDominant.skyboxAsset,
    skyTop: lerpHex(a.skyTop, b.skyTop, frac),
    skyHorizon: lerpHex(a.skyHorizon, b.skyHorizon, frac),
    skyBottom: lerpHex(a.skyBottom, b.skyBottom, frac),
    fogColor: lerpHex(a.fogColor, b.fogColor, frac),
    sunColor: lerpHex(a.sunColor, b.sunColor, frac),
    sunIntensity: lerp(a.sunIntensity, b.sunIntensity, frac),
    sunOffset: {
      x: lerp(a.sunOffset.x, b.sunOffset.x, frac),
      y: Math.max(MIN_SUN_ELEVATION_Y, lerp(a.sunOffset.y, b.sunOffset.y, frac)),
      z: lerp(a.sunOffset.z, b.sunOffset.z, frac),
    },
    hemiSky: lerpHex(a.hemiSky, b.hemiSky, frac),
    hemiGround: lerpHex(a.hemiGround, b.hemiGround, frac),
    hemiIntensity: lerp(a.hemiIntensity, b.hemiIntensity, frac),
    rimColor: lerpHex(a.rimColor, b.rimColor, frac),
    envIntensity: lerp(a.envIntensity, b.envIntensity, frac),
    duskGlow,
    duskFactor,
  };
}

function createProceduralSkyDome() {
  const p0 = ATMOSPHERE_PHASES[0];
  const uniforms = {
    uTop: { value: new THREE.Color(p0.skyTop) },
    uHorizon: { value: new THREE.Color(p0.skyHorizon) },
    uBottom: { value: new THREE.Color(p0.skyBottom) },
    uSunDir: { value: new THREE.Vector3(p0.sunOffset.x, p0.sunOffset.y, p0.sunOffset.z).normalize() },
    uSunColor: { value: new THREE.Color(p0.sunColor) },
    uDuskGlow: { value: p0.duskGlow },
    uTime: { value: 0 },
  };
  const geo = new THREE.SphereGeometry(680, 36, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: `varying vec3 vLocalDir;
void main() {
  vLocalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uDuskGlow;
uniform float uTime;
varying vec3 vLocalDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = p * 2.04 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vLocalDir);
  float y = dir.y;
  vec3 col = y >= 0.0
    ? mix(uHorizon, uTop, pow(clamp(y, 0.0, 1.0), 0.52))
    : mix(uHorizon, uBottom, pow(clamp(-y, 0.0, 1.0), 0.45));

  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);
  float horizonBand = exp(-abs(y) * 5.2);
  col += uSunColor * horizonBand * (0.14 + 0.34 * pow(sunDot, 2.5));

  if (y > -0.02) {
    vec2 cloudUv = dir.xz / (max(y, 0.0) + 0.32) * 1.35 + vec2(uTime * 0.015, uTime * 0.006);
    float n = fbm(cloudUv);
    float wisps = smoothstep(0.48, 0.76, n) * smoothstep(-0.01, 0.16, y) * smoothstep(0.88, 0.24, y);
    vec3 cloudTint = mix(vec3(1.0, 0.99, 0.96), uHorizon * 1.22 + uSunColor * 0.22, 0.45);
    cloudTint = mix(cloudTint, vec3(0.42, 0.48, 0.78), uDuskGlow * 0.7);
    col = mix(col, cloudTint, wisps * 0.55);
  }

  float starVis = smoothstep(0.28, 0.88, uDuskGlow) * smoothstep(0.02, 0.26, y);
  if (starVis > 0.001) {
    vec2 skyUv = dir.xz / (y + 0.38);
    float ribbon = exp(-pow((skyUv.x * 0.55 + skyUv.y * 0.85 - 0.12) * 1.4, 2.0));
    col += vec3(0.30, 0.34, 0.68) * ribbon * starVis * 0.34;
    vec2 cell = floor(skyUv * 36.0);
    vec2 local = fract(skyUv * 36.0) - 0.5;
    float rnd = hash21(cell);
    if (rnd > 0.90) {
      float d = length(local);
      float twinkle = 0.6 + 0.4 * sin(uTime * (2.4 + rnd * 5.5) + rnd * 60.0);
      float star = smoothstep(0.20, 0.02, d) * twinkle;
      vec3 starCol = mix(vec3(0.86, 0.94, 1.0), vec3(1.0, 0.92, 0.72), fract(rnd * 17.3));
      col += starCol * star * starVis * 1.75;
    }
  }

  float diskEdge = mix(0.9945, 0.9958, uDuskGlow);
  float disk = smoothstep(diskEdge - 0.0018, diskEdge, sunDot);
  float corona = pow(sunDot, mix(12.0, 22.0, uDuskGlow)) * mix(0.65, 0.52, uDuskGlow);
  vec3 bodyColor = mix(uSunColor * 1.85, vec3(0.92, 0.97, 1.2) * 1.65, uDuskGlow);
  col += uSunColor * corona + bodyColor * disk;

  gl_FragColor = vec4(col, 1.0);
}`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, uniforms };
}

function createFallbackGradientTexture(doc, state) {
  if (!doc || typeof doc.createElement !== 'function') return null;
  const c = doc.createElement('canvas');
  c.width = 16;
  c.height = 128;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  const topHex = `#${state.skyTop.toString(16).padStart(6, '0')}`;
  const horHex = `#${state.skyHorizon.toString(16).padStart(6, '0')}`;
  const botHex = `#${state.skyBottom.toString(16).padStart(6, '0')}`;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, topHex);
  grad.addColorStop(0.5, horHex);
  grad.addColorStop(1, botHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create the Three.js atmospheric controller managing the 5-phase lighting cycle,
 * spherical procedural skyDome fallback, lazy Kenney Space WebP skyboxes, and
 * lazy Medium/High/Ultra PMREM environment IBL (zero PMREM cost on Low).
 * @param {{
 *   scene: THREE.Scene,
 *   sun: THREE.DirectionalLight,
 *   hemiLight: THREE.HemisphereLight,
 *   camera: THREE.Camera,
 *   renderer?: THREE.WebGLRenderer,
 *   rimColorTarget?: THREE.Color,
 *   doc?: Document | null,
 *   cycleSeconds?: number,
 *   createPmremGenerator?: () => { fromEquirectangular: (t: any) => any, dispose: () => void },
 *   loadTexture?: (url: string, onLoad: (t: any) => void, onProgress?: any, onError?: (e: any) => void) => void,
 * }} options
 */
export function createAtmosphereController({
  scene,
  sun,
  hemiLight,
  camera,
  renderer = null,
  rimColorTarget = null,
  doc = typeof document !== 'undefined' ? document : null,
  cycleSeconds = ATMOSPHERE_CYCLE_SECONDS,
  createPmremGenerator = null,
  loadTexture = null,
}) {
  const { mesh: skyDome, uniforms: skyUniforms } = createProceduralSkyDome();
  scene.add(skyDome);
  scene.background = null;

  const textureLoader = loadTexture ? null : new THREE.TextureLoader();
  const runLoadTexture =
    loadTexture ??
    ((url, onLoad, onProgress, onError) => {
      textureLoader.load(url, onLoad, onProgress, onError);
    });

  let assetIndex = null;
  let baseUrl = '/';
  let elapsedSeconds = 0;
  let shaderTime = 0;
  let cyclePaused = false;
  let pmremEnabled = false;
  let pmremGenerator = null;
  let currentPmremTarget = null;
  let currentPmremKey = null;
  let latestState = sampleAtmosphereState(0, cycleSeconds);

  /** @type {Map<string, THREE.Texture>} */
  const loadedSkyboxes = new Map();
  /** @type {Set<string>} */
  const loadingSkyboxes = new Set();
  /** @type {Set<string>} */
  const failedSkyboxes = new Set();

  function disposePmremTarget() {
    if (currentPmremTarget) {
      currentPmremTarget.dispose();
      currentPmremTarget = null;
      currentPmremKey = null;
    }
  }

  function ensurePmremGenerator() {
    if (pmremGenerator) return pmremGenerator;
    if (createPmremGenerator) {
      pmremGenerator = createPmremGenerator();
    } else if (renderer) {
      pmremGenerator = new THREE.PMREMGenerator(renderer);
    }
    return pmremGenerator;
  }

  function syncPmremForActiveSkybox(state) {
    if (!pmremEnabled) {
      disposePmremTarget();
      scene.environment = null;
      return;
    }
    const tex = loadedSkyboxes.get(state.skyboxAsset);
    const targetKey = tex ? state.skyboxAsset : `fallback:${state.phaseId}`;
    if (currentPmremKey === targetKey && currentPmremTarget) return;

    const gen = ensurePmremGenerator();
    if (!gen) return;

    let sourceTex = tex;
    let disposeSourceAfter = false;
    if (!sourceTex) {
      sourceTex = createFallbackGradientTexture(doc, state);
      disposeSourceAfter = true;
    }
    if (!sourceTex) return;

    const nextTarget = gen.fromEquirectangular(sourceTex);
    if (disposeSourceAfter) sourceTex.dispose();
    const prevTarget = currentPmremTarget;
    currentPmremTarget = nextTarget;
    currentPmremKey = targetKey;
    scene.environment = nextTarget.texture;
    if (prevTarget) prevTarget.dispose();
  }

  function pruneUnusedSkyboxes(keepA, keepB) {
    for (const [key, tex] of loadedSkyboxes) {
      if (key !== keepA && key !== keepB) {
        tex.dispose?.();
        loadedSkyboxes.delete(key);
      }
    }
  }

  function requestSkybox(assetName) {
    if (!assetName || !assetIndex) return;
    if (loadedSkyboxes.has(assetName) || loadingSkyboxes.has(assetName) || failedSkyboxes.has(assetName)) {
      return;
    }
    if (typeof assetIndex.has === 'function' && !assetIndex.has(assetName)) return;
    let entry = null;
    try {
      entry = assetIndex.resolve(assetName);
    } catch {
      return;
    }
    const url = resolveAssetUrl(entry.path, baseUrl);
    loadingSkyboxes.add(assetName);
    runLoadTexture(
      url,
      (tex) => {
        loadingSkyboxes.delete(assetName);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        loadedSkyboxes.set(assetName, tex);
        if (latestState.skyboxAsset === assetName) {
          applySkyboxVisuals(latestState);
        }
      },
      undefined,
      () => {
        loadingSkyboxes.delete(assetName);
        failedSkyboxes.add(assetName);
        if (latestState.skyboxAsset === assetName) {
          applySkyboxVisuals(latestState);
        }
      },
    );
  }

  function applySkyboxVisuals(state) {
    const tex = loadedSkyboxes.get(state.skyboxAsset);
    if (tex) {
      scene.background = tex;
      scene.backgroundIntensity = state.skyboxKey === 'day' || state.skyboxKey === 'band' ? 1.0 : 0.92;
      skyDome.visible = false;
    } else {
      scene.background = null;
      skyDome.visible = true;
      requestSkybox(state.skyboxAsset);
    }
    // Prefetch upcoming phase skybox in background and keep resident VRAM bounded (<= 2 textures).
    requestSkybox(state.nextSkyboxAsset);
    pruneUnusedSkyboxes(state.skyboxAsset, state.nextSkyboxAsset);
    syncPmremForActiveSkybox(state);
  }

  function applyState(state, frame) {
    latestState = state;
    sun.color.setHex(state.sunColor);
    sun.intensity = state.sunIntensity;
    hemiLight.color.setHex(state.hemiSky);
    hemiLight.groundColor.setHex(state.hemiGround);
    hemiLight.intensity = state.hemiIntensity;
    if (scene.fog?.color) {
      scene.fog.color.setHex(state.fogColor);
    }
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = state.envIntensity;
    }
    if (rimColorTarget) {
      rimColorTarget.setHex(state.rimColor);
    }

    skyUniforms.uTop.value.setHex(state.skyTop);
    skyUniforms.uHorizon.value.setHex(state.skyHorizon);
    skyUniforms.uBottom.value.setHex(state.skyBottom);
    skyUniforms.uSunDir.value
      .set(state.sunOffset.x, state.sunOffset.y, state.sunOffset.z)
      .normalize();
    skyUniforms.uSunColor.value.setHex(state.sunColor);
    skyUniforms.uDuskGlow.value = state.duskGlow;
    skyUniforms.uTime.value = shaderTime;

    if (camera) {
      skyDome.position.copy(camera.position);
    }
    if (frame?.up && frame?.forward) {
      setSurfaceQuaternion(skyDome, frame.up, frame.forward);
      if (scene.backgroundRotation) {
        scene.backgroundRotation.setFromQuaternion(skyDome.quaternion);
      }
    }

    applySkyboxVisuals(state);
    return state;
  }

  function update(dt, frame) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    shaderTime += step;
    if (!cyclePaused) {
      elapsedSeconds = (elapsedSeconds + step) % cycleSeconds;
    }
    return applyState(sampleAtmosphereState(elapsedSeconds, cycleSeconds), frame);
  }

  function setAssetIndex(index, nextBaseUrl = '/') {
    assetIndex = index;
    baseUrl = nextBaseUrl ?? '/';
    failedSkyboxes.clear();
    applySkyboxVisuals(latestState);
  }

  function setPmremEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === pmremEnabled && (next || currentPmremTarget === null)) return;
    pmremEnabled = next;
    syncPmremForActiveSkybox(latestState);
  }

  function setCycleTime(seconds, { pause = false } = {}) {
    elapsedSeconds = Number.isFinite(seconds) ? seconds : 0;
    cyclePaused = Boolean(pause);
    latestState = sampleAtmosphereState(elapsedSeconds, cycleSeconds);
    applySkyboxVisuals(latestState);
    return latestState;
  }

  function setPhase(phaseIdOrIndex, { pause = false } = {}) {
    let idx = 0;
    if (typeof phaseIdOrIndex === 'number' && Number.isFinite(phaseIdOrIndex)) {
      idx = ((Math.floor(phaseIdOrIndex) % ATMOSPHERE_PHASES.length) + ATMOSPHERE_PHASES.length) % ATMOSPHERE_PHASES.length;
    } else if (typeof phaseIdOrIndex === 'string') {
      const q = phaseIdOrIndex.toLowerCase();
      const found = ATMOSPHERE_PHASES.findIndex(
        (p) => p.id === q || p.name.toLowerCase().includes(q),
      );
      if (found >= 0) idx = found;
    }
    return setCycleTime(idx * (cycleSeconds / ATMOSPHERE_PHASES.length), { pause });
  }

  function reset() {
    elapsedSeconds = 0;
    cyclePaused = false;
    latestState = sampleAtmosphereState(0, cycleSeconds);
    applySkyboxVisuals(latestState);
    return latestState;
  }

  function dispose() {
    disposePmremTarget();
    if (pmremGenerator) {
      pmremGenerator.dispose?.();
      pmremGenerator = null;
    }
    for (const tex of loadedSkyboxes.values()) tex.dispose?.();
    loadedSkyboxes.clear();
    skyDome.geometry.dispose();
    skyDome.material.dispose();
    scene.remove(skyDome);
  }

  return {
    skyDome,
    update,
    setAssetIndex,
    setPmremEnabled,
    setCycleTime,
    setPhase,
    reset,
    dispose,
    getState() {
      return latestState;
    },
    getDuskFactor() {
      return latestState.duskFactor;
    },
    getSunOffset() {
      return latestState.sunOffset;
    },
    isPmremAllocated() {
      return pmremGenerator !== null;
    },
  };
}
