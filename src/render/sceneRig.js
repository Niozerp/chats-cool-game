// Three.js scene, camera, renderer, lighting, shadow rig, PMREM environment,
// and extensible quality/atmosphere/render pipeline hooks (tickets #6, #9, #114).
import * as THREE from 'three';
import { horizonDistance, localFrame } from '../game/sphere.js';
import { terrainSurfacePoint } from '../game/terrain.js';
import { computePixelRatio } from './mobile.js';

export const PLANET_SKY_COLOR = 0x87ceeb;
export const PLANET_GROUND_COLOR = '#e8e8e8';
export const INITIAL_CAMERA_ALTITUDE = 8;

const SUN_OFFSET = new THREE.Vector3(30, 50, 20);

/**
 * Create the Three.js scene rig and rendering pipeline.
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
  scene.background = new THREE.Color(PLANET_SKY_COLOR);
  scene.fog = new THREE.Fog(PLANET_SKY_COLOR, initialHorizon * 0.45, initialHorizon);

  const camera = new THREE.PerspectiveCamera(70, win.innerWidth / win.innerHeight, 0.1, 1500);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(win.innerWidth, win.innerHeight);
  renderer.setPixelRatio(computePixelRatio(win.devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  doc.body.appendChild(renderer.domElement);

  const sun = new THREE.DirectionalLight(0xfff2d0, 2.2);
  sun.position.copy(SUN_OFFSET);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -45;
  sun.shadow.camera.right = 45;
  sun.shadow.camera.top = 45;
  sun.shadow.camera.bottom = -45;
  sun.shadow.camera.far = 150;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);

  const hemiLight = new THREE.HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0);
  scene.add(hemiLight);

  const shadowTexelSize = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
  const shadowRight = new THREE.Vector3();
  const shadowUp = new THREE.Vector3();
  let sunRefForward = { ...initialForward };
  let qualityProfile = null;

  // Procedural sky-to-ground gradient PMREM ambient environment (replaced cleanly in #117).
  {
    const c = doc.createElement('canvas');
    c.width = 16;
    c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, '#87ceeb');
    grad.addColorStop(0.5, '#e8f2f8');
    grad.addColorStop(0.55, '#6f8f56');
    grad.addColorStop(1, '#4c6b3d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 128);
    const envTex = new THREE.CanvasTexture(c);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    envTex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(envTex).texture;
    envTex.dispose();
    pmrem.dispose();
  }

  function resetSky() {
    scene.background = new THREE.Color(PLANET_SKY_COLOR);
  }

  function resetSunReference(forward) {
    sunRefForward = { ...forward };
  }

  function updateShadowRig(focus) {
    const terrain = getTerrain();
    const frame = localFrame(focus.pos, sunRefForward);
    sunRefForward = frame.forward;
    const pt = terrainSurfacePoint(terrain, focus.pos, 0);
    const sx =
      frame.up.x * SUN_OFFSET.y + frame.forward.x * SUN_OFFSET.z - frame.right.x * SUN_OFFSET.x;
    const sy =
      frame.up.y * SUN_OFFSET.y + frame.forward.y * SUN_OFFSET.z - frame.right.y * SUN_OFFSET.x;
    const sz =
      frame.up.z * SUN_OFFSET.y + frame.forward.z * SUN_OFFSET.z - frame.right.z * SUN_OFFSET.x;
    sun.target.position.set(pt.x, pt.y, pt.z);
    sun.position.set(pt.x + sx, pt.y + sy, pt.z + sz);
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
    hemiLight.position.set(frame.up.x, frame.up.y, frame.up.z);
  }

  // Extension hook for #117 5-phase lighting & skybox cycle.
  function updateAtmosphere(_dt, focus) {
    updateShadowRig(focus);
  }

  // Extension hook for #116 4-tier quality presets & post-processing.
  function setQualityProfile(profile) {
    qualityProfile = profile;
  }

  // Extension hook for #116 direct forward vs EffectComposer pipeline.
  function render(_dt) {
    renderer.render(scene, camera);
  }

  function resize() {
    camera.aspect = win.innerWidth / win.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(win.innerWidth, win.innerHeight);
  }

  win.addEventListener('resize', resize);

  return {
    scene,
    camera,
    renderer,
    sun,
    hemiLight,
    resetSky,
    resetSunReference,
    updateShadowRig,
    updateAtmosphere,
    setQualityProfile,
    getQualityProfile() {
      return qualityProfile;
    },
    render,
    resize,
    getDrawCalls() {
      return renderer.info.render.calls;
    },
    getHorizonDistance() {
      return scene.fog.far;
    },
  };
}
