// PROTOTYPE (throwaway, ticket #109) — Orbit Eats stylized toy-box look-dev sandbox.
// Validates #104 visual decisions: NeutralToneMapping, class-tuned Kenney PBR roughness,
// zero-pass Fresnel rim on InstancedMesh Zombies + Cars, 5-phase sky/PMREM + Dusk emissives,
// and Low/Medium direct forward WebGLRenderer vs High/Ultra EffectComposer + Bloom + GTAO.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const params = new URLSearchParams(window.location.search);

const TIERS = {
  low: {
    label: 'Low',
    dprCap: 1.0,
    shadows: false,
    shadowSize: 0,
    shadowBox: 42,
    composer: false,
    bloom: false,
    gtao: false,
    lambertStatic: true,
    rimAllowed: false,
    clearcoatAllowed: false,
    particlePct: 0.4,
  },
  medium: {
    label: 'Medium',
    dprCap: 1.5,
    shadows: true,
    shadowSize: 1024,
    shadowBox: 42,
    composer: false,
    bloom: false,
    gtao: false,
    lambertStatic: false,
    rimAllowed: true,
    clearcoatAllowed: false,
    particlePct: 0.75,
  },
  high: {
    label: 'High',
    dprCap: 2.0,
    shadows: true,
    shadowSize: 2048,
    shadowBox: 55,
    composer: true,
    bloom: true,
    gtao: false,
    lambertStatic: false,
    rimAllowed: true,
    clearcoatAllowed: false,
    particlePct: 1.0,
  },
  ultra: {
    label: 'Ultra',
    dprCap: 2.0,
    shadows: true,
    shadowSize: 2048,
    shadowBox: 65,
    composer: true,
    bloom: true,
    gtao: true,
    lambertStatic: false,
    rimAllowed: true,
    clearcoatAllowed: true,
    particlePct: 1.25,
  },
};

const PHASES = [
  {
    name: 'Morning',
    skyTop: new THREE.Color(0x4ea8f5),
    skyHorizon: new THREE.Color(0xcff0ff),
    skyBottom: new THREE.Color(0x7fb86a),
    fogColor: new THREE.Color(0xc8ecff),
    sunColor: new THREE.Color(0xfff7e6),
    sunIntensity: 2.35,
    sunPos: new THREE.Vector3(34, 48, 28),
    hemiSky: new THREE.Color(0xbfe5ff),
    hemiGround: new THREE.Color(0x7ca262),
    hemiIntensity: 1.05,
    rimColor: new THREE.Color(0xfff5db),
    envIntensity: 1.05,
    duskGlow: 0.0,
  },
  {
    name: 'Golden Hour',
    skyTop: new THREE.Color(0x3f7ec8),
    skyHorizon: new THREE.Color(0xffcfa0),
    skyBottom: new THREE.Color(0x88844f),
    fogColor: new THREE.Color(0xf6cfa8),
    sunColor: new THREE.Color(0xffc36d),
    sunIntensity: 2.5,
    sunPos: new THREE.Vector3(52, 24, 18),
    hemiSky: new THREE.Color(0xffdfa8),
    hemiGround: new THREE.Color(0x6d7548),
    hemiIntensity: 0.92,
    rimColor: new THREE.Color(0xffd280),
    envIntensity: 1.0,
    duskGlow: 0.22,
  },
  {
    name: 'Coral Sunset',
    skyTop: new THREE.Color(0x3a3b7c),
    skyHorizon: new THREE.Color(0xff8a74),
    skyBottom: new THREE.Color(0x5f4a54),
    fogColor: new THREE.Color(0xee8d7d),
    sunColor: new THREE.Color(0xff7d57),
    sunIntensity: 2.2,
    sunPos: new THREE.Vector3(58, 13, -12),
    hemiSky: new THREE.Color(0xff9f8c),
    hemiGround: new THREE.Color(0x4b4252),
    hemiIntensity: 0.85,
    rimColor: new THREE.Color(0xff9e82),
    envIntensity: 0.9,
    duskGlow: 0.62,
  },
  {
    name: 'Twilight Dusk',
    skyTop: new THREE.Color(0x131d3d),
    skyHorizon: new THREE.Color(0x3e3564),
    skyBottom: new THREE.Color(0x1e2538),
    fogColor: new THREE.Color(0x28274a),
    sunColor: new THREE.Color(0x8bb6ff),
    sunIntensity: 1.25,
    sunPos: new THREE.Vector3(-36, 34, -26),
    hemiSky: new THREE.Color(0x526cb3),
    hemiGround: new THREE.Color(0x232a3b),
    hemiIntensity: 0.72,
    rimColor: new THREE.Color(0x7be8ff),
    envIntensity: 0.72,
    duskGlow: 1.0,
  },
  {
    name: 'Dawn',
    skyTop: new THREE.Color(0x548fd8),
    skyHorizon: new THREE.Color(0xffc9b8),
    skyBottom: new THREE.Color(0x6e9468),
    fogColor: new THREE.Color(0xf4cdc1),
    sunColor: new THREE.Color(0xffd7b0),
    sunIntensity: 2.05,
    sunPos: new THREE.Vector3(-46, 22, 26),
    hemiSky: new THREE.Color(0xffd6cc),
    hemiGround: new THREE.Color(0x637d5a),
    hemiIntensity: 0.95,
    rimColor: new THREE.Color(0xffe0cf),
    envIntensity: 0.96,
    duskGlow: 0.28,
  },
];

const CAM_PRESETS = {
  hero: { pos: [-3.8, 3.8, 10.2], target: [1.8, 2.2, -4.5] },
  follow: { pos: [-9.2, 5.8, 13.8], target: [1.5, 2.6, -5.5] },
  vertical: { pos: [19.5, 14.5, 15.5], target: [-2.5, 5.2, -13.5] },
  swarm: { pos: [17.5, 5.4, 9.5], target: [9.5, 1.4, 0.2] },
  town: { pos: [28.0, 22.0, 28.0], target: [-2.0, 3.8, -4.5] },
};

const state = {
  tier: TIERS[params.get('tier')] ? params.get('tier') : 'high',
  skybox: params.get('sky') || 'auto',
  toneMapping: params.get('tm') || 'neutral',
  exposure: 1.1,
  tunedPbr: true,
  rimStrength: 0.45,
  clearcoat: false,
  bloomStrength: 0.36,
  bloomThreshold: 0.92,
  gtaoEnabled: false,
  autoCycle: false,
  animateScene: true,
  cycleTime: params.get('phase') === 'dusk' ? 3 : Number(params.get('phase') || 0),
};
state.clearcoat = state.tier === 'ultra';
state.gtaoEnabled = state.tier === 'ultra';

// Shared Fresnel uniforms updated live without recompiling shaders
const sharedRimUniforms = {
  uRimStrength: { value: state.rimStrength },
  uRimColor: { value: new THREE.Color(0xfff5db) },
};

function attachFresnelRim(mat) {
  if (mat.userData.hasFresnelRim) return;
  mat.userData.hasFresnelRim = true;
  mat.customProgramCacheKey = () => 'orbit-eats-fresnel-rim-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimStrength = sharedRimUniforms.uRimStrength;
    shader.uniforms.uRimColor = sharedRimUniforms.uRimColor;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform float uRimStrength;
uniform vec3 uRimColor;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `vec3 oeRimViewDir = normalize(vViewPosition);
float oeRimNdotV = max(dot(normalize(normal), oeRimViewDir), 0.0);
float oeRimFactor = smoothstep(0.50, 0.92, 1.0 - oeRimNdotV) * uRimStrength;
gl_FragColor.rgb += uRimColor * oeRimFactor;
#include <dithering_fragment>`,
    );
  };
  mat.needsUpdate = true;
}

// Renderer & Scene setup
const host = document.getElementById('canvas-host');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // r187 canonical (PCFSoftShadowMap removed in r186)
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = state.exposure;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.info.autoReset = false;
renderer.setSize(window.innerWidth, window.innerHeight);
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xc8ecff, 44, 132);

const initialCamKey = CAM_PRESETS[params.get('cam')] ? params.get('cam') : 'hero';
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.2, 320);
camera.position.set(...CAM_PRESETS[initialCamKey].pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 4;
controls.maxDistance = 58;
controls.target.set(...CAM_PRESETS[initialCamKey].target);
controls.update();

// Post-processing composer (High & Ultra only)
let composer = null;
let renderPass = null;
let gtaoPass = null;
let bloomPass = null;
let outputPass = null;

function buildComposer() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  composer = new EffectComposer(renderer, rt);
  renderPass = new RenderPass(scene, camera);
  bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), state.bloomStrength, 0.45, state.bloomThreshold);
  outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
}

function ensureGtaoPass() {
  if (gtaoPass) return gtaoPass;
  const w = window.innerWidth;
  const h = window.innerHeight;
  gtaoPass = new GTAOPass(scene, camera, w, h);
  gtaoPass.output = GTAOPass.OUTPUT.Default;
  gtaoPass.updateGtaoMaterial({
    radius: 0.5,
    distanceExponent: 1.5,
    thickness: 1.1,
    scale: 1.0,
    samples: 12,
  });
  composer.insertPass(gtaoPass, 1);
  return gtaoPass;
}
buildComposer();

