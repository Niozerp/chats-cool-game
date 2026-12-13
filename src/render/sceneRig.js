// Three.js scene, camera, renderer, 5-phase atmospheric lighting & skyboxes,
// dynamic texel-snapped PCFShadowMap, Low-tier contact blobs, lazy Medium+
// PMREM environment, and lazy High/Ultra EffectComposer
// (ADR-0008, tickets #6, #9, #114, #116, #117).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { horizonDistance, localFrame } from '../game/sphere.js';
import { terrainSurfacePoint } from '../game/terrain.js';
import { createAtmosphereController } from './atmosphere.js';
import { setFresnelRimEnabled, sharedRimUniforms } from './materials.js';
import { getQualityProfile } from './qualityGovernor.js';
import { orientOnTerrain } from './surfaceMath.js';

export const PLANET_SKY_COLOR = 0x87ceeb;
export const PLANET_GROUND_COLOR = '#e8e8e8';
export const INITIAL_CAMERA_ALTITUDE = 8;

const BLOOM_STRENGTH = 0.3;
const BLOOM_RADIUS = 0.45;
const BLOOM_THRESHOLD = 0.92;

function createContactBlobTexture(doc) {
  const c = doc.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
  grad.addColorStop(0, 'rgba(10, 16, 28, 0.62)');
  grad.addColorStop(0.55, 'rgba(10, 16, 28, 0.34)');
  grad.addColorStop(1, 'rgba(10, 16, 28, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function probeDeviceCapabilities(renderer, win) {
  const gl = renderer.getContext();
  const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
  let rendererHint = '';
  let maxTextureSize = 4096;
  let maxSamples = 0;
  let hasHalfFloatColorBuffer = false;
  try {
    if (gl) {
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
      if (isWebGL2 && gl.MAX_SAMPLES !== undefined) {
        maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
      }
      hasHalfFloatColorBuffer = Boolean(
        gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
      );
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      rendererHint = String(
        (debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : '') ||
          gl.getParameter(gl.RENDERER) ||
          '',
      );
    }
  } catch {
    // Ignore restricted WebGL capability queries.
  }
  const nav = win.navigator ?? {};
  const pointerCoarse = Boolean(win.matchMedia?.('(pointer: coarse)')?.matches);
  const touchPoints = Number(nav.maxTouchPoints) || 0;
  const viewportWidth = Number(win.innerWidth) || 1280;
  return {
    rendererHint,
    isWebGL2,
    maxTextureSize,
    hasHalfFloatColorBuffer,
    maxSamples,
    pointerCoarse,
    touchPoints,
    viewportWidth,
    dpr: Number(win.devicePixelRatio) || 1,
    deviceMemory: Number(nav.deviceMemory) || 0,
    hardwareConcurrency: Number(nav.hardwareConcurrency) || 0,
  };
}

/**
 * Create the Three.js scene rig and adaptive rendering pipeline.
 * @param {{
 *   planetRadius: number,
 *   initialForward: { x: number, y: number, z: number },
 *   getTerrain: () => any,
 *   win?: Window & typeof globalThis,
 *   doc?: Document,
 * }} options
 */
export function createSceneRig({
  planetRadius,
  initialForward,
  getTerrain,
  win = globalThis,
  doc = document,
}) {
  const initialHorizon = horizonDistance(INITIAL_CAMERA_ALTITUDE, planetRadius);
  const scene = new THREE.Scene();
  scene.background = null;
  scene.fog = new THREE.Fog(PLANET_SKY_COLOR, initialHorizon * 0.45, initialHorizon);

  const camera = new THREE.PerspectiveCamera(70, win.innerWidth / win.innerHeight, 0.1, 1500);
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(win.innerWidth, win.innerHeight);
  renderer.setPixelRatio(Math.min(Math.max(1, Number(win.devicePixelRatio) || 1), 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // r187 canonical (PCFSoftShadowMap removed in r186)
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.info.autoReset = false;
  doc.body.appendChild(renderer.domElement);

  const deviceCapabilities = probeDeviceCapabilities(renderer, win);

  const sun = new THREE.DirectionalLight(0xfff7e6, 2.35);
  sun.position.set(34, 48, 28);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -42;
  sun.shadow.camera.right = 42;
  sun.shadow.camera.top = 42;
  sun.shadow.camera.bottom = -42;
  sun.shadow.camera.far = 165;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 1.0;
  scene.add(sun);
  scene.add(sun.target);

  const hemiLight = new THREE.HemisphereLight(0xbfe5ff, 0x7ca262, 1.05);
  scene.add(hemiLight);

  // 5-phase atmospheric lighting, Kenney Space skyboxes, spherical skyDome fallback, lazy PMREM.
  const atmosphere = createAtmosphereController({
    scene,
    sun,
    hemiLight,
    camera,
    renderer,
    rimColorTarget: sharedRimUniforms.uRimColor.value,
    doc,
  });

  // Low-tier grounded contact shadow blobs (shown only when real shadows are disabled).
  const contactBlobTex = createContactBlobTexture(doc);
  const contactBlobMat = new THREE.MeshBasicMaterial({
    map: contactBlobTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const carBlobGeo = new THREE.PlaneGeometry(2.8, 4.2);
  carBlobGeo.rotateX(-Math.PI / 2);
  const carBlobMesh = new THREE.Mesh(carBlobGeo, contactBlobMat);
  carBlobMesh.visible = false;
  carBlobMesh.renderOrder = 1;
  scene.add(carBlobMesh);

  const playerBlobGeo = new THREE.PlaneGeometry(1.2, 1.2);
  playerBlobGeo.rotateX(-Math.PI / 2);
  const playerBlobMesh = new THREE.Mesh(playerBlobGeo, contactBlobMat);
  playerBlobMesh.visible = false;
  playerBlobMesh.renderOrder = 1;
  scene.add(playerBlobMesh);

  const shadowRight = new THREE.Vector3();
  const shadowUp = new THREE.Vector3();
  let sunRefForward = { ...initialForward };
  let qualityProfile = getQualityProfile('medium');
  let currentDpr = renderer.getPixelRatio();

  // Lazily allocated High/Ultra EffectComposer (never allocated on Low/Medium).
  let composer = null;
  let renderPass = null;
  let gtaoPass = null;
  let bloomPass = null;
  let outputPass = null;
  let useComposer = false;

  function syncBloomHalfRes(width, height, dpr) {
    if (!bloomPass) return;
    const bw = Math.max(1, Math.floor((width * dpr) / 2));
    const bh = Math.max(1, Math.floor((height * dpr) / 2));
    bloomPass.setSize(bw, bh);
  }

  function ensureComposer() {
    if (composer) return composer;
    try {
      const w = Math.max(1, win.innerWidth);
      const h = Math.max(1, win.innerHeight);
      const samples = deviceCapabilities.isWebGL2 && deviceCapabilities.maxSamples >= 4 ? 4 : 0;
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        samples,
      });
      composer = new EffectComposer(renderer, rt);
      renderPass = new RenderPass(scene, camera);
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, w >> 1), Math.max(1, h >> 1)),
        BLOOM_STRENGTH,
        BLOOM_RADIUS,
        BLOOM_THRESHOLD,
      );
      outputPass = new OutputPass();
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);
      composer.setPixelRatio(currentDpr);
      composer.setSize(w, h);
      syncBloomHalfRes(w, h, currentDpr);
    } catch {
      composer = null;
    }
    return composer;
  }

  function ensureGtaoPass() {
    if (gtaoPass) return gtaoPass;
    if (!composer) return null;
    try {
      const w = Math.max(1, win.innerWidth);
      const h = Math.max(1, win.innerHeight);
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
    } catch {
      gtaoPass = null;
    }
    return gtaoPass;
  }

  function resetSky() {
    atmosphere.reset();
  }

  function resetSunReference(forward) {
    sunRefForward = { ...forward };
  }

  function positionSunInFrame(focus, frame, sunOffset) {
    const terrain = getTerrain();
    hemiLight.position.set(frame.up.x, frame.up.y, frame.up.z);
    const pt = terrainSurfacePoint(terrain, focus.pos, 0);
    const sx =
      frame.up.x * sunOffset.y + frame.forward.x * sunOffset.z - frame.right.x * sunOffset.x;
    const sy =
      frame.up.y * sunOffset.y + frame.forward.y * sunOffset.z - frame.right.y * sunOffset.x;
    const sz =
      frame.up.z * sunOffset.y + frame.forward.z * sunOffset.z - frame.right.z * sunOffset.x;
    sun.target.position.set(pt.x, pt.y, pt.z);
    sun.position.set(pt.x + sx, pt.y + sy, pt.z + sz);
    if (!sun.castShadow) return;

    const shadowSize = Math.max(1, sun.shadow.mapSize.x);
    const shadowTexelSize = (sun.shadow.camera.right - sun.shadow.camera.left) / shadowSize;
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    sun.shadow.updateMatrices(sun);
    shadowRight.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 0);
    shadowUp.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 1);
    const r = sun.target.position.dot(shadowRight);
    const u = sun.target.position.dot(shadowUp);
    const snapR = Math.round(r / shadowTexelSize) * shadowTexelSize - r;
    const snapU = Math.round(u / shadowTexelSize) * shadowTexelSize - u;
    sun.target.position.addScaledVector(shadowRight, snapR).addScaledVector(shadowUp, snapU);
    sun.position.set(
      sun.target.position.x + sx,
      sun.target.position.y + sy,
      sun.target.position.z + sz,
    );
  }

  function updateShadowRig(focus) {
    const frame = localFrame(focus.pos, sunRefForward);
    sunRefForward = frame.forward;
    positionSunInFrame(focus, frame, atmosphere.getSunOffset());
    return frame;
  }

  function updateContactBlobs(state) {
    const showBlobs = Boolean(qualityProfile?.contactBlobs);
    if (!showBlobs || !state?.planet?.terrain) {
      carBlobMesh.visible = false;
      playerBlobMesh.visible = false;
      return;
    }
    if (state.activeCar) {
      carBlobMesh.visible = true;
      orientOnTerrain(
        carBlobMesh,
        state.planet.terrain,
        state.activeCar.pos,
        state.activeCar.forward,
        0.06,
        true,
      );
    } else {
      carBlobMesh.visible = false;
    }
    if (!state.driving && state.player && !state.player.dead) {
      playerBlobMesh.visible = true;
      orientOnTerrain(
        playerBlobMesh,
        state.planet.terrain,
        state.player.pos,
        state.player.forward,
        0.06,
        true,
      );
    } else {
      playerBlobMesh.visible = false;
    }
  }

  function updateAtmosphere(dt, focus) {
    const frame = localFrame(focus.pos, sunRefForward);
    sunRefForward = frame.forward;
    const atm = atmosphere.update(dt, frame);
    positionSunInFrame(focus, frame, atm.sunOffset);
    return atm;
  }

  function setQualityProfile(profile) {
    const cfg = profile ?? getQualityProfile('medium');
    qualityProfile = cfg;

    const w = Math.max(1, win.innerWidth);
    const h = Math.max(1, win.innerHeight);
    currentDpr = Math.min(Math.max(1, Number(win.devicePixelRatio) || 1), cfg.dprCap);
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(w, h);

    // Lazy PMREM IBL on Medium/High/Ultra only; zero PMREM cost on Low.
    atmosphere.setPmremEnabled(cfg.tier !== 'low');

    // Shadow frustum & resolution with clean map disposal on resize / disable.
    renderer.shadowMap.enabled = cfg.shadows;
    sun.castShadow = cfg.shadows;
    if (cfg.shadows) {
      const prevSize = sun.shadow.mapSize.x;
      sun.shadow.radius = cfg.shadowRadius;
      sun.shadow.camera.left = -cfg.shadowBox;
      sun.shadow.camera.right = cfg.shadowBox;
      sun.shadow.camera.top = cfg.shadowBox;
      sun.shadow.camera.bottom = -cfg.shadowBox;
      sun.shadow.camera.far = Math.max(165, cfg.shadowBox * 3);
      sun.shadow.camera.updateProjectionMatrix();
      if (prevSize !== cfg.shadowSize) {
        sun.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
        if (sun.shadow.map) {
          sun.shadow.map.dispose();
          sun.shadow.map = null;
        }
      }
    } else if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }

    if (!cfg.contactBlobs) {
      carBlobMesh.visible = false;
      playerBlobMesh.visible = false;
    }

    // Zero-pass Fresnel rim toggle without shader recompilation.
    setFresnelRimEnabled(cfg.rimEnabled);

    // Lazy post-processing: never allocate EffectComposer on Low/Medium.
    if (cfg.composer) {
      const activeComposer = ensureComposer();
      if (activeComposer) {
        activeComposer.setPixelRatio(currentDpr);
        activeComposer.setSize(w, h);
        syncBloomHalfRes(w, h, currentDpr);
        if (bloomPass) bloomPass.enabled = Boolean(cfg.bloom);
        if (cfg.gtao) {
          const pass = ensureGtaoPass();
          if (pass) {
            pass.enabled = true;
            pass.setSize(w, h);
          }
        } else if (gtaoPass) {
          gtaoPass.enabled = false;
        }
        useComposer = true;
      } else {
        useComposer = false;
      }
    } else {
      useComposer = false;
      if (gtaoPass) gtaoPass.enabled = false;
    }
  }

  function render(_dt) {
    renderer.info.reset();
    if (useComposer && composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  function resize() {
    const w = Math.max(1, win.innerWidth);
    const h = Math.max(1, win.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    if (composer) {
      composer.setPixelRatio(currentDpr);
      composer.setSize(w, h);
      syncBloomHalfRes(w, h, currentDpr);
    }
  }

  win.addEventListener('resize', resize);

  return {
    scene,
    camera,
    renderer,
    sun,
    hemiLight,
    atmosphere,
    resetSky,
    resetSunReference,
    updateShadowRig,
    updateContactBlobs,
    updateAtmosphere,
    setAssetIndex: (index, baseUrl) => atmosphere.setAssetIndex(index, baseUrl),
    getDuskFactor: () => atmosphere.getDuskFactor(),
    getAtmosphereState: () => atmosphere.getState(),
    setAtmospherePhase: (phase, opts) => atmosphere.setPhase(phase, opts),
    setAtmosphereCycleTime: (seconds, opts) => atmosphere.setCycleTime(seconds, opts),
    isPmremAllocated: () => atmosphere.isPmremAllocated(),
    setQualityProfile,
    getQualityProfile() {
      return qualityProfile;
    },
    getDeviceCapabilities() {
      return { ...deviceCapabilities };
    },
    isComposerAllocated() {
      return composer !== null;
    },
    render,
    resize,
    getDrawCalls() {
      return renderer.info.render.calls;
    },
    getRenderInfo() {
      return {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      };
    },
    getHorizonDistance() {
      return scene.fog.far;
    },
  };
}