// Stylized toy-box skybox: atmospheric scattering, sun/moon disk, twinkling stars, painted cloud wisps
const skyUniforms = {
  uTop: { value: PHASES[0].skyTop.clone() },
  uHorizon: { value: PHASES[0].skyHorizon.clone() },
  uBottom: { value: PHASES[0].skyBottom.clone() },
  uSunDir: { value: PHASES[0].sunPos.clone().normalize() },
  uSunColor: { value: PHASES[0].sunColor.clone() },
  uDuskGlow: { value: PHASES[0].duskGlow },
  uTime: { value: 0 },
};
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(220, 48, 32),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uDuskGlow;
uniform float uTime;
varying vec3 vWorldDir;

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
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;

  // Base multi-stop stylized gradient
  vec3 col = y >= 0.0
    ? mix(uHorizon, uTop, pow(clamp(y, 0.0, 1.0), 0.52))
    : mix(uHorizon, uBottom, pow(clamp(-y, 0.0, 1.0), 0.45));

  // Warm horizon scatter glow toward the sun/moon azimuth
  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);
  float horizonBand = exp(-abs(y) * 5.2);
  col += uSunColor * horizonBand * (0.14 + 0.34 * pow(sunDot, 2.5));

  // Stylized painted cloud wisps across mid-sky
  if (y > -0.02) {
    vec2 cloudUv = dir.xz / (max(y, 0.0) + 0.32) * 1.35 + vec2(uTime * 0.015, uTime * 0.006);
    float n = fbm(cloudUv);
    float wisps = smoothstep(0.48, 0.76, n) * smoothstep(-0.01, 0.16, y) * smoothstep(0.88, 0.24, y);
    vec3 cloudTint = mix(vec3(1.0, 0.99, 0.96), uHorizon * 1.22 + uSunColor * 0.22, 0.45);
    cloudTint = mix(cloudTint, vec3(0.42, 0.48, 0.78), uDuskGlow * 0.7);
    col = mix(col, cloudTint, wisps * 0.55);
  }

  // Twinkling stylized stars + twilight nebula ribbon in Coral/Dusk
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

  // Stylized Sun disk (day/golden/coral/dawn) or glowing Moon (dusk)
  float diskEdge = mix(0.9945, 0.9958, uDuskGlow);
  float disk = smoothstep(diskEdge - 0.0018, diskEdge, sunDot);
  float corona = pow(sunDot, mix(12.0, 22.0, uDuskGlow)) * mix(0.65, 0.52, uDuskGlow);
  vec3 bodyColor = mix(uSunColor * 1.85, vec3(0.92, 0.97, 1.2) * 1.65, uDuskGlow);
  col += uSunColor * corona + bodyColor * disk;

  gl_FragColor = vec4(col, 1.0);
}`,
  }),
);
scene.add(skyDome);

// 3D Puffy Toy-Box Cloud Clusters drifting across the visible sky band
const cloudClusters = [];
const cloudMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  emissive: new THREE.Color(0xdceeff),
  emissiveIntensity: 0.28,
  roughness: 0.88,
  metalness: 0.0,
  fog: false,
});
function buildToyClouds() {
  const puffGeo = new THREE.IcosahedronGeometry(1.0, 1);
  const count = 24;
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group();
    const puffs = 3 + (i % 3);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(puffGeo, cloudMat);
      const s = p === 0 ? 1.55 : 0.9 + ((i + p * 3) % 4) * 0.2;
      m.scale.set(s * 1.45, s * 0.74, s * 1.05);
      m.position.set((p - (puffs - 1) * 0.5) * 1.35, (p === 0 ? 0.28 : -0.06) + ((p % 2) * 0.16), ((p % 2) - 0.5) * 0.45);
      g.add(m);
    }
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.18;
    const radius = 52 + (i % 5) * 15;
    const altitude = 9.5 + (i % 4) * 3.8;
    const scale = 2.4 + (i % 4) * 0.75;
    g.scale.setScalar(scale);
    g.position.set(Math.cos(angle) * radius, altitude, Math.sin(angle) * radius);
    g.lookAt(0, altitude, 0);
    scene.add(g);
    cloudClusters.push({ group: g, angle, radius, altitude, speed: 0.014 + (i % 5) * 0.005, bobPhase: i * 1.3 });
  }
}
buildToyClouds();

// Kenney Skyboxes Space (CC0, 4096x2048 equirectangular panoramas) + PMREM IBL
const KENNEY_SKYBOX_URLS = {
  day: '/assets/skyboxes-space/skybox-space-day.png',
  band: '/assets/skyboxes-space/skybox-space-band.png',
  nebula: '/assets/skyboxes-space/skybox-space-nebula.png',
  galaxy: '/assets/skyboxes-space/skybox-space-galaxy.png',
  dark: '/assets/skyboxes-space/skybox-space-dark.png',
};
const PHASE_TO_SKYBOX = ['day', 'band', 'nebula', 'galaxy', 'dark'];
const skyTexLoader = new THREE.TextureLoader();
const kenneySkyCache = {};
const kenneyEnvCache = {};

function loadKenneySkybox(key) {
  if (kenneySkyCache[key]) return Promise.resolve(kenneySkyCache[key]);
  return new Promise((resolve, reject) => {
    skyTexLoader.load(
      KENNEY_SKYBOX_URLS[key],
      (tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        kenneySkyCache[key] = tex;
        resolve(tex);
      },
      undefined,
      reject,
    );
  });
}

function getKenneyEnvMap(key) {
  if (kenneyEnvCache[key]) return kenneyEnvCache[key];
  const tex = kenneySkyCache[key];
  if (!tex) return null;
  const rt = pmremGen.fromEquirectangular(tex);
  kenneyEnvCache[key] = rt.texture;
  return rt.texture;
}

function applySkyboxForPhase(phaseIdx) {
  const mode = state.skybox;
  if (mode === 'shader') {
    scene.background = null;
    skyDome.visible = true;
    scene.environment = getPhaseEnvMap(phaseIdx);
    return;
  }
  const key = mode === 'auto' ? PHASE_TO_SKYBOX[phaseIdx % PHASE_TO_SKYBOX.length] : mode;
  if (kenneySkyCache[key]) {
    skyDome.visible = false;
    scene.background = kenneySkyCache[key];
    scene.backgroundIntensity = key === 'day' || key === 'band' ? 1.0 : 0.92;
    scene.environment = getKenneyEnvMap(key) || getPhaseEnvMap(phaseIdx);
  } else {
    // Keep procedural dome briefly while PNG finishes loading
    loadKenneySkybox(key).then(() => {
      const curPhase = Math.round(((state.cycleTime % PHASES.length) + PHASES.length) % PHASES.length) % PHASES.length;
      applySkyboxForPhase(curPhase);
    }).catch(() => {});
  }
}

// Lazy-bake PMREM environment maps (fallback for shader skybox mode)
const pmremGen = new THREE.PMREMGenerator(renderer);
const phaseEnvMaps = new Array(PHASES.length).fill(null);
function getPhaseEnvMap(idx) {
  if (phaseEnvMaps[idx]) return phaseEnvMaps[idx];
  const p = PHASES[idx];
  const envScene = new THREE.Scene();
  const envMesh = new THREE.Mesh(
    new THREE.SphereGeometry(10, 16, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uTop: { value: p.skyTop },
        uHorizon: { value: p.skyHorizon },
        uBottom: { value: p.skyBottom },
        uSunDir: { value: p.sunPos.clone().normalize() },
        uSunColor: { value: p.sunColor },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; uniform vec3 uSunDir; uniform vec3 uSunColor; varying vec3 vDir;
void main(){ float y = vDir.y; vec3 d = normalize(vDir); vec3 c = y >= 0.0 ? mix(uHorizon, uTop, pow(y, 0.6)) : mix(uHorizon, uBottom, pow(-y, 0.5)); float s = pow(max(dot(d, normalize(uSunDir)), 0.0), 14.0); c += uSunColor * s * 1.4; gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  envScene.add(envMesh);
  const rt = pmremGen.fromScene(envScene, 0.04);
  envMesh.geometry.dispose();
  envMesh.material.dispose();
  phaseEnvMaps[idx] = rt.texture;
  return rt.texture;
}
scene.environment = getPhaseEnvMap(0);

// Lights
const hemiLight = new THREE.HemisphereLight(0xbfe5ff, 0x7ca262, 1.05);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff7e6, 2.35);
sunLight.position.copy(PHASES[0].sunPos);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 140;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.04;
scene.add(sunLight);

// Procedural textures for ground & road
function makeGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6dbd58';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const shade = (Math.random() - 0.5) * 28;
    ctx.fillStyle = `rgba(${102 + shade}, ${186 + shade}, ${82 + shade}, 0.28)`;
    ctx.beginPath();
    ctx.arc(Math.random() * 256, Math.random() * 256, 1.5 + Math.random() * 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(26, 26);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3b4254';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2000; i++) {
    const v = 52 + Math.floor(Math.random() * 20);
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 12},0.3)`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // Sidewalk curbs & dashed yellow center stripe
  ctx.fillStyle = '#c8cedc';
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);
  ctx.fillStyle = '#ffcf48';
  ctx.fillRect(122, 18, 12, 92);
  ctx.fillRect(122, 146, 12, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBlobShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, 'rgba(10, 16, 28, 0.56)');
  g.addColorStop(0.55, 'rgba(10, 16, 28, 0.28)');
  g.addColorStop(1, 'rgba(10, 16, 28, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Curved planet cap (R = 260m) so the horizon visibly curves like Orbit Eats' spherical Planet
const PLANET_R = 260;
function planetY(x, z) {
  const r2 = x * x + z * z;
  return Math.sqrt(Math.max(1, PLANET_R * PLANET_R - r2)) - PLANET_R;
}

const groundGeo = new THREE.PlaneGeometry(180, 180, 54, 54);
groundGeo.rotateX(-Math.PI / 2);
{
  const pos = groundGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, planetY(x, z));
  }
  groundGeo.computeVertexNormals();
}

const grassTex = makeGrassTexture();
const roadTex = makeRoadTexture();

const groundMatPbr = new THREE.MeshStandardMaterial({
  map: grassTex,
  roughness: 0.94,
  metalness: 0.0,
});
const groundMatLambert = new THREE.MeshLambertMaterial({ map: grassTex });
const groundMesh = new THREE.Mesh(groundGeo, groundMatPbr);
groundMesh.receiveShadow = true;
scene.add(groundMesh);

// Curved Main Avenue (North-South) + Cross Street (East-West) + Paved District Pads
const roadGeo = new THREE.PlaneGeometry(9.0, 110, 6, 44);
roadGeo.rotateX(-Math.PI / 2);
{
  const pos = roadGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, planetY(x, z) + 0.04);
  }
  roadGeo.computeVertexNormals();
}
const roadMatPbr = new THREE.MeshStandardMaterial({
  map: roadTex,
  roughness: 0.9,
  metalness: 0.0,
});
const roadMatLambert = new THREE.MeshLambertMaterial({ map: roadTex });
const roadMesh = new THREE.Mesh(roadGeo, roadMatPbr);
roadMesh.receiveShadow = true;
scene.add(roadMesh);

// East-West Cross Street intersecting cleanly at (0, 0)
const crossRoadGeo = new THREE.PlaneGeometry(9.0, 110, 6, 44);
crossRoadGeo.rotateX(-Math.PI / 2);
crossRoadGeo.rotateY(Math.PI / 2);
{
  const pos = crossRoadGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, planetY(x, z) + 0.035);
  }
  crossRoadGeo.computeVertexNormals();
}
const crossRoadMesh = new THREE.Mesh(crossRoadGeo, roadMatPbr);
crossRoadMesh.receiveShadow = true;
scene.add(crossRoadMesh);

// Clean intersection asphalt apron (hides overlapping center dashes)
const interMat = new THREE.MeshStandardMaterial({ color: 0x3b4254, roughness: 0.9, metalness: 0.0 });
const interMesh = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 9.2), interMat);
interMesh.rotation.x = -Math.PI / 2;
interMesh.position.set(0, planetY(0, 0) + 0.052, 0);
interMesh.receiveShadow = true;
scene.add(interMesh);

// Concrete district pads (NW Industrial Yard, NE Motorsport Paddock, SW Restaurant Plaza)
const padMat = new THREE.MeshStandardMaterial({ color: 0x7c8494, roughness: 0.92, metalness: 0.0 });
function addDistrictPad(cx, cz, w, d) {
  const geo = new THREE.PlaneGeometry(w, d, 8, 8);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wz = cz + pos.getZ(i);
    pos.setY(i, planetY(wx, wz) + 0.025);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, padMat);
  m.position.set(cx, 0, cz);
  m.receiveShadow = true;
  scene.add(m);
}
addDistrictPad(-17.5, -16.5, 24, 22); // NW Industrial Yard
addDistrictPad(16.5, -15.5, 22, 20);  // NE Motorsport Paddock
addDistrictPad(-11.5, 14.5, 13, 18);  // SW Restaurant & Plaza sidewalk

// Tracked material registries for live tier & A/B toggling
const satinMaterials = [];
const matteMaterials = [];
const staticSwapMeshes = []; // { mesh, pbrMat, lambertMat }
const heroCarBodyMeshes = []; // { mesh, stdMat, physMat }
const duskEmissives = []; // { mat, maxIntensity, baseHex }
const duskLights = []; // { light, maxIntensity }
const contactBlobs = [];

const blobTex = makeBlobShadowTexture();
function addContactBlob(x, z, sx, sz) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(sx, sz),
    new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, planetY(x, z) + 0.06, z);
  scene.add(m);
  contactBlobs.push(m);
  return m;
}

// Emissive Dusk props: streetlights, Restaurant/Shop awnings, Drop-off zone, Beacon
function addStreetlight(x, z) {
  const y = planetY(x, z);
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4458, roughness: 0.5, metalness: 0.2 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 5.2, 8), poleMat);
  pole.position.y = 2.6;
  pole.castShadow = true;
  g.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, 0.1), poleMat);
  arm.position.set(x < 0 ? 0.5 : -0.5, 5.1, 0);
  g.add(arm);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c2,
    emissive: new THREE.Color(0xffc864),
    emissiveIntensity: 0.0,
    roughness: 0.3,
    toneMapped: false,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), bulbMat);
  bulb.position.set(x < 0 ? 0.95 : -0.95, 4.95, 0);
  g.add(bulb);
  duskEmissives.push({ mat: bulbMat, maxIntensity: 3.4 });

  // Warm light pool decal on road
  const poolMat = new THREE.MeshBasicMaterial({
    color: 0xffd17a,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pool = new THREE.Mesh(new THREE.CircleGeometry(3.8, 24), poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(x < 0 ? 1.2 : -1.2, 0.07, 0);
  g.add(pool);
  duskLights.push({ poolMat, maxOpacity: 0.24 });

  scene.add(g);
}
addStreetlight(-5.1, -6.2);
addStreetlight(5.1, -6.2);
addStreetlight(-5.1, 6.2);
addStreetlight(5.1, 6.2);
addStreetlight(-5.1, 18.0);
addStreetlight(5.1, 18.0);

// Glowing Restaurant Awning & Drop-off Zone & Tall Delivery Beacon
const awningMat = new THREE.MeshStandardMaterial({
  color: 0xff6b4a,
  emissive: new THREE.Color(0xff7d3b),
  emissiveIntensity: 0.2,
  roughness: 0.45,
  toneMapped: false,
});
const awning = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.32, 1.8), awningMat);
awning.position.set(-7.2, planetY(-7.2, -5.0) + 2.75, -5.0);
awning.rotation.y = Math.PI / 2;
scene.add(awning);
duskEmissives.push({ mat: awningMat, maxIntensity: 2.2, minIntensity: 0.25 });

// Drop-off Zone glowing mint ring + expanding pulse ripple in Customer Yard
const dropRingMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color(0x38ff9c).multiplyScalar(1.6),
  transparent: true,
  opacity: 0.85,
  side: THREE.DoubleSide,
  toneMapped: false,
});
const dropRing = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.95, 32), dropRingMat);
dropRing.rotation.x = -Math.PI / 2;
dropRing.position.set(10.5, planetY(10.5, 12.5) + 0.09, 12.5);
scene.add(dropRing);

const dropPulseMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color(0x5bffb4).multiplyScalar(1.4),
  transparent: true,
  opacity: 0.6,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  toneMapped: false,
});
const dropPulseRing = new THREE.Mesh(new THREE.RingGeometry(1.65, 1.9, 32), dropPulseMat);
dropPulseRing.rotation.x = -Math.PI / 2;
dropPulseRing.position.set(10.5, planetY(10.5, 12.5) + 0.11, 12.5);
scene.add(dropPulseRing);

// Tall translucent amber Delivery Beacon + rising pulse rings over Restaurant
const beaconMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color(0xffbf36).multiplyScalar(1.8),
  transparent: true,
  opacity: 0.42,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  toneMapped: false,
});
const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 32, 16, 1, true), beaconMat);
beacon.position.set(-11.5, planetY(-11.5, 11.5) + 16, 11.5);
scene.add(beacon);

const beaconRings = [];
for (let i = 0; i < 3; i++) {
  const rMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffcf52).multiplyScalar(1.9),
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const rMesh = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.09, 8, 24), rMat);
  rMesh.rotation.x = Math.PI / 2;
  rMesh.position.set(-11.5, planetY(-11.5, 11.5) + 7.5 + i * 7.0, 11.5);
  scene.add(rMesh);
  beaconRings.push({ mesh: rMesh, mat: rMat, phase: i / 3 });
}

// Hero Car Dusk Headlight Beams (attached to hero car group once loaded)
const headlightMats = [];
const headlightCones = [];

// Load real Kenney GLB assets
const loader = new GLTFLoader();
function loadGLB(path) {
  return new Promise((resolve, reject) => {
    loader.load(path, resolve, undefined, reject);
  });
}

function normalizeToHeight(root, targetHeight) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const h = size.y > 1e-4 ? size.y : 1;
  const s = targetHeight / h;
  root.scale.multiplyScalar(s);
  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  root.position.y -= scaledBox.min.y;
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

function normalizeToMaxDim(root, targetDim) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const m = Math.max(size.x, size.y, size.z, 1e-4);
  root.scale.multiplyScalar(targetDim / m);
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

function styleModel(root, { assetClass, rim = false, isHeroCar = false, castShadow = true }) {
  const targetRoughness = assetClass === 'satin' ? 0.40 : 0.90;
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = castShadow;
    o.receiveShadow = true;
    const src = o.material;
    const stdMat = new THREE.MeshStandardMaterial({
      name: src.name,
      map: src.map || null,
      color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
      roughness: targetRoughness,
      metalness: assetClass === 'satin' ? 0.08 : 0.0,
      side: src.side,
    });
    if (rim) attachFresnelRim(stdMat);
    if (assetClass === 'satin') satinMaterials.push(stdMat);
    else matteMaterials.push(stdMat);

    o.material = stdMat;

    if (assetClass === 'matte') {
      const lambertMat = new THREE.MeshLambertMaterial({
        map: stdMat.map,
        color: stdMat.color.clone(),
        side: stdMat.side,
      });
      staticSwapMeshes.push({ mesh: o, pbrMat: stdMat, lambertMat });
    }

    if (isHeroCar) {
      const physMat = new THREE.MeshPhysicalMaterial({
        name: `${src.name}_clearcoat`,
        map: stdMat.map,
        color: stdMat.color.clone(),
        roughness: 0.36,
        metalness: 0.08,
        clearcoat: 0.58,
        clearcoatRoughness: 0.16,
        side: stdMat.side,
      });
      if (rim) attachFresnelRim(physMat);
      satinMaterials.push(physMat);
      heroCarBodyMeshes.push({ mesh: o, stdMat, physMat });
    }
  });
}

function extractMergedTemplate(root) {
  root.updateMatrixWorld(true);
  const geos = [];
  let firstMat = null;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    // Normalize attributes so mergeGeometries succeeds
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    geos.push(g);
    if (!firstMat) firstMat = o.material;
  });
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return { geometry: merged, material: firstMat };
}

let heroCarGroup = null;
let heroCarBody = null;
let heroWheels = [];
let heroFrontWheels = [];
let heroBlaster = null;
let heroBlasterRestZ = 0;
let muzzleFlash = null;
let impactFlash = null;
let rooftopPizza = null;
let customerMixer = null;
let extraMixers = [];
let windmillSpinners = [];
let floatingFood = [];
let overpassCars = [];
let rooftopRingMesh = null;
let treeEntries = [];
let zombieInstanced = null;
let zombieData = [];
let coinGroup = [];
let boltMeshes = [];
let sparkParticles = null;
let sparkData = [];
let smokeParticles = null;
let smokeData = [];
let cubeParticles = null;
let cubeData = [];
let moteParticles = null;
let moteData = [];
let moteMat = null;

async function buildSceneContent() {
  const [
    suvGltf,
    speedsterGltf,
    truckGltf,
    vintageGltf,
    dragRacerGltf,
    racerGltf,
    racerLowGltf,
    deliveryTruckGltf,
    supportsWideGltf,
    supportsDiagGltf,
    blasterGltf,
    blasterAGltf,
    bldgAGltf,
    bldgBGltf,
    bldgFGltf,
    fenceGltf,
    treeLGltf,
    treeSGltf,
    rockGltf,
    cactusGltf,
    campfireGltf,
    fallTreeGltf,
    zombieGltf,
    charGltf,
    charBGltf,
    pizzaGltf,
    burgerGltf,
    cakeGltf,
    coinGltf,
    coneGltf,
    // city-kit-industrial (full district skyline + props)
    indBldgAGltf,
    indBldgDGltf,
    indBldgGGltf,
    indBldgMGltf,
    indBldgPGltf,
    indBldgSGltf,
    indBldgTGltf,
    chimneyLargeGltf,
    chimneyMedGltf,
    tankLargeGltf,
    waterTowerGltf,
    containerAGltf,
    containerBGltf,
    containerCGltf,
    solarGroupGltf,
    windmillGltf,
    // racing-kit (overpass gantry, multi-story pits, ramps, all 4 race cars)
    grandstandGltf,
    overheadGltf,
    pitsGarageGltf,
    pitsOfficeGltf,
    pitsRoofGltf,
    rampGltf,
    barrierRedGltf,
    barrierWhiteGltf,
    flagCheckGltf,
    raceCarRedGltf,
    raceCarGreenGltf,
    raceCarOrangeGltf,
    raceCarWhiteGltf,
    // holiday-kit
    holTreeGltf,
    lanternGltf,
    presentGltf,
    candyCaneGltf,
    benchGltf,
    // 3d-road-tiles
    roadTileGltf,
  ] = await Promise.all([
    loadGLB('/assets/toy-car-kit/vehicle-suv.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-speedster.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-monster-truck.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-vintage-racer.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-drag-racer.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-racer.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-racer-low.glb'),
    loadGLB('/assets/toy-car-kit/vehicle-truck.glb'),
    loadGLB('/assets/toy-car-kit/supports-wide.glb'),
    loadGLB('/assets/toy-car-kit/supports-wide-diagonal.glb'),
    loadGLB('/assets/blaster-kit/blaster-l.glb'),
    loadGLB('/assets/blaster-kit/blaster-a.glb'),
    loadGLB('/assets/city-kit-suburban/building-type-a.glb'),
    loadGLB('/assets/city-kit-suburban/building-type-b.glb'),
    loadGLB('/assets/city-kit-suburban/building-type-f.glb'),
    loadGLB('/assets/city-kit-suburban/fence.glb'),
    loadGLB('/assets/city-kit-suburban/tree-large.glb'),
    loadGLB('/assets/city-kit-suburban/tree-small.glb'),
    loadGLB('/assets/nature-kit/rock_largeA.glb'),
    loadGLB('/assets/nature-kit/cactus_tall.glb'),
    loadGLB('/assets/nature-kit/campfire_logs.glb'),
    loadGLB('/assets/nature-kit/tree_tall_fall.glb'),
    loadGLB('/assets/animated-characters-survivors/zombie-a.glb'),
    loadGLB('/assets/blocky-characters/character-a.glb'),
    loadGLB('/assets/blocky-characters/character-b.glb'),
    loadGLB('/assets/food-kit/pizza.glb'),
    loadGLB('/assets/food-kit/burger-cheese-double.glb'),
    loadGLB('/assets/food-kit/cake-birthday.glb'),
    loadGLB('/assets/toy-car-kit/item-coin-gold.glb'),
    loadGLB('/assets/toy-car-kit/item-cone.glb'),
    loadGLB('/assets/city-kit-industrial/building-a.glb'),
    loadGLB('/assets/city-kit-industrial/building-d.glb'),
    loadGLB('/assets/city-kit-industrial/building-g.glb'),
    loadGLB('/assets/city-kit-industrial/building-m.glb'),
    loadGLB('/assets/city-kit-industrial/building-p.glb'),
    loadGLB('/assets/city-kit-industrial/building-s.glb'),
    loadGLB('/assets/city-kit-industrial/building-t.glb'),
    loadGLB('/assets/city-kit-industrial/chimney-large.glb'),
    loadGLB('/assets/city-kit-industrial/chimney-medium.glb'),
    loadGLB('/assets/city-kit-industrial/detail-tank-large.glb'),
    loadGLB('/assets/city-kit-industrial/water-tower.glb'),
    loadGLB('/assets/city-kit-industrial/shipping-container-a.glb'),
    loadGLB('/assets/city-kit-industrial/shipping-container-b.glb'),
    loadGLB('/assets/city-kit-industrial/shipping-container-c.glb'),
    loadGLB('/assets/city-kit-industrial/solar-panel-landscape-group.glb'),
    loadGLB('/assets/city-kit-industrial/windmill.glb'),
    loadGLB('/assets/racing-kit/grandStandCovered.glb'),
    loadGLB('/assets/racing-kit/overheadLights.glb'),
    loadGLB('/assets/racing-kit/pitsGarage.glb'),
    loadGLB('/assets/racing-kit/pitsOffice.glb'),
    loadGLB('/assets/racing-kit/pitsOfficeRoof.glb'),
    loadGLB('/assets/racing-kit/ramp.glb'),
    loadGLB('/assets/racing-kit/barrierRed.glb'),
    loadGLB('/assets/racing-kit/barrierWhite.glb'),
    loadGLB('/assets/racing-kit/flagCheckers.glb'),
    loadGLB('/assets/racing-kit/raceCarRed.glb'),
    loadGLB('/assets/racing-kit/raceCarGreen.glb'),
    loadGLB('/assets/racing-kit/raceCarOrange.glb'),
    loadGLB('/assets/racing-kit/raceCarWhite.glb'),
    loadGLB('/assets/holiday-kit/tree-decorated.glb'),
    loadGLB('/assets/holiday-kit/lantern.glb'),
    loadGLB('/assets/holiday-kit/present-a-cube.glb'),
    loadGLB('/assets/holiday-kit/candy-cane-red.glb'),
    loadGLB('/assets/holiday-kit/bench.glb'),
    loadGLB('/assets/3d-road-tiles/roadTile_001.gltf'),
    // Preload initial Kenney Space skybox so first frame has it ready
    loadKenneySkybox(state.skybox === 'auto' ? PHASE_TO_SKYBOX[Math.round(state.cycleTime) % PHASES.length] : (KENNEY_SKYBOX_URLS[state.skybox] ? state.skybox : 'day')).catch(() => null),
  ]);

  // 1. Hero Starter Car (SUV) mid-drift with nose Blaster + Dusk headlights + wheel/suspension rig
  heroCarGroup = new THREE.Group();
  heroCarBody = new THREE.Group();
  const suv = suvGltf.scene;
  const suvBox = normalizeToHeight(suv, 1.85);
  styleModel(suv, { assetClass: 'satin', rim: true, isHeroCar: true, castShadow: true });
  suv.traverse((o) => {
    if (/^wheel-/.test(o.name)) {
      heroWheels.push(o);
      if (/^wheel-f/.test(o.name)) heroFrontWheels.push(o);
    }
  });
  heroCarBody.add(suv);

  const blaster = blasterGltf.scene;
  normalizeToHeight(blaster, 0.55);
  heroBlasterRestZ = suvBox.max.z * 0.78;
  blaster.position.set(0, suvBox.max.y * 0.62, heroBlasterRestZ);
  styleModel(blaster, { assetClass: 'satin', rim: true, castShadow: true });
  heroBlaster = blaster;
  heroCarBody.add(blaster);

  // HDR muzzle flash at nose blaster tip
  muzzleFlash = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32, 0),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffe066).multiplyScalar(3.2),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  muzzleFlash.position.set(0, suvBox.max.y * 0.68, heroBlasterRestZ + 0.78);
  heroCarBody.add(muzzleFlash);

  heroCarGroup.add(heroCarBody);

  // Glowing Dusk headlights on Hero Car
  const hlX = Math.max(0.45, suvBox.max.x * 0.62);
  const hlY = suvBox.max.y * 0.34;
  const hlZ = suvBox.max.z * 0.98;
  for (const side of [-hlX, hlX]) {
    const hlMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff1c4),
      emissiveIntensity: 0.0,
      toneMapped: false,
    });
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.12), hlMat);
    hl.position.set(side, hlY, hlZ);
    heroCarBody.add(hl);
    headlightMats.push(hlMat);
    duskEmissives.push({ mat: hlMat, maxIntensity: 3.6 });

    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffe8a3,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.55, 7.2, 16, 1, true), coneMat);
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(side * 1.05, hlY - 0.05, hlZ + 3.6);
    heroCarBody.add(cone);
    headlightCones.push(coneMat);
    duskLights.push({ poolMat: coneMat, maxOpacity: 0.16 });
  }

  heroCarGroup.position.set(0.0, planetY(0.0, 0.5) + 0.04, 0.5);
  heroCarGroup.rotation.y = 0.36;
  scene.add(heroCarGroup);
  addContactBlob(0.0, 0.5, 2.8, 4.2);

  // 2. Ground-level sibling Cars (parked cleanly in logical bays & lots — zero street clutter)
  // Delivery truck backed into NW Industrial warehouse loading dock
  const deliveryTruck = deliveryTruckGltf.scene;
  normalizeToHeight(deliveryTruck, 2.25);
  styleModel(deliveryTruck, { assetClass: 'satin', rim: true, castShadow: true });
  deliveryTruck.position.set(-14.0, planetY(-14.0, -6.2) + 0.04, -6.2);
  deliveryTruck.rotation.y = 0.0;
  scene.add(deliveryTruck);
  addContactBlob(-14.0, -6.2, 2.6, 4.6);

  // Vintage racer parked neatly at Orbit Eats drive-thru apron (SW)
  const vintage = vintageGltf.scene;
  normalizeToHeight(vintage, 1.45);
  styleModel(vintage, { assetClass: 'satin', rim: true, castShadow: true });
  vintage.position.set(-6.8, planetY(-6.8, 13.8) + 0.04, 13.8);
  vintage.rotation.y = 0.0;
  scene.add(vintage);
  addContactBlob(-6.8, 13.8, 2.2, 3.6);

  // Motorsport paddock fleet neatly parked in front of the NE Pit Garages
  const truck = truckGltf.scene;
  normalizeToHeight(truck, 2.35);
  styleModel(truck, { assetClass: 'satin', rim: true, castShadow: true });
  truck.position.set(8.6, planetY(8.6, -7.4) + 0.04, -7.4);
  truck.rotation.y = -Math.PI * 0.44;
  scene.add(truck);
  addContactBlob(8.6, -7.4, 3.2, 4.4);

  const dragRacer = dragRacerGltf.scene;
  normalizeToHeight(dragRacer, 1.35);
  styleModel(dragRacer, { assetClass: 'satin', rim: true, castShadow: true });
  dragRacer.position.set(10.8, planetY(10.8, -10.4) + 0.04, -10.4);
  dragRacer.rotation.y = -Math.PI / 2;
  scene.add(dragRacer);
  addContactBlob(10.8, -10.4, 2.2, 4.0);

  const raceCarGreen = raceCarGreenGltf.scene;
  normalizeToHeight(raceCarGreen, 1.35);
  styleModel(raceCarGreen, { assetClass: 'satin', rim: true, castShadow: true });
  raceCarGreen.position.set(10.8, planetY(10.8, -7.8) + 0.04, -7.8);
  raceCarGreen.rotation.y = -Math.PI / 2;
  scene.add(raceCarGreen);
  addContactBlob(10.8, -7.8, 2.2, 3.8);

  // 3. SW Orbit Eats Restaurant & SE Suburban Customer Yard (matte PBR 0.90)
  const bldgConfigs = [
    { gltf: bldgAGltf, x: -11.5, z: 11.5, ry: Math.PI / 2, h: 6.2, isRestaurant: true },
    { gltf: bldgBGltf, x: -11.5, z: 22.0, ry: Math.PI / 2, h: 5.8 },
    { gltf: bldgFGltf, x: 16.5, z: 12.5, ry: -Math.PI / 2, h: 5.6 },
  ];
  let restBox = null;
  for (const cfg of bldgConfigs) {
    const m = cfg.gltf.scene;
    normalizeToHeight(m, cfg.h);
    m.position.set(cfg.x, planetY(cfg.x, cfg.z), cfg.z);
    m.rotation.y = cfg.ry;
    styleModel(m, { assetClass: 'matte', rim: false, castShadow: true });
    scene.add(m);
    if (cfg.isRestaurant) {
      m.updateMatrixWorld(true);
      restBox = new THREE.Box3().setFromObject(m);
    }
  }

  // Hug Restaurant facade with glowing awning and mount spinning Pizza on roof
  if (restBox) {
    awning.position.set(restBox.max.x + 0.55, restBox.min.y + 2.45, 11.5);
  }

  rooftopPizza = pizzaGltf.scene;
  normalizeToMaxDim(rooftopPizza, 3.4);
  rooftopPizza.position.set(
    -11.5,
    (restBox ? restBox.max.y : planetY(-11.5, 11.5) + 6.2) + 0.55,
    11.5,
  );
  rooftopPizza.rotation.x = 0.32;
  styleModel(rooftopPizza, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(rooftopPizza);

  // Outdoor cafe table under the Restaurant awning with realistic-scale food (no giant floating food)
  const tableX = -7.6;
  const tableZ = 10.2;
  const tableY = planetY(tableX, tableZ);
  const tableMat = new THREE.MeshStandardMaterial({ color: 0xede6dc, roughness: 0.75, metalness: 0.05 });
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.1, 16), tableMat);
  tableTop.position.set(tableX, tableY + 0.88, tableZ);
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  scene.add(tableTop);
  const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.88, 10), tableMat);
  tableLeg.position.set(tableX, tableY + 0.44, tableZ);
  scene.add(tableLeg);

  const burger = burgerGltf.scene;
  normalizeToMaxDim(burger, 0.42);
  burger.position.set(tableX - 0.28, tableY + 0.93, tableZ - 0.14);
  styleModel(burger, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(burger);

  const cake = cakeGltf.scene;
  normalizeToMaxDim(cake, 0.38);
  cake.position.set(tableX + 0.28, tableY + 0.93, tableZ + 0.16);
  styleModel(cake, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(cake);

  // Customer Yard Fences & Customer character (SE quadrant)
  for (let i = 0; i < 5; i++) {
    if (i === 2) continue; // Wide driveway gate opening at z=12.5
    const f = fenceGltf.scene.clone();
    normalizeToHeight(f, 1.35);
    const fx = 7.8;
    const fz = 7.5 + i * 2.5;
    f.position.set(fx, planetY(fx, fz), fz);
    f.rotation.y = Math.PI / 2;
    styleModel(f, { assetClass: 'matte', rim: false, castShadow: true });
    scene.add(f);
  }

  const customer = charGltf.scene;
  normalizeToHeight(customer, 1.55);
  customer.position.set(10.5, planetY(10.5, 12.5), 12.5);
  customer.rotation.y = -Math.PI / 2;
  styleModel(customer, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(customer);
  addContactBlob(10.5, 12.5, 1.4, 1.4);
  if (charGltf.animations && charGltf.animations.length > 0) {
    customerMixer = new THREE.AnimationMixer(customer);
    const clip =
      charGltf.animations.find((a) => a.name === 'emote-yes') ||
      charGltf.animations.find((a) => a.name === 'idle') ||
      charGltf.animations[0];
    const action = customerMixer.clipAction(clip);
    action.setEffectiveTimeScale(0.92);
    action.play();
  }

  // Trees & Park clearing around the outer green belt (zero overlap with roads or buildings)
  const treeSpots = [
    [-21, 22, 1], [-18, 26, 0], [22, 8, 1], [24, 15, 0], [20, 21, 1], [12, 22, 0], [-28, -4, 1], [28, -4, 1],
  ];
  for (const [tx, tz, big] of treeSpots) {
    const t = (big ? treeLGltf : treeSGltf).scene.clone();
    normalizeToHeight(t, big ? 5.8 : 4.0);
    t.position.set(tx, planetY(tx, tz), tz);
    const baseRotY = (tx * 1.7 + tz) % 6.28;
    t.rotation.y = baseRotY;
    styleModel(t, { assetClass: 'matte', rim: false, castShadow: true });
    scene.add(t);
    treeEntries.push({ mesh: t, baseRotY, phase: tx * 0.4 + tz * 0.3, amp: big ? 0.032 : 0.045 });
  }
  for (const [rx, rz] of [[21, 18], [24, 19], [-20, 25]]) {
    const r = rockGltf.scene.clone();
    normalizeToHeight(r, 1.55);
    r.position.set(rx, planetY(rx, rz), rz);
    styleModel(r, { assetClass: 'matte', rim: false, castShadow: false });
    scene.add(r);
  }
  const campfire = campfireGltf.scene;
  normalizeToHeight(campfire, 0.72);
  campfire.position.set(22.5, planetY(22.5, 18.5), 18.5);
  styleModel(campfire, { assetClass: 'matte', rim: false, castShadow: false });
  scene.add(campfire);
  const fallTree = fallTreeGltf.scene;
  normalizeToHeight(fallTree, 5.4);
  fallTree.position.set(17.5, planetY(17.5, 22.0), 22.0);
  styleModel(fallTree, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(fallTree);
  treeEntries.push({ mesh: fallTree, baseRotY: 0.4, phase: 2.1, amp: 0.036 });

  // Grounded Weapon Pickup Pad on SE corner sidewalk (replaces random floating gun)
  const padX = 6.2;
  const padZ = 6.2;
  const padY = planetY(padX, padZ);
  const wpPadMat = new THREE.MeshStandardMaterial({
    color: 0x38d9ff,
    emissive: new THREE.Color(0x20b8ff),
    emissiveIntensity: 0.8,
    toneMapped: false,
  });
  const wpPad = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.75, 0.12, 16), wpPadMat);
  wpPad.position.set(padX, padY + 0.06, padZ);
  scene.add(wpPad);
  duskEmissives.push({ mat: wpPadMat, minIntensity: 0.6, maxIntensity: 2.4 });
  const pickupBlaster = blasterAGltf.scene;
  normalizeToHeight(pickupBlaster, 0.62);
  styleModel(pickupBlaster, { assetClass: 'satin', rim: true, castShadow: true });
  pickupBlaster.position.set(padX, padY + 0.75, padZ);
  scene.add(pickupBlaster);
  floatingFood.push({ mesh: pickupBlaster, baseY: pickupBlaster.position.y, phase: 0.5 });

  // Traffic cones neatly marking the intersection work edge
  for (const [coneX, coneZ] of [[5.2, -4.8], [6.6, -4.8], [-5.2, 5.2]]) {
    const cn = coneGltf.scene.clone();
    normalizeToHeight(cn, 0.62);
    cn.position.set(coneX, planetY(coneX, coneZ), coneZ);
    styleModel(cn, { assetClass: 'satin', rim: true, castShadow: false });
    scene.add(cn);
  }

  // 3b. City-Kit-Industrial Multi-Story District (cleanly zoned outside the Expressway corridor)
  const indSkyline = [
    // NW Warehouse (Story 3 Flat-Roof Delivery Pad, south of expressway)
    { gltf: indBldgDGltf, x: -14.0, z: -10.5, ry: 0, h: 8.6, rooftopPad: true },
    { gltf: indBldgGGltf, x: -23.5, z: -10.5, ry: Math.PI / 2, h: 8.2 },
    // North Industrial Skyline Row (north of expressway z=-26.5, facing south)
    { gltf: indBldgMGltf, x: -18.0, z: -26.5, ry: 0, h: 12.2 },
    { gltf: indBldgAGltf, x: -8.5, z: -26.5, ry: 0, h: 9.0 },
    { gltf: indBldgPGltf, x: 9.5, z: -26.5, ry: 0, h: 10.0 },
    { gltf: indBldgSGltf, x: 20.5, z: -26.5, ry: 0, h: 11.2 },
    // West side commercial/industrial neighbor
    { gltf: indBldgTGltf, x: -22.5, z: 12.0, ry: Math.PI / 2, h: 7.8 },
  ];
  let rooftopPadBox = null;
  for (const cfg of indSkyline) {
    const m = cfg.gltf.scene;
    normalizeToHeight(m, cfg.h);
    m.position.set(cfg.x, planetY(cfg.x, cfg.z), cfg.z);
    m.rotation.y = cfg.ry;
    styleModel(m, { assetClass: 'matte', rim: false, castShadow: true });
    scene.add(m);
    if (cfg.rooftopPad) {
      m.updateMatrixWorld(true);
      rooftopPadBox = new THREE.Box3().setFromObject(m);
    }
  }

  // Industrial smokestacks, storage tank, water tower & windmill (clean utility placements)
  const chimL = chimneyLargeGltf.scene;
  normalizeToHeight(chimL, 14.5);
  chimL.position.set(-23.5, planetY(-23.5, -27.5), -27.5);
  styleModel(chimL, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(chimL);

  const chimM = chimneyMedGltf.scene;
  normalizeToHeight(chimM, 12.0);
  chimM.position.set(25.5, planetY(25.5, -27.5), -27.5);
  styleModel(chimM, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(chimM);

  const tankL = tankLargeGltf.scene;
  normalizeToHeight(tankL, 5.2);
  tankL.position.set(-23.5, planetY(-23.5, -6.2), -6.2);
  styleModel(tankL, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(tankL);

  const waterTower = waterTowerGltf.scene;
  normalizeToHeight(waterTower, 11.8);
  waterTower.position.set(-13.5, planetY(-13.5, -28.5), -28.5);
  styleModel(waterTower, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(waterTower);

  const windmill = windmillGltf.scene;
  normalizeToHeight(windmill, 12.5);
  windmill.position.set(27.5, planetY(27.5, -10.5), -10.5);
  windmill.rotation.y = -0.5;
  styleModel(windmill, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(windmill);
  windmillSpinners.push(windmill);

  // Neat NW Freight Container Yard (aligned parallel inside the industrial lot, never touching houses)
  const contYard = [
    { gltf: containerAGltf, x: -8.5, z: -10.8, yOff: 0.0, ry: Math.PI / 2 },
    { gltf: containerBGltf, x: -8.5, z: -10.8, yOff: 2.35, ry: Math.PI / 2 },
    { gltf: containerCGltf, x: -8.5, z: -7.2, yOff: 0.0, ry: Math.PI / 2 },
  ];
  for (const cs of contYard) {
    const c = cs.gltf.scene;
    normalizeToHeight(c, 2.35);
    c.position.set(cs.x, planetY(cs.x, cs.z) + cs.yOff, cs.z);
    c.rotation.y = cs.ry;
    styleModel(c, { assetClass: 'satin', rim: true, castShadow: true });
    scene.add(c);
  }

  // 3b-vertical. Clean Multi-Story Vertical Architecture (Story 2 Expressway + Parallel On-Ramp + Story 3 Skybridge)
  const deckZ = -18.5;
  const deckY = planetY(0, deckZ) + 5.6;
  const deckLen = 58.0;
  const deckW = 6.4;
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x3a404f, roughness: 0.88, metalness: 0.08 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x525c70, roughness: 0.55, metalness: 0.35 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: new THREE.Color(0xffb703),
    emissiveIntensity: 0.35,
    toneMapped: false,
  });
  duskEmissives.push({ mat: stripeMat, minIntensity: 0.35, maxIntensity: 2.2 });

  // Story 2 Elevated Expressway spanning cleanly over Main Avenue (zero piers in the road)
  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.55, deckW), deckMat);
  deckMesh.position.set(0, deckY - 0.28, deckZ);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  scene.add(deckMesh);
  matteMaterials.push(deckMat);

  // North guardrail (continuous) + South guardrail (clean merge opening at x=[+5.5, +10.2] & spur opening at x=[-16.0, -12.0])
  const northRail = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.65, 0.24), railMat);
  northRail.position.set(0, deckY + 0.32, deckZ - (deckW / 2 - 0.14));
  northRail.castShadow = true;
  scene.add(northRail);
  const northStrip = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.1, 0.08), stripeMat);
  northStrip.position.set(0, deckY + 0.52, deckZ - (deckW / 2 + 0.02));
  scene.add(northStrip);

  // South guardrail segments leaving openings for the Story 3 sky-ramp (-16..-12) and Story 2 on-ramp (+5.5..+10.2)
  const southSegments = [
    [-29.0, -16.0],
    [-12.0, 5.5],
    [10.2, 29.0],
  ];
  for (const [x0, x1] of southSegments) {
    const segW = x1 - x0;
    const segCx = (x0 + x1) / 2;
    const sr = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.65, 0.24), railMat);
    sr.position.set(segCx, deckY + 0.32, deckZ + (deckW / 2 - 0.14));
    sr.castShadow = true;
    scene.add(sr);
    const ss = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.1, 0.08), stripeMat);
    ss.position.set(segCx, deckY + 0.52, deckZ + (deckW / 2 + 0.02));
    scene.add(ss);
  }
  // Dashed center line on Story 2 expressway
  for (let dx = -26; dx <= 26; dx += 3.4) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.03, 0.18), stripeMat);
    dash.position.set(dx, deckY + 0.02, deckZ);
    scene.add(dash);
  }

  // Structural piers placed strictly on the concrete yards/sidewalks (clear 12.4m bridge span over Main Ave)
  for (const px of [-24.0, -14.0, -6.2, 6.2, 14.0, 24.0]) {
    const sup = supportsWideGltf.scene.clone();
    normalizeToHeight(sup, deckY - planetY(px, deckZ) - 0.35);
    sup.position.set(px, planetY(px, deckZ), deckZ);
    sup.rotation.y = Math.PI / 2;
    styleModel(sup, { assetClass: 'matte', rim: false, castShadow: true });
    scene.add(sup);
  }

  // Parallel East-to-West On-Ramp climbing cleanly from NE paddock (x=+21.5) to merge landing (x=+7.8, z=-13.8)
  const rampZ = -13.8;
  const mergeLanding = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.45, 3.4), deckMat);
  mergeLanding.position.set(7.8, deckY - 0.23, rampZ);
  mergeLanding.castShadow = true;
  mergeLanding.receiveShadow = true;
  scene.add(mergeLanding);
  const mergeSup = supportsWideGltf.scene.clone();
  normalizeToHeight(mergeSup, deckY - planetY(7.8, rampZ) - 0.35);
  mergeSup.position.set(7.8, planetY(7.8, rampZ), rampZ);
  styleModel(mergeSup, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(mergeSup);

  const rampXStart = 21.8;
  const rampXEnd = 10.2;
  const rampRun = rampXStart - rampXEnd;
  const rampRise = deckY - planetY(rampXStart, rampZ);
  const rampLen = Math.hypot(rampRun, rampRise);
  const rampAngle = Math.atan2(rampRise, rampRun);
  const rampSlab = new THREE.Mesh(new THREE.BoxGeometry(rampLen, 0.42, 3.2), deckMat);
  rampSlab.position.set((rampXStart + rampXEnd) / 2, planetY(rampXStart, rampZ) + rampRise / 2 - 0.18, rampZ);
  rampSlab.rotation.z = -rampAngle;
  rampSlab.castShadow = true;
  rampSlab.receiveShadow = true;
  scene.add(rampSlab);
  for (const side of [-1, 1]) {
    const rStrip = new THREE.Mesh(new THREE.BoxGeometry(rampLen, 0.12, 0.14), stripeMat);
    rStrip.position.set((rampXStart + rampXEnd) / 2, planetY(rampXStart, rampZ) + rampRise / 2 + 0.12, rampZ + side * 1.55);
    rStrip.rotation.z = -rampAngle;
    scene.add(rStrip);
  }
  const diagSup = supportsDiagGltf.scene;
  normalizeToHeight(diagSup, rampRise * 0.56);
  diagSup.position.set(14.6, planetY(14.6, rampZ), rampZ);
  diagSup.rotation.y = Math.PI / 2;
  styleModel(diagSup, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(diagSup);

  // Speedster climbing smoothly up the parallel On-Ramp toward Story 2
  const speedster = speedsterGltf.scene;
  normalizeToHeight(speedster, 1.45);
  styleModel(speedster, { assetClass: 'satin', rim: true, castShadow: true });
  const spT = 0.52;
  speedster.position.set(
    THREE.MathUtils.lerp(rampXStart, rampXEnd, spT),
    planetY(rampXStart, rampZ) + rampRise * spT + 0.06,
    rampZ,
  );
  speedster.rotation.order = 'YXZ';
  speedster.rotation.y = -Math.PI / 2;
  speedster.rotation.x = -rampAngle;
  scene.add(speedster);

  // Animated Story 2 Expressway Traffic (4 cars in proper right-hand lanes across 54m span)
  const upperFleet = [
    { gltf: racerGltf, h: 1.38, laneZ: deckZ - 1.55, dir: 1, startX: -18.0, speed: 6.4 },
    { gltf: raceCarRedGltf, h: 1.35, laneZ: deckZ - 1.55, dir: 1, startX: 6.0, speed: 6.4 },
    { gltf: raceCarOrangeGltf, h: 1.35, laneZ: deckZ + 1.55, dir: -1, startX: 16.0, speed: 7.0 },
    { gltf: racerLowGltf, h: 1.28, laneZ: deckZ + 1.55, dir: -1, startX: -8.0, speed: 7.0 },
  ];
  for (const car of upperFleet) {
    const m = car.gltf.scene;
    normalizeToHeight(m, car.h);
    styleModel(m, { assetClass: 'satin', rim: true, castShadow: true });
    m.position.set(car.startX, deckY + 0.04, car.laneZ);
    m.rotation.y = car.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    scene.add(m);
    overpassCars.push({ mesh: m, dir: car.dir, speed: car.speed, startX: car.startX, y: deckY + 0.04, z: car.laneZ });
  }

  // Story 2 -> Story 3 Dedicated Sky-Ramp connecting Expressway cleanly onto NW Warehouse Rooftop
  const roofY = rooftopPadBox ? rooftopPadBox.max.y : planetY(-14.0, -10.5) + 8.6;
  const skyZ0 = deckZ + deckW / 2 - 0.1;
  const skyZ1 = rooftopPadBox ? rooftopPadBox.min.z + 0.3 : -12.6;
  const skyRun = Math.max(1.8, skyZ1 - skyZ0);
  const skyRise = Math.max(0.5, roofY - deckY);
  const skyLen = Math.hypot(skyRun, skyRise);
  const skyAngle = Math.atan2(skyRise, skyRun);
  const skyRamp = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.36, skyLen), deckMat);
  skyRamp.position.set(-14.0, deckY + skyRise / 2 - 0.12, (skyZ0 + skyZ1) / 2);
  skyRamp.rotation.x = -skyAngle;
  skyRamp.castShadow = true;
  skyRamp.receiveShadow = true;
  scene.add(skyRamp);

  // Story 3 Rooftop Delivery Pad on building-d (fitted strictly inside rooftopPadBox footprint)
  const roofCenter = rooftopPadBox ? rooftopPadBox.getCenter(new THREE.Vector3()) : new THREE.Vector3(-14.0, roofY, -10.5);
  const roofSize = rooftopPadBox ? rooftopPadBox.getSize(new THREE.Vector3()) : new THREE.Vector3(6.5, 8.6, 6.5);
  const roofRingMat = new THREE.MeshStandardMaterial({
    color: 0x3ef0d0,
    emissive: new THREE.Color(0x22e8c6),
    emissiveIntensity: 1.2,
    toneMapped: false,
  });
  duskEmissives.push({ mat: roofRingMat, minIntensity: 1.0, maxIntensity: 3.2 });
  const ringRad = Math.min(1.85, Math.min(roofSize.x, roofSize.z) * 0.34);
  rooftopRingMesh = new THREE.Mesh(new THREE.TorusGeometry(ringRad, 0.12, 10, 32), roofRingMat);
  rooftopRingMesh.rotation.x = Math.PI / 2;
  rooftopRingMesh.position.set(roofCenter.x, roofY + 0.12, roofCenter.z);
  scene.add(rooftopRingMesh);

  const solarGrp = solarGroupGltf.scene;
  normalizeToHeight(solarGrp, 0.85);
  solarGrp.position.set(roofCenter.x - roofSize.x * 0.24, roofY, roofCenter.z + roofSize.z * 0.26);
  solarGrp.rotation.y = 0.0;
  styleModel(solarGrp, { assetClass: 'satin', rim: false, castShadow: true });
  scene.add(solarGrp);

  // Park White Race Car cleanly in the NE Paddock beside the Pit Garages (instead of hanging off the warehouse roof)
  const raceCarWhite = raceCarWhiteGltf.scene;
  normalizeToHeight(raceCarWhite, 1.35);
  styleModel(raceCarWhite, { assetClass: 'satin', rim: true, castShadow: true });
  raceCarWhite.position.set(13.2, planetY(13.2, -11.4) + 0.04, -11.4);
  raceCarWhite.rotation.y = -Math.PI / 2;
  scene.add(raceCarWhite);
  addContactBlob(13.2, -11.4, 2.2, 3.8);

  // 3c. Racing-Kit Overhead Gantry (sized to match exact 6.4m expressway width) + 3-Story Pit Complex + Grandstand
  const overhead = overheadGltf.scene;
  normalizeToMaxDim(overhead, 6.4);
  overhead.position.set(0.0, deckY, deckZ);
  overhead.rotation.y = Math.PI / 2;
  styleModel(overhead, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(overhead);

  // 3-tier stacked Pit Garage + Pit Office + Roof in NE Paddock
  const pitX = 16.5;
  const pitZ = -9.4;
  const pitBaseY = planetY(pitX, pitZ);
  const pitsGarage = pitsGarageGltf.scene;
  normalizeToHeight(pitsGarage, 3.4);
  pitsGarage.position.set(pitX, pitBaseY, pitZ);
  pitsGarage.rotation.y = -Math.PI / 2;
  styleModel(pitsGarage, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(pitsGarage);

  const pitsOffice = pitsOfficeGltf.scene;
  normalizeToHeight(pitsOffice, 3.0);
  pitsOffice.position.set(pitX, pitBaseY + 3.35, pitZ);
  pitsOffice.rotation.y = -Math.PI / 2;
  styleModel(pitsOffice, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(pitsOffice);

  const pitsRoof = pitsRoofGltf.scene;
  normalizeToHeight(pitsRoof, 1.4);
  pitsRoof.position.set(pitX, pitBaseY + 6.3, pitZ);
  pitsRoof.rotation.y = -Math.PI / 2;
  styleModel(pitsRoof, { assetClass: 'satin', rim: false, castShadow: true });
  scene.add(pitsRoof);

  // Covered Grandstand overlooking the Expressway from the North side
  const grandstand = grandstandGltf.scene;
  normalizeToHeight(grandstand, 5.2);
  grandstand.position.set(15.0, planetY(15.0, -24.5), -24.5);
  styleModel(grandstand, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(grandstand);

  // Red/White race barriers cleanly lining the NE Paddock curb along Cross Street
  for (let i = 0; i < 5; i++) {
    const bar = (i % 2 === 0 ? barrierRedGltf : barrierWhiteGltf).scene.clone();
    normalizeToHeight(bar, 0.92);
    const bx = 7.8 + i * 2.2;
    bar.position.set(bx, planetY(bx, -5.2), -5.2);
    bar.rotation.y = 0;
    styleModel(bar, { assetClass: 'satin', rim: false, castShadow: true });
    scene.add(bar);
  }
  const flagCheck = flagCheckGltf.scene;
  normalizeToHeight(flagCheck, 3.4);
  flagCheck.position.set(12.2, pitBaseY, -6.2);
  styleModel(flagCheck, { assetClass: 'satin', rim: true, castShadow: false });
  scene.add(flagCheck);

  // Cheering Blocky-Character on the Story 3 Industrial Rooftop Delivery Pad
  const fan = charBGltf.scene;
  normalizeToHeight(fan, 1.65);
  fan.position.set(-14.0, roofY, -10.5);
  fan.rotation.y = 0.45;
  styleModel(fan, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(fan);
  if (charBGltf.animations && charBGltf.animations.length > 0) {
    const fm = new THREE.AnimationMixer(fan);
    const fclip = charBGltf.animations.find((a) => a.name === 'emote-yes') || charBGltf.animations[0];
    const fact = fm.clipAction(fclip);
    fact.setEffectiveTimeScale(1.1);
    fact.play();
    extraMixers.push(fm);
  }

  // 3d. Holiday-Kit cozy pocket park between the SW Restaurant & Neighbor House
  const holTree = holTreeGltf.scene;
  normalizeToHeight(holTree, 4.8);
  holTree.position.set(-16.2, planetY(-16.2, 17.5), 17.5);
  styleModel(holTree, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(holTree);
  treeEntries.push({ mesh: holTree, baseRotY: 0, phase: 1.1, amp: 0.025 });

  const lantern = lanternGltf.scene;
  normalizeToHeight(lantern, 1.05);
  lantern.position.set(-13.8, planetY(-13.8, 16.2), 16.2);
  styleModel(lantern, { assetClass: 'satin', rim: true, castShadow: false });
  scene.add(lantern);
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a0,
    emissive: new THREE.Color(0xffb84d),
    emissiveIntensity: 0.4,
    toneMapped: false,
  });
  const lanternOrb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), lanternGlowMat);
  lanternOrb.position.set(-13.8, planetY(-13.8, 16.2) + 0.58, 16.2);
  scene.add(lanternOrb);
  duskEmissives.push({ mat: lanternGlowMat, minIntensity: 0.4, maxIntensity: 3.8 });

  const present = presentGltf.scene;
  normalizeToHeight(present, 0.85);
  present.position.set(-15.0, planetY(-15.0, 18.2), 18.2);
  present.rotation.y = 0.5;
  styleModel(present, { assetClass: 'satin', rim: true, castShadow: true });
  scene.add(present);

  const bench = benchGltf.scene;
  normalizeToHeight(bench, 1.05);
  bench.position.set(-13.6, planetY(-13.6, 18.0), 18.0);
  bench.rotation.y = -Math.PI / 2;
  styleModel(bench, { assetClass: 'matte', rim: false, castShadow: true });
  scene.add(bench);

  // 3e. 3D-Road-Tiles Restaurant drive-thru apron (SW)
  const roadTile = roadTileGltf.scene;
  normalizeToMaxDim(roadTile, 4.8);
  roadTile.position.set(-6.8, planetY(-6.8, 13.8) + 0.03, 13.8);
  styleModel(roadTile, { assetClass: 'matte', rim: false, castShadow: false });
  scene.add(roadTile);

  // 4. InstancedMesh Zombie Swarm (80 Zombies advancing cleanly down the East Cross Street)
  normalizeToHeight(zombieGltf.scene, 1.35);
  styleModel(zombieGltf.scene, { assetClass: 'matte', rim: true, castShadow: false });
  const zTpl = extractMergedTemplate(zombieGltf.scene);
  if (zTpl) {
    const zMat = zTpl.material.clone();
    zMat.color.setHex(0xffffff);
    zMat.roughness = 0.82;
    attachFresnelRim(zMat);
    const Z_COUNT = 80;
    zombieInstanced = new THREE.InstancedMesh(zTpl.geometry, zMat, Z_COUNT);
    zombieInstanced.castShadow = false;
    zombieInstanced.receiveShadow = false;

    const archetypes = [
      { name: 'Walker', color: 0x7fd67a, scale: 1.0 },
      { name: 'Runner', color: 0xd9f052, scale: 0.9 },
      { name: 'Brute', color: 0x7e5bef, scale: 1.55 },
      { name: 'Spitter', color: 0x3ef5a3, scale: 1.02 },
      { name: 'Bomber', color: 0xff6b45, scale: 1.15 },
    ];
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < Z_COUNT; i++) {
      // Keep swarm cleanly inside the 9m East Cross Street (x=7.2..20.5, z=-3.4..+3.4)
      const row = Math.floor(i / 8);
      const col = i % 8;
      const zx = 7.4 + row * 1.38 + ((i * 7) % 5) * 0.16;
      const zz = -3.15 + (col / 7) * 6.3 + ((row % 2) * 0.25 - 0.12);
      const arch = archetypes[i % 10 === 0 ? 2 : i % 8 === 0 ? 4 : i % 7 === 0 ? 3 : i % 3 === 0 ? 1 : 0];
      zombieData.push({
        x: zx,
        z: zz,
        scale: arch.scale,
        phase: i * 0.7,
        rotY: Math.atan2(0.0 - zx, 0.5 - zz),
      });
      dummy.position.set(zx, planetY(zx, zz), zz);
      dummy.rotation.set(0, zombieData[i].rotY, 0);
      dummy.scale.setScalar(arch.scale);
      dummy.updateMatrix();
      zombieInstanced.setMatrixAt(i, dummy.matrix);
      zombieInstanced.setColorAt(i, c.setHex(arch.color));
    }
    zombieInstanced.instanceMatrix.needsUpdate = true;
    if (zombieInstanced.instanceColor) zombieInstanced.instanceColor.needsUpdate = true;
    scene.add(zombieInstanced);
  }

  // 5. Spinning satin Gold Coins in a clean drift-arc leading down Main Ave toward Customer Yard
  for (let i = 0; i < 6; i++) {
    const coin = coinGltf.scene.clone();
    normalizeToHeight(coin, 0.7);
    const u = i / 5;
    const cx = 1.6 + u * 4.2;
    const cz = 3.8 + u * 7.8;
    coin.position.set(cx, planetY(cx, cz) + 0.65, cz);
    styleModel(coin, { assetClass: 'satin', rim: true, castShadow: false });
    scene.add(coin);
    coinGroup.push(coin);
  }

  // 6. HDR Emissive Blaster Bolts (triggers subtle UnrealBloomPass on High/Ultra)
  const boltMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffc940).multiplyScalar(2.4),
    toneMapped: false,
  });
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.75, 4, 8), boltMat);
    b.rotation.z = Math.PI / 2;
    scene.add(b);
    boltMeshes.push({ mesh: b, t: i / 5 });
  }

  // 7. Multi-shape pooled VFX (sparks, drift smoke puffs, toy pop cubes)
  const MAX_SPARKS = 48;
  sparkParticles = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.08, 0.08, 0.55),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9f38).multiplyScalar(2.2), toneMapped: false }),
    MAX_SPARKS,
  );
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkData.push({ phase: Math.random(), side: i % 2 === 0 ? -0.8 : 0.8, spread: (Math.random() - 0.5) * 1.6 });
  }
  scene.add(sparkParticles);

  const MAX_SMOKE = 28;
  smokeParticles = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.32, 1),
    new THREE.MeshStandardMaterial({ color: 0xe6ecf5, roughness: 0.95, transparent: true, opacity: 0.6 }),
    MAX_SMOKE,
  );
  for (let i = 0; i < MAX_SMOKE; i++) {
    smokeData.push({ phase: i / MAX_SMOKE, side: i % 2 === 0 ? -0.75 : 0.75 });
  }
  scene.add(smokeParticles);

  const MAX_CUBES = 32;
  cubeParticles = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.26, 0.26, 0.26),
    new THREE.MeshStandardMaterial({ color: 0x7fd67a, roughness: 0.55 }),
    MAX_CUBES,
  );
  for (let i = 0; i < MAX_CUBES; i++) {
    cubeData.push({
      phase: Math.random(),
      vx: (Math.random() - 0.5) * 3.2,
      vz: (Math.random() - 0.5) * 3.2,
      vy: 2.2 + Math.random() * 2.5,
    });
  }
  scene.add(cubeParticles);

  // Impact burst flash where blaster bolts strike the front of the swarm
  impactFlash = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.55, 0),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfff0a0).multiplyScalar(2.8),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  impactFlash.position.set(7.6, planetY(7.6, 0.2) + 1.0, 0.2);
  scene.add(impactFlash);

  // Ambient fireflies / sunlit pollen motes drifting over the diorama
  const MAX_MOTES = 44;
  moteMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xfff3b0).multiplyScalar(1.6),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  moteParticles = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.09, 0), moteMat, MAX_MOTES);
  for (let i = 0; i < MAX_MOTES; i++) {
    moteData.push({
      x: (Math.random() - 0.5) * 34,
      z: (Math.random() - 0.5) * 30,
      yBase: 0.7 + Math.random() * 4.5,
      phase: Math.random() * Math.PI * 2,
      speed: 0.55 + Math.random() * 0.85,
      radius: 0.4 + Math.random() * 1.2,
    });
  }
  scene.add(moteParticles);

  applyTier(state.tier);
  applyPhase(state.cycleTime);
  document.getElementById('loading-banner').hidden = true;
}

function applyToneMapping() {
  if (state.toneMapping === 'aces') renderer.toneMapping = THREE.ACESFilmicToneMapping;
  else if (state.toneMapping === 'agx') renderer.toneMapping = THREE.AgXToneMapping;
  else renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = state.exposure;
  // Recompile materials cleanly if rendering direct forward
  scene.traverse((o) => {
    if (o.isMesh && o.material) o.material.needsUpdate = true;
  });
}

function applyRoughnessMode() {
  for (const m of satinMaterials) {
    m.roughness = state.tunedPbr ? 0.4 : 1.0;
    m.metalness = state.tunedPbr ? 0.08 : 0.0;
  }
  for (const m of matteMaterials) {
    m.roughness = state.tunedPbr ? 0.9 : 1.0;
  }
  groundMatPbr.roughness = state.tunedPbr ? 0.94 : 1.0;
  roadMatPbr.roughness = state.tunedPbr ? 0.9 : 1.0;
}

function applyClearcoat() {
  const cfg = TIERS[state.tier];
  const usePhys = state.clearcoat && cfg.clearcoatAllowed;
  for (const entry of heroCarBodyMeshes) {
    entry.mesh.material = usePhys ? entry.physMat : entry.stdMat;
  }
}

function applyTier(tierKey) {
  state.tier = tierKey;
  const cfg = TIERS[tierKey];

  const dpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(dpr);
  composer.setSize(window.innerWidth, window.innerHeight);

  // Shadows vs Contact Blobs
  renderer.shadowMap.enabled = cfg.shadows;
  sunLight.castShadow = cfg.shadows;
  if (cfg.shadows) {
    sunLight.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
    sunLight.shadow.camera.left = -cfg.shadowBox;
    sunLight.shadow.camera.right = cfg.shadowBox;
    sunLight.shadow.camera.top = cfg.shadowBox;
    sunLight.shadow.camera.bottom = -cfg.shadowBox;
    sunLight.shadow.camera.updateProjectionMatrix();
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
  }
  for (const b of contactBlobs) b.visible = !cfg.shadows;

  // Lambert on Low for terrain & static props
  groundMesh.material = cfg.lambertStatic ? groundMatLambert : groundMatPbr;
  roadMesh.material = cfg.lambertStatic ? roadMatLambert : roadMatPbr;
  for (const item of staticSwapMeshes) {
    item.mesh.material = cfg.lambertStatic ? item.lambertMat : item.pbrMat;
  }

  // Rim & Clearcoat & Post-processing
  sharedRimUniforms.uRimStrength.value = cfg.rimAllowed ? state.rimStrength : 0.0;
  state.clearcoat = cfg.clearcoatAllowed;
  state.gtaoEnabled = cfg.gtao;
  applyClearcoat();
  if (cfg.gtao && state.gtaoEnabled) {
    ensureGtaoPass().enabled = true;
  } else if (gtaoPass) {
    gtaoPass.enabled = false;
  }
  bloomPass.enabled = cfg.bloom;
  bloomPass.strength = state.bloomStrength;
  bloomPass.threshold = state.bloomThreshold;

  // Update particle counts
  if (sparkParticles) sparkParticles.count = Math.min(sparkData.length, Math.round(36 * cfg.particlePct));
  if (smokeParticles) smokeParticles.count = Math.min(smokeData.length, Math.round(20 * cfg.particlePct));
  if (cubeParticles) cubeParticles.count = Math.min(cubeData.length, Math.round(24 * cfg.particlePct));
  if (moteParticles) moteParticles.count = Math.min(moteData.length, Math.round(36 * cfg.particlePct));

  syncUiButtons();
}

function applyPhase(t) {
  const wrapped = ((t % PHASES.length) + PHASES.length) % PHASES.length;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % PHASES.length;
  const f = wrapped - i0;
  const a = PHASES[i0];
  const b = PHASES[i1];

  skyUniforms.uTop.value.copy(a.skyTop).lerp(b.skyTop, f);
  skyUniforms.uHorizon.value.copy(a.skyHorizon).lerp(b.skyHorizon, f);
  skyUniforms.uBottom.value.copy(a.skyBottom).lerp(b.skyBottom, f);
  scene.fog.color.copy(a.fogColor).lerp(b.fogColor, f);

  sunLight.color.copy(a.sunColor).lerp(b.sunColor, f);
  sunLight.intensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, f);
  sunLight.position.copy(a.sunPos).lerp(b.sunPos, f);

  const duskGlow = THREE.MathUtils.lerp(a.duskGlow, b.duskGlow, f);
  skyUniforms.uSunDir.value.copy(sunLight.position).normalize();
  skyUniforms.uSunColor.value.copy(sunLight.color);
  skyUniforms.uDuskGlow.value = duskGlow;

  // Tint 3D puffy clouds and ambient motes to match sky phase
  cloudMat.color.setHex(0xffffff).lerp(skyUniforms.uHorizon.value, 0.35).lerp(new THREE.Color(0x4b5788), duskGlow * 0.65);
  cloudMat.emissive.copy(skyUniforms.uHorizon.value).lerp(sunLight.color, 0.35);
  cloudMat.emissiveIntensity = THREE.MathUtils.lerp(0.24, 0.14, duskGlow);
  if (moteMat) {
    moteMat.color.setHex(0xfff4c2).lerp(new THREE.Color(0x88ffcf), duskGlow * 0.65).multiplyScalar(1.3 + duskGlow * 1.1);
    moteMat.opacity = 0.35 + duskGlow * 0.45;
  }

  hemiLight.color.copy(a.hemiSky).lerp(b.hemiSky, f);
  hemiLight.groundColor.copy(a.hemiGround).lerp(b.hemiGround, f);
  hemiLight.intensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, f);

  sharedRimUniforms.uRimColor.value.copy(a.rimColor).lerp(b.rimColor, f);
  const activePhaseIdx = Math.round(wrapped) % PHASES.length;
  applySkyboxForPhase(activePhaseIdx);
  scene.environmentIntensity = THREE.MathUtils.lerp(a.envIntensity, b.envIntensity, f);

  for (const e of duskEmissives) {
    const minI = e.minIntensity || 0;
    e.mat.emissiveIntensity = minI + duskGlow * (e.maxIntensity - minI);
  }
  for (const l of duskLights) {
    l.poolMat.opacity = duskGlow * l.maxOpacity;
  }

  document.getElementById('val-time').textContent = PHASES[activePhaseIdx].name;
  document.getElementById('sl-time').value = wrapped.toFixed(2);
  document.querySelectorAll('#phase-buttons button').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.phase) === activePhaseIdx);
  });
}

function syncUiButtons() {
  document.querySelectorAll('#tier-buttons button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tier === state.tier);
  });
  document.querySelectorAll('#sky-buttons button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.sky === state.skybox);
  });
  document.querySelectorAll('#tm-buttons button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tm === state.toneMapping);
  });
  const pbrBtn = document.getElementById('btn-pbr');
  pbrBtn.textContent = state.tunedPbr ? 'Tuned (0.40/0.90)' : 'Flat 1.0 (Old)';
  pbrBtn.classList.toggle('active-mint', state.tunedPbr);

  const ccBtn = document.getElementById('btn-clearcoat');
  const ccActive = state.clearcoat && TIERS[state.tier].clearcoatAllowed;
  ccBtn.textContent = ccActive ? 'On' : TIERS[state.tier].clearcoatAllowed ? 'Off' : 'Ultra only';
  ccBtn.classList.toggle('active-mint', ccActive);

  const gtaoBtn = document.getElementById('btn-gtao');
  const gtaoActive = state.gtaoEnabled && TIERS[state.tier].gtao;
  gtaoBtn.textContent = gtaoActive ? 'On' : TIERS[state.tier].gtao ? 'Off' : 'Ultra only';
  gtaoBtn.classList.toggle('active-mint', gtaoActive);

  const cycBtn = document.getElementById('btn-cycle');
  cycBtn.textContent = state.autoCycle ? 'Running' : 'Paused';
  cycBtn.classList.toggle('active-mint', state.autoCycle);

  const animBtn = document.getElementById('btn-anim');
  if (animBtn) {
    animBtn.textContent = state.animateScene ? 'Playing' : 'Paused';
    animBtn.classList.toggle('active-mint', state.animateScene);
  }
}

// Wire UI Controls
document.getElementById('btn-collapse').addEventListener('click', () => {
  const panel = document.getElementById('panel');
  panel.classList.toggle('collapsed');
  document.getElementById('btn-collapse').textContent = panel.classList.contains('collapsed') ? 'Show' : 'Hide';
});

document.querySelectorAll('#tier-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => applyTier(btn.dataset.tier));
});
document.querySelectorAll('#phase-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.autoCycle = false;
    state.cycleTime = Number(btn.dataset.phase);
    applyPhase(state.cycleTime);
    syncUiButtons();
  });
});
document.querySelectorAll('#cam-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = CAM_PRESETS[btn.dataset.cam];
    camera.position.set(...p.pos);
    controls.target.set(...p.target);
    controls.update();
    document.querySelectorAll('#cam-buttons button').forEach((b) => b.classList.toggle('active', b === btn));
  });
});
document.querySelectorAll('#sky-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    applySkybox(btn.dataset.sky);
  });
});
document.querySelectorAll('#tm-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.toneMapping = btn.dataset.tm;
    applyToneMapping();
    syncUiButtons();
  });
});
document.getElementById('sl-exposure').addEventListener('input', (e) => {
  state.exposure = Number(e.target.value);
  document.getElementById('val-exposure').textContent = state.exposure.toFixed(2);
  renderer.toneMappingExposure = state.exposure;
});
document.getElementById('btn-pbr').addEventListener('click', () => {
  state.tunedPbr = !state.tunedPbr;
  applyRoughnessMode();
  syncUiButtons();
});
document.getElementById('sl-rim').addEventListener('input', (e) => {
  state.rimStrength = Number(e.target.value);
  document.getElementById('val-rim').textContent = state.rimStrength.toFixed(2);
  sharedRimUniforms.uRimStrength.value = TIERS[state.tier].rimAllowed ? state.rimStrength : 0.0;
});
document.getElementById('btn-clearcoat').addEventListener('click', () => {
  if (!TIERS[state.tier].clearcoatAllowed) return;
  state.clearcoat = !state.clearcoat;
  applyClearcoat();
  syncUiButtons();
});
document.getElementById('sl-bloom').addEventListener('input', (e) => {
  state.bloomStrength = Number(e.target.value);
  document.getElementById('val-bloom').textContent = state.bloomStrength.toFixed(2);
  bloomPass.strength = state.bloomStrength;
});
document.getElementById('sl-threshold').addEventListener('input', (e) => {
  state.bloomThreshold = Number(e.target.value);
  document.getElementById('val-threshold').textContent = state.bloomThreshold.toFixed(2);
  bloomPass.threshold = state.bloomThreshold;
});
document.getElementById('btn-gtao').addEventListener('click', () => {
  if (!TIERS[state.tier].gtao) return;
  state.gtaoEnabled = !state.gtaoEnabled;
  ensureGtaoPass().enabled = state.gtaoEnabled;
  syncUiButtons();
});
document.getElementById('btn-cycle').addEventListener('click', () => {
  state.autoCycle = !state.autoCycle;
  syncUiButtons();
});
document.getElementById('btn-anim')?.addEventListener('click', () => {
  state.animateScene = !state.animateScene;
  syncUiButtons();
});
document.getElementById('sl-time').addEventListener('input', (e) => {
  state.autoCycle = false;
  state.cycleTime = Number(e.target.value);
  applyPhase(state.cycleTime);
  syncUiButtons();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  applyTier(state.tier);
});

// Animation loop + Telemetry
const _dummy = new THREE.Object3D();
let lastTime = performance.now();
let fpsAccum = 0;
let fpsFrames = 0;
let smoothFps = 60;
let smoothMs = 16.6;
const telemetryEl = document.getElementById('telemetry');

let simTime = 0;
const _muzzleWorld = new THREE.Vector3();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  if (state.animateScene) simTime += dt;
  const t = simTime;

  skyUniforms.uTime.value = t;

  if (state.autoCycle) {
    state.cycleTime = (state.cycleTime + dt * 0.25) % PHASES.length;
    applyPhase(state.cycleTime);
  }

  // Drifting 3D puffy toy-box clouds
  for (const c of cloudClusters) {
    const ang = c.angle + t * c.speed;
    c.group.position.set(
      Math.cos(ang) * c.radius,
      c.altitude + Math.sin(t * 0.6 + c.bobPhase) * 0.55,
      Math.sin(ang) * c.radius,
    );
    c.group.lookAt(0, c.altitude, 0);
  }

  // Skeletal customer & fan cheer animations + slow space skybox drift + floating food
  if (state.animateScene) {
    if (customerMixer) customerMixer.update(dt);
    for (const m of extraMixers) m.update(dt);
    if (scene.backgroundRotation) scene.backgroundRotation.y = t * 0.015;
  }
  for (const f of floatingFood) {
    f.mesh.rotation.y = t * 1.4 + f.phase;
    f.mesh.position.y = f.baseY + Math.sin(t * 2.6 + f.phase) * 0.16;
  }
  // Story 2 elevated expressway traffic + Story 3 rooftop delivery ring
  for (const oc of overpassCars) {
    const span = 54.0;
    const raw = ((oc.startX + 27.0 + t * oc.speed * oc.dir) % span + span) % span;
    oc.mesh.position.x = raw - 27.0;
    oc.mesh.position.y = oc.y + Math.abs(Math.sin(t * 8.0 + oc.startX)) * 0.03;
  }
  if (rooftopRingMesh) {
    rooftopRingMesh.rotation.z = -t * 0.7;
    rooftopRingMesh.scale.setScalar(1.0 + Math.sin(t * 3.0) * 0.06);
  }

  // Drop-off ring & Delivery Beacon pulse animations
  const dropPulseU = (t * 0.65) % 1.0;
  dropPulseRing.scale.setScalar(1.0 + dropPulseU * 0.85);
  dropPulseMat.opacity = (1.0 - dropPulseU) * 0.65;
  dropRing.rotation.z = t * 0.4;
  beaconMat.opacity = 0.34 + Math.sin(t * 2.4) * 0.08;
  for (const r of beaconRings) {
    const ru = (t * 0.38 + r.phase) % 1.0;
    r.mesh.position.y = planetY(-11.5, 11.5) + 6.8 + ru * 24.0;
    r.mesh.scale.setScalar(0.85 + ru * 0.45);
    r.mat.opacity = Math.sin(ru * Math.PI) * 0.6;
  }

  // Gentle breeze sway on Town trees
  for (const tr of treeEntries) {
    tr.mesh.rotation.z = Math.sin(t * 1.45 + tr.phase) * tr.amp;
    tr.mesh.rotation.x = Math.cos(t * 1.15 + tr.phase) * tr.amp * 0.7;
  }

  // Spinning rooftop Pizza & bobbing Gold Coins
  if (rooftopPizza) {
    rooftopPizza.rotation.y = t * 0.95;
    rooftopPizza.rotation.z = Math.sin(t * 1.8) * 0.08;
  }
  for (let i = 0; i < coinGroup.length; i++) {
    coinGroup[i].rotation.y = t * 2.6 + i;
    coinGroup[i].position.y = planetY(coinGroup[i].position.x, coinGroup[i].position.z) + 0.65 + Math.sin(t * 3.2 + i) * 0.14;
  }

  // Hero Car active power-drift animation: wheel spin, counter-steer, suspension roll/pitch, blaster recoil
  const fireCycle = (t * 2.6) % 1.0;
  const recoil = Math.exp(-fireCycle * 11.0);
  if (heroCarGroup && heroCarBody) {
    const driftSway = Math.sin(t * 2.4);
    heroCarGroup.position.y = planetY(0.0, 0.5) + 0.04;
    heroCarGroup.rotation.y = 0.36 + driftSway * 0.07;
    heroCarBody.position.y = Math.abs(Math.sin(t * 7.2)) * 0.045;
    heroCarBody.rotation.z = -0.065 + driftSway * 0.032; // lean outward into drift
    heroCarBody.rotation.x = Math.sin(t * 5.0) * 0.018 - recoil * 0.025;

    // Spin all 4 wheels + counter-steer front wheels into the drift
    for (const w of heroWheels) {
      w.rotation.x = t * 14.0;
    }
    for (const fw of heroFrontWheels) {
      fw.rotation.y = -0.34 - driftSway * 0.1;
    }

    // Nose Blaster slight aim sweep + kickback recoil + HDR muzzle flash
    if (heroBlaster) {
      heroBlaster.rotation.y = 0.22 + Math.sin(t * 1.9) * 0.14;
      heroBlaster.position.z = heroBlasterRestZ - recoil * 0.22;
    }
    if (muzzleFlash) {
      const flashScale = recoil > 0.35 ? 0.55 + recoil * 1.1 : 0.001;
      muzzleFlash.scale.setScalar(flashScale);
      muzzleFlash.rotation.z = t * 18.0;
      muzzleFlash.material.opacity = recoil > 0.35 ? recoil * 0.95 : 0.0;
    }
  }

  // Animated InstancedMesh Zombie swarm: shambling hop + squash/stretch + hit knockback
  const impactPulse = Math.exp(-((t * 2.6 + 0.45) % 1.0) * 10.0);
  if (zombieInstanced) {
    for (let i = 0; i < zombieData.length; i++) {
      const z = zombieData[i];
      const step = t * 5.0 + z.phase;
      const hop = Math.abs(Math.sin(step));
      const lurch = Math.sin(step * 0.5) * 0.22;
      const isHitFront = i < 4;
      const knock = isHitFront ? impactPulse * 0.42 : 0;
      const zx = z.x + Math.sin(z.rotY) * (lurch - knock);
      const zz = z.z + Math.cos(z.rotY) * (lurch - knock);
      const squash = 1.0 + (hop - 0.5) * 0.14;
      const stretchXZ = 1.0 / Math.sqrt(squash);
      _dummy.position.set(zx, planetY(zx, zz) + hop * 0.22, zz);
      _dummy.rotation.set(0.12 - knock * 0.45, z.rotY, Math.sin(step) * 0.18);
      _dummy.scale.set(z.scale * stretchXZ, z.scale * squash, z.scale * stretchXZ);
      _dummy.updateMatrix();
      zombieInstanced.setMatrixAt(i, _dummy.matrix);
    }
    zombieInstanced.instanceMatrix.needsUpdate = true;
  }

  // Flying blaster bolts from actual nose Blaster muzzle toward swarm front
  if (muzzleFlash) muzzleFlash.getWorldPosition(_muzzleWorld);
  else _muzzleWorld.set(1.0, planetY(1.0, 0.5) + 1.15, 0.5);
  for (const b of boltMeshes) {
    const u = (t * 2.1 + b.t) % 1.0;
    const bx = THREE.MathUtils.lerp(_muzzleWorld.x, 7.6, u);
    const bz = THREE.MathUtils.lerp(_muzzleWorld.z, 0.2, u);
    const by = THREE.MathUtils.lerp(_muzzleWorld.y, planetY(7.6, 0.2) + 1.0, u);
    b.mesh.position.set(bx, by, bz);
    b.mesh.rotation.y = Math.atan2(7.6 - _muzzleWorld.x, 0.2 - _muzzleWorld.z) + Math.PI / 2;
  }
  if (impactFlash) {
    impactFlash.scale.setScalar(0.3 + impactPulse * 1.4);
    impactFlash.rotation.set(t * 7, t * 9, 0);
    impactFlash.material.opacity = impactPulse * 0.85;
  }

  // Drift Boost sparks spraying behind Hero Car rear tires
  if (sparkParticles) {
    for (let i = 0; i < sparkParticles.count; i++) {
      const s = sparkData[i];
      const u = (t * 2.5 + s.phase) % 1.0;
      _dummy.position.set(
        -0.35 + s.side * 0.65 - u * 2.6 + s.spread * u,
        planetY(0, 1) + 0.22 + u * 0.85 - u * u * 0.65,
        -0.55 - u * 2.3,
      );
      _dummy.rotation.set(0, 0.42 + s.spread * 0.3, 0);
      _dummy.scale.setScalar(1.0 - u * 0.72);
      _dummy.updateMatrix();
      sparkParticles.setMatrixAt(i, _dummy.matrix);
    }
    sparkParticles.instanceMatrix.needsUpdate = true;
  }

  // Billowy drift tire smoke puffs (organic spread instead of rigid tubes)
  if (smokeParticles) {
    for (let i = 0; i < smokeParticles.count; i++) {
      const s = smokeData[i];
      const u = (t * 1.15 + s.phase) % 1.0;
      const wobble = Math.sin(u * 6.0 + i * 1.7) * 0.45 * u;
      _dummy.position.set(
        -0.55 + s.side * 0.65 - u * 2.1 + wobble,
        planetY(0, 0.5) + 0.22 + u * 1.45,
        -0.65 - u * 2.0 + Math.cos(u * 5.0 + i) * 0.35 * u,
      );
      _dummy.rotation.set(t + i, t * 0.8, i * 0.5);
      const puff = Math.sin(u * Math.PI);
      _dummy.scale.setScalar((0.35 + u * 0.95) * (0.25 + puff * 0.75));
      _dummy.updateMatrix();
      smokeParticles.setMatrixAt(i, _dummy.matrix);
    }
    smokeParticles.instanceMatrix.needsUpdate = true;
  }

  // Tumbling toy pop cubes bursting from swarm impact zone
  if (cubeParticles) {
    for (let i = 0; i < cubeParticles.count; i++) {
      const c = cubeData[i];
      const u = (t * 1.35 + c.phase) % 1.0;
      _dummy.position.set(7.8 + c.vx * u, planetY(7.8, -3.8) + 0.65 + c.vy * u - 3.9 * u * u, -3.8 + c.vz * u);
      _dummy.rotation.set(u * 6.5, u * 5.2, u * 4.3);
      _dummy.scale.setScalar(1.0 - u * 0.65);
      _dummy.updateMatrix();
      cubeParticles.setMatrixAt(i, _dummy.matrix);
    }
    cubeParticles.instanceMatrix.needsUpdate = true;
  }

  // Ambient floating fireflies / sunlit motes
  if (moteParticles) {
    for (let i = 0; i < moteParticles.count; i++) {
      const m = moteData[i];
      const mx = m.x + Math.sin(t * m.speed + m.phase) * m.radius;
      const mz = m.z + Math.cos(t * m.speed * 0.8 + m.phase) * m.radius;
      const my = planetY(mx, mz) + m.yBase + Math.sin(t * 1.4 + m.phase) * 0.45;
      const pulse = 0.65 + 0.45 * Math.sin(t * 3.1 + m.phase * 2.0);
      _dummy.position.set(mx, my, mz);
      _dummy.rotation.set(t + m.phase, t * 1.2, 0);
      _dummy.scale.setScalar(pulse);
      _dummy.updateMatrix();
      moteParticles.setMatrixAt(i, _dummy.matrix);
    }
    moteParticles.instanceMatrix.needsUpdate = true;
  }

  controls.update();

  renderer.info.reset();
  const cfg = TIERS[state.tier];
  if (cfg.composer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }

  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.35) {
    smoothMs = (fpsAccum / fpsFrames) * 1000;
    smoothFps = Math.round(fpsFrames / fpsAccum);
    fpsAccum = 0;
    fpsFrames = 0;
    const pathLabel = cfg.composer
      ? `EffectComposer (${gtaoPass?.enabled ? 'GTAO+' : ''}Bloom)`
      : 'Direct Forward';
    telemetryEl.innerHTML =
      `<span class="k">Tier:</span> <span class="accent">${cfg.label}</span> ` +
      `<span class="k">Path:</span> <span class="v">${pathLabel}</span> ` +
      `<span class="k">FPS:</span> <span class="v">${smoothFps} (${smoothMs.toFixed(1)}ms)</span><br>` +
      `<span class="k">Calls:</span> <span class="v">${renderer.info.render.calls}</span> ` +
      `<span class="k">Tris:</span> <span class="v">${renderer.info.render.triangles.toLocaleString()}</span> ` +
      `<span class="k">TM:</span> <span class="v">${state.toneMapping}</span> ` +
      `<span class="k">Rim:</span> <span class="v">${sharedRimUniforms.uRimStrength.value.toFixed(2)}</span>`;
  }
}

// Expose quick inspection handle for verification
function applySkybox(key) {
  state.skybox = key;
  const curPhase = Math.round(((state.cycleTime % PHASES.length) + PHASES.length) % PHASES.length) % PHASES.length;
  applySkyboxForPhase(curPhase);
  syncUiButtons();
}
window.__LOOKDEV__ = { state, applyTier, applyPhase, applySkybox, applyToneMapping, renderer, scene };

buildSceneContent().catch((err) => {
  console.error('Look-dev prototype load error:', err);
  document.getElementById('loading-banner').textContent = `Load error: ${err.message}`;
});
requestAnimationFrame(animate);
