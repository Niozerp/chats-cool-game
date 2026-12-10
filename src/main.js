// Render shell: three.js scene, GLB loading, test plain, follow camera.
// All game rules live in the logic layer (src/); this file stays thin.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadAssetIndex } from './assetIndex.js';
import {
  cameraOffsetFor,
  createInputSelector,
  activeBackend as resolveActiveBackend,
  recordInput,
  setControlsSetting,
  loadControlsSetting,
  saveControlsSetting,
} from './input.js';
import { shortestAngle, resolveGunAim } from './aim.js';
import { createTouchState, touchBackend, handbrakeButtonBackend, touchToCommands } from './touchControls.js';
import { aimStickBackend } from './aimStick.js';
import {
  createDesktopState,
  desktopBackend,
  stepDesktopState,
  desktopToCommands,
  intersectGroundPlane,
} from './desktopControls.js';
import { createPlayerState, stepPlayer, clampToBounds, stepVertical } from './player.js';
import {
  BASE_CAR_STATS,
  createCarState,
  stepCar,
  clampCarToBounds,
  nearCar,
  exitPosition,
} from './carModel.js';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats, CAR_GUN_ASSET, CAR_GUN_NOSE_OFFSET, CAR_GUN_HEIGHT } from './carModels.js';
import { reticleWorldPoint, rayTargetHit } from './reticle.js';
import {
  createGunState,
  stepGun,
  tryFire,
  stepProjectiles,
  detectHits,
} from './gun.js';
import { createMenuState, play, leavePlay } from './menus.js';
import { createTestPlain, plainDebugLine, PLAIN_HALF_SIZE } from './testPlain.js';
import { computePixelRatio } from './mobile.js';
import { createSoundEngine } from './audio.js';
import { createCharacterAnimator, findCarWheels, updateCarVisuals } from './animations.js';
import { createParticleSystem } from './effects.js';

const FIXED_DT = 1 / 60;

// The world Play opens (ticket #38): a flat, empty test plain defined in
// src/testPlain.js.
const plain = createTestPlain();

// Menus (ticket #15): the screen machine is pure (src/menus.js); the shell
// renders the DOM overlays and forwards clicks. The sim only steps while
// the test plain is being played.
let menu = createMenuState();
const titleEl = document.getElementById('title-screen');
const leaveEl = document.getElementById('leave-level');

function renderMenu() {
  document.body.dataset.screen = menu.screen;
  titleEl.hidden = menu.screen !== 'title';
  leaveEl.hidden = menu.screen !== 'playing';
}

// Play opens the test plain (ticket #38): the plain is rebuilt and the
// bodies go back to their spawns, On foot.
function playTestPlain() {
  menu = play(menu);
  applyTestPlain();
  renderMenu();
}

document.getElementById('play').addEventListener('click', playTestPlain);
leaveEl.addEventListener('click', () => {
  menu = leavePlay(menu);
  renderMenu();
});

const sfx = createSoundEngine();
const muteBtn = document.getElementById('mute-btn');
if (muteBtn) {
  muteBtn.addEventListener('click', () => {
    const m = sfx.toggleMute();
    muteBtn.textContent = m ? '🔇' : '🔊';
  });
}
addEventListener('pointerdown', () => sfx.unlock(), { once: true });
addEventListener('keydown', () => sfx.unlock(), { once: true });
renderMenu();

// The test plain's palette: daytime sky over grass, as on the puzzle street.
const PLAIN_SKY_COLOR = 0x87ceeb;
const PLAIN_GROUND_COLOR = '#7aa35c';
const PLAIN_FOG_NEAR = 60; // meters from the camera where the haze starts
const PLAIN_FOG_FAR = 140; // meters from the camera where the haze hides everything
// The ground reaches this far past the plain's bounds on every side, so its
// edge is always beyond the fog.
const PLAIN_GROUND_SIZE = (PLAIN_HALF_SIZE + 450) * 2;
const scene = new THREE.Scene();
scene.background = new THREE.Color(PLAIN_SKY_COLOR);
scene.fog = new THREE.Fog(PLAIN_SKY_COLOR, PLAIN_FOG_NEAR, PLAIN_FOG_FAR);


const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(computePixelRatio(devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

// Daytime lighting: sun + soft sky fill. Shadow budget (ticket #6): one
// directional light with a 1024px map in a tight 90 m box - the cheapest
// shadow setup that still reads at street scale.
const sun = new THREE.DirectionalLight(0xfff2d0, 2.2);
// Where the sun sits relative to the point it lights. Fixed, so the shadow
// camera keeps one orientation and the texel snapping below holds.
const SUN_OFFSET = new THREE.Vector3(30, 50, 20);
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
scene.add(sun.target); // the shadow rig below moves it every frame
scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0));

// The shadow box is only 90 m wide, so it follows the active body. Left at
// the origin it would stop casting shadows 45 m into the plain. The point
// it lights snaps to whole shadow-map texels along the shadow camera's own
// axes, so the box's edges hold still in the world while the body moves
// instead of crawling across the ground.
const SHADOW_TEXEL_SIZE = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
const shadowRight = new THREE.Vector3();
const shadowUp = new THREE.Vector3();
{
  sun.target.position.set(0, 0, 0);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  shadowRight.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 0);
  shadowUp.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 1);
}
function updateShadowRig(focus) {
  const target = sun.target.position.set(focus.x, 0, focus.z);
  const right = target.dot(shadowRight);
  const up = target.dot(shadowUp);
  const snapRight = Math.round(right / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE - right;
  const snapUp = Math.round(up / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE - up;
  target.addScaledVector(shadowRight, snapRight).addScaledVector(shadowUp, snapUp);
  sun.position.copy(target).add(SUN_OFFSET);
}

// Environment (ticket #9): a gradient sky-to-ground equirect baked through
// PMREM gives every standard material real ambient/sky response, so lit vs
// shaded sides differ even where the sun misses. This is an ambient source
// only - the visible background stays the flat sky color below.
{
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#87ceeb'); // zenith - matches the sky color
  grad.addColorStop(0.5, '#e8f2f8'); // horizon haze
  grad.addColorStop(0.55, '#6f8f56'); // ground bounce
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

// Procedural material textures for color-only GLB materials (such as racing-kit
// road/grass/grey/red/bark/_defaultMat) and energy rings so every asset in the
// scene has a real surface texture.
const surfaceTexCache = new Map();
function surfaceTexFor(matName, hexColor) {
  const key = `${matName}|${hexColor}`;
  if (surfaceTexCache.has(key)) return surfaceTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const name = (matName || '').toLowerCase();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle luminance-only grain multiplied by material.color so base tint stays exact.
  if (name.includes('road')) {
    // Asphalt aggregate grain + subtle weathered speckles
    ctx.fillStyle = '#d4d6dc';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2600; i++) {
      const v = 165 + ((i * 73) % 70);
      ctx.fillStyle = `rgb(${v},${v},${v + 4})`;
      ctx.fillRect((i * 37) % 128, (i * 59) % 128, 2, 2);
    }
  } else if (name.includes('grass')) {
    for (let i = 0; i < 1800; i++) {
      const v = 215 + ((i * 53) % 40);
      ctx.fillStyle = `rgb(${v - 8},${v},${v - 10})`;
      ctx.fillRect((i * 29) % 128, (i * 47) % 128, 2, 3);
    }
  } else if (name.includes('bark') || name.includes('wood')) {
    for (let x = 0; x < 128; x += 4) {
      const v = 215 + ((x * 19) % 35);
      ctx.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
      ctx.fillRect(x, 0, 4, 128);
    }
  } else {
    // Matte concrete / painted surface micro-grain
    for (let i = 0; i < 1400; i++) {
      const v = 228 + ((i * 41) % 27);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect((i * 31) % 128, (i * 67) % 128, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  surfaceTexCache.set(key, tex);
  return tex;
}

// Kenney kits ship flat colormap materials; the character kit in particular
// is marked unlit (KHR_materials_unlit), which GLTFLoader renders as
// MeshBasicMaterial - it ignored the sun entirely and read as flat (ticket
// #9). Convert those to standard materials sharing the same colormap, and
// assign procedural surface textures to color-only materials (racing-kit).
function repairMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const m = o.material;
    const fallbackMap = m.map ?? surfaceTexFor(m.name, m.color ? m.color.getHexString() : 'ffffff');
    if (m.isMeshBasicMaterial || m.isMeshUnlitMaterial) {
      o.material = new THREE.MeshStandardMaterial({
        name: m.name,
        map: fallbackMap,
        color: m.color.clone(),
        roughness: 1,
        metalness: 0,
        side: m.side,
      });
    } else {
      if (!m.map) m.map = fallbackMap;
      m.roughness = 1;
      m.metalness = 0;
      m.needsUpdate = true;
    }
  });
}

// Ground detail (ticket #9): procedural noise texture cached per ground
// color and tile count. `tiles` is how many times the texture repeats across
// the ground it is mapped on, so the detail stays the same size whatever
// the ground's extent.
const groundTexCache = new Map();
function groundTexFor(hexColor, tiles = 48) {
  const key = `${hexColor}|${tiles}`;
  if (groundTexCache.has(key)) return groundTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, 128, 128);
  const base = new THREE.Color(hexColor);
  const r0 = Math.round(base.r * 255);
  const g0 = Math.round(base.g * 255);
  const b0 = Math.round(base.b * 255);
  for (let i = 0; i < 2400; i++) {
    const d = Math.floor((Math.random() - 0.5) * 34);
    const r = Math.max(0, Math.min(255, r0 + d));
    const g = Math.max(0, Math.min(255, g0 + d));
    const b = Math.max(0, Math.min(255, b0 + d));
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.28)`;
    const rad = 1 + Math.random() * 2.5;
    ctx.beginPath();
    ctx.arc(Math.random() * 128, Math.random() * 128, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(tiles, tiles);
  tex.colorSpace = THREE.SRGBColorSpace;
  groundTexCache.set(key, tex);
  return tex;
}
// The test plain's ground: one flat plane, sized by PLAIN_GROUND_SIZE above.
// The texture keeps the puzzle street's density (48 tiles across 320 m).
const PLAIN_GROUND_TILES = PLAIN_GROUND_SIZE / (320 / 48);
const groundMat = new THREE.MeshStandardMaterial({
  map: groundTexFor(PLAIN_GROUND_COLOR, PLAIN_GROUND_TILES),
  roughness: 1,
  metalness: 0,
});
const ground = new THREE.Mesh(new THREE.PlaneGeometry(PLAIN_GROUND_SIZE, PLAIN_GROUND_SIZE), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);


// Input backends (ADR-0005, tickets #40/#41): Touch and Desktop own separate
// state objects and map into shared game commands. No input state is shared.
const desktopState = createDesktopState();
const touchState = createTouchState();
const inputSelector = createInputSelector({
  initialCoarse: matchMedia('(pointer: coarse)').matches,
  setting: loadControlsSetting(),
});
let activeBackend = resolveActiveBackend(inputSelector);
const controlsOptionEls = Array.from(document.querySelectorAll('[data-controls-mode]'));

function syncBackendUi() {
  activeBackend = resolveActiveBackend(inputSelector);
  document.body.dataset.inputBackend = activeBackend;
  document.body.dataset.controlsSetting = inputSelector.setting;
  for (const btn of controlsOptionEls) {
    const selected = btn.dataset.controlsMode === inputSelector.setting;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-pressed', String(selected));
  }
}
function onInputActivity(kind) {
  recordInput(inputSelector, kind);
  syncBackendUi();
}
function applyControlsSetting(mode) {
  setControlsSetting(inputSelector, mode);
  saveControlsSetting(inputSelector.setting);
  syncBackendUi();
}
// In Auto mode, mouse clicks on touch controls belong to Desktop (switching
// backends cleanly without mutating touchState); forced Touch accepts mouse.
function acceptTouchPointer(e) {
  return !e.pointerType || e.pointerType !== 'mouse' || inputSelector.setting === 'touch';
}
syncBackendUi();

for (const btn of controlsOptionEls) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  btn.addEventListener('click', () => applyControlsSetting(btn.dataset.controlsMode));
}
// Allow touch on the viewport to switch back to Touch even while Desktop hides touch overlays.
addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') onInputActivity('touch');
});

desktopBackend(desktopState, renderer.domElement, globalThis, {
  onActivity: () => onInputActivity('desktop'),
});
const stickEl = document.getElementById('stick');
if (stickEl) {
  touchBackend(touchState, stickEl, globalThis, {
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
  });
}
const driftEl = document.getElementById('drift');
if (driftEl) {
  handbrakeButtonBackend(touchState, driftEl, globalThis, {
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
    onChange: (active) => driftEl.classList.toggle('active', active),
  });
}

const aimRaycaster = new THREE.Raycaster();
const aimNdc = new THREE.Vector2();
function updateDesktopAimPoint() {
  if (!desktopState.cursorMoved) return;
  aimNdc.set(desktopState.cursorNdcX, desktopState.cursorNdcY);
  aimRaycaster.setFromCamera(aimNdc, camera);
  desktopState.aimPoint = intersectGroundPlane(aimRaycaster.ray.origin, aimRaycaster.ray.direction, 0);
}

// Per-backend adapter table so frame() reads shared commands instead of
// branching on activeBackend and mutating backend state directly.
const inputBackends = {
  desktop: {
    preFrame: updateDesktopAimPoint,
    step: (dt) => stepDesktopState(desktopState, dt),
    commands: () => desktopToCommands(desktopState),
    clearAction: () => { desktopState.action = false; },
    clearJump: () => {},
    followHeadingOnFoot: false,
    showActionButton: false,
  },
  touch: {
    preFrame: () => {},
    step: () => {},
    commands: () => touchToCommands(touchState),
    clearAction: () => { touchState.action = false; },
    clearJump: () => { touchState.jump = false; },
    followHeadingOnFoot: true,
    showActionButton: true,
  },
};

// Spawns come from the plain's definition (src/testPlain.js), not hardcoded
// numbers.
const player = createPlayerState(plain.playerSpawn.x, plain.playerSpawn.z, 0);
let playerObj = null;
let viewYaw = 0;

// The Car waits a short walk ahead of the player, who starts On foot.
const car = createCarState(plain.carSpawn.x, plain.carSpawn.z, 0);
let carObj = null;
let driving = false;
// The plain always runs the Starter Car.
const carStats = BASE_CAR_STATS;
const actionEl = document.getElementById('action');
actionEl.addEventListener('pointerdown', (e) => {
  if (!acceptTouchPointer(e)) return;
  e.preventDefault();
  if (e.pointerType === 'mouse') e.stopPropagation();
  onInputActivity('touch');
  touchState.action = true;
});
const jumpEl = document.getElementById('jump');
if (jumpEl) {
  jumpEl.addEventListener('pointerdown', (e) => {
    if (!acceptTouchPointer(e)) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') e.stopPropagation();
    onInputActivity('touch');
    touchState.jump = true;
  });
}
const stickKnobEl = document.getElementById('stick-knob');
const particles = createParticleSystem(scene);

// Aim stick (ticket #33): floating twin-stick on the right half; it fires
// past the deadzone, so the old fire button is gone on touch. Base + knob
// visuals appear where the thumb lands.
const aimZoneEl = document.getElementById('aim-zone');
const aimBaseEl = document.getElementById('aim-base');
const aimKnobEl = document.getElementById('aim-knob');
if (aimZoneEl) {
  aimStickBackend(touchState, aimZoneEl, globalThis, {
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
    onPlace(x, y) {
      if (aimBaseEl) {
        aimBaseEl.style.left = `${x - 62}px`;
        aimBaseEl.style.top = `${y - 62}px`;
        aimBaseEl.style.display = 'block';
      }
      if (aimKnobEl) aimKnobEl.style.transform = 'translate(0px, 0px)';
    },
    onMove(dx, dy) {
      if (aimKnobEl) aimKnobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    },
    onEnd() {
      if (aimBaseEl) aimBaseEl.style.display = 'none';
    },
  });
}

// The always-live gun (ticket #4).
const gun = createGunState();
const shots = [];
const shotMeshes = new Map(); // projectile -> bolt mesh
// Placeholder targets on the plain until Zombies exist (ticket #41).
let liveTargets = plain.targets;
const targetGroup = new THREE.Group();
{
  const postGeo = new THREE.CylinderGeometry(0.45, 0.55, 1.5, 10);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.85, metalness: 0 });
  const capGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.22, 10);
  const capMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85, metalness: 0 });
  for (const t of plain.targets) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(t.x, 0.75, t.z);
    post.castShadow = false;
    post.receiveShadow = true;
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.set(t.x, 1.6, t.z);
    cap.castShadow = false;
    targetGroup.add(post, cap);
  }
}
scene.add(targetGroup);
const reticleEl = document.getElementById('reticle');
// Blaster bolt (ticket #28): an elongated energy bolt aligned along its
// travel direction, sized to read as a blaster shot at mobile scale. One
// shared geometry + material for every bolt in flight (no per-shot alloc).
// Geometry is pre-rotated so its long axis runs along +z, matching the
// shot direction convention (dx = sin(yaw), dz = cos(yaw)).
const boltGeo = new THREE.CapsuleGeometry(0.055, 0.3, 4, 8);
boltGeo.rotateX(Math.PI / 2);
const boltMat = new THREE.MeshBasicMaterial({ color: 0x7dff5a });
// Muzzle origin (ticket #28): on-foot bolts leave the blaster's barrel tip,
// not the player's body center. Computed analytically from the player pose
// and the measured blaster layout (ticket #18): pivot at local (0.22, 0.9,
// 0.28), muzzle flash at pivot-local +z 0.45 (just past the measured +z
// 0.43 barrel tip) - so the flash sits at (0.22, 0.9, 0.73) in player
// space. Rotation is the
// standard three.js y-rotation matching playerObj.rotation.y = heading.
// Logic (aim, hit detection, ammo, cooldown) is untouched - this only moves
// the 2D spawn point.
const MUZZLE_LOCAL_X = 0.22;
const MUZZLE_LOCAL_Z = 0.73;
const MUZZLE_HEIGHT = 0.9;
function muzzleOrigin() {
  const c = Math.cos(player.heading);
  const s = Math.sin(player.heading);
  return {
    x: player.x + MUZZLE_LOCAL_X * c + MUZZLE_LOCAL_Z * s,
    z: player.z - MUZZLE_LOCAL_X * s + MUZZLE_LOCAL_Z * c,
  };
}

// The plain's whole HUD: one small debug line (ticket #38).
const debugLineEl = document.getElementById('debug-line');

function updateHud() {
  if (!debugLineEl) return;
  debugLineEl.textContent = plainDebugLine({
    driving,
    x: driving ? car.x : player.x,
    z: driving ? car.z : player.z,
    speed: driving ? Math.hypot(car.vx, car.vz) : 0,
  });
}

const loader = new GLTFLoader();
const assets = await loadAssetIndex();

// Shared asset-load helper (spec #7 review fix): resolve once, load, hand
// the caller the scene AND the manifest scale - call sites never double-
// resolve a name or apply scale by hand.
function loadScaled(name, onDone, errorLabel) {
  const { path, scale } = assets.resolve(name);
  loader.load(
    path,
    (gltf) => onDone(gltf, scale),
    undefined,
    (err) => console.error(errorLabel ?? `failed to load ${name}:`, err)
  );
}

// Put both bodies back on given spawns: the player On foot, the Car
// stationary, the camera behind the player.
function placeBodiesAtSpawns(playerSpawn, carSpawn) {
  player.x = playerSpawn.x;
  player.z = playerSpawn.z;
  player.heading = 0;
  car.x = carSpawn.x;
  car.z = carSpawn.z;
  car.heading = 0;
  car.vx = 0;
  car.vz = 0;
  driving = false;
  viewYaw = 0;
}

// Build (or rebuild) the flat, empty test plain (ticket #38). Nothing is
// placed on it: the ground and sky are the whole world. The bodies go back
// to their spawns, On foot.
function applyTestPlain() {
  scene.background = new THREE.Color(PLAIN_SKY_COLOR);
  scene.fog = new THREE.Fog(PLAIN_SKY_COLOR, PLAIN_FOG_NEAR, PLAIN_FOG_FAR);
  groundMat.map = groundTexFor(PLAIN_GROUND_COLOR, PLAIN_GROUND_TILES);
  groundMat.needsUpdate = true;
  ground.position.set(0, 0, 0);

  placeBodiesAtSpawns(plain.playerSpawn, plain.carSpawn);
}

// Boot into the test plain (ticket #38).
applyTestPlain();

// Load the player character and keep the handle for the follow camera
let blasterPivot = null; // held blaster (ticket #18), parented once both load
let playerAnimator = null;
let carWheels = { front: [], rear: [] };
loadScaled('character-a', (gltf, scale) => {
  playerObj = gltf.scene;
  // 1.8m human reference comes from the manifest (blocky-characters kit).
  playerObj.scale.setScalar(scale);
  repairMaterials(playerObj);
  playerAnimator = createCharacterAnimator(gltf);
  scene.add(playerObj);
  // The blaster may have finished loading first; attach it now if so.
  if (blasterPivot) playerObj.add(blasterPivot);
});

// Held blaster (ticket #18): a Kenney Blaster Kit model parented to the
// on-foot character, oriented with the player heading (it follows the
// character's rotation because it is parented). Firing logic is untouched -
// this only adds a visible muzzle flash and a small recoil kick on shots
// fired on foot. A handful of extra draw calls while on foot (the GLB's
// meshes plus one reused flash sphere), well inside the mobile budget.
let muzzleFlash = null;
let muzzleTimer = 0; // seconds the flash stays visible
let recoilT = 0; // 1 -> 0 recoil kick decay
const MUZZLE_TIME = 0.08;
const RECOIL_TIME = 0.12;
let blasterBaseZ = 0;
loadScaled('blaster-a', (gltf, scale) => {
  blasterPivot = new THREE.Group();
  // Measured bounds (GLB accessor walk): 0.18 x 0.42 x 0.8m at scale 1,
  // barrel tip at +z 0.43, stock at -z 0.37 - the blaster aims along +z,
  // matching the game heading convention (ADR-0001), so no pivot flip
  // (unlike the toy car, whose nose ships along -z).
  blasterPivot.add(gltf.scene);
  blasterPivot.scale.setScalar(scale);
  repairMaterials(blasterPivot);
  // Right hand, slightly forward of the body center.
  blasterPivot.position.set(0.22, 0.9, 0.28);
  blasterBaseZ = blasterPivot.position.z;
  // Muzzle flash: one small additive quad-sphere at the barrel tip, reused
  // every shot (no per-shot allocation).
  muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffee88, transparent: true, opacity: 0.9 })
  );
  muzzleFlash.position.set(0, 0, 0.45); // just past the measured +z barrel tip
  muzzleFlash.visible = false;
  blasterPivot.add(muzzleFlash);
  if (playerObj) playerObj.add(blasterPivot);
}, 'failed to load blaster-a:');

// Load the toy car (ticket #3). Every archetype body (ticket #31) preloads
// into a cache; applyCarModel swaps the visible body when the earned
// archetype changes. carObj carries pose and the shared kit scale; every
// body child sits at scale 1 inside it, so mixed kits stay consistent.
const carModelCache = new Map(); // asset name -> body scene
let carBody = null; // current body child of carObj
let pendingCarModel = null; // desired name while its GLB is still loading

function cacheCarModel(name, gltf) {
  gltf.scene.rotation.y = Math.PI; // kit nose ships along -z; flip to +z
  gltf.scene.userData.assetName = name;
  repairMaterials(gltf.scene);
  carModelCache.set(name, gltf.scene);
  if (pendingCarModel === name) {
    pendingCarModel = null;
    mountCarModel(name);
  }
}

function mountCarModel(name) {
  const body = carModelCache.get(name);
  if (!body || !carObj) return;
  if (carBody) carObj.remove(carBody);
  carBody = body;
  carObj.add(carBody);
  carWheels = findCarWheels(carBody);
}

function applyCarModel() {
  const name = carModelAssetForStats(carStats);
  if (!carObj || carBody?.userData.assetName === name) return;
  if (carModelCache.has(name)) {
    mountCarModel(name);
    return;
  }
  pendingCarModel = name;
  loadScaled(name, (gltf) => cacheCarModel(name, gltf), `failed to load ${name}:`);
}

loadScaled(CAR_MODEL_BY_ARCHETYPE.base, (gltf) => {
  carObj = new THREE.Group();
  const { scale } = assets.resolve(CAR_MODEL_BY_ARCHETYPE.base);
  carObj.scale.setScalar(scale);
  cacheCarModel(CAR_MODEL_BY_ARCHETYPE.base, gltf);
  scene.add(carObj);
  mountCarModel(CAR_MODEL_BY_ARCHETYPE.base);
  if (carStats.archetype !== null) applyCarModel();
}, 'failed to load vehicle-suv:');
for (const name of Object.values(CAR_MODEL_BY_ARCHETYPE)) {
  if (name === CAR_MODEL_BY_ARCHETYPE.base) continue;
  loadScaled(name, (gltf) => cacheCarModel(name, gltf), `failed to load ${name}:`);
}

// Car-mounted blaster (ticket #32): a Blaster Kit model at the car's nose,
// aimed along the car's gun direction. It lives in scene space (meters) and
// follows the car pose each frame - the blaster kit's manifest scale is not
// the toy-car kit's, so it must not parent inside carObj. The blaster aims
// along +z like every Blaster Kit model (measured on blaster-a, ticket #18),
// matching the game heading convention, so no pivot flip. This is the visible
// muzzle only; car shots keep the body-pose origin. The arc offset is owned
// by the dual-stick ticket (#33) and stays 0 until then.
let carGunGroup = null;
let carGunYawOffset = 0; // radians relative to car.heading (full 360 deg)
loadScaled(CAR_GUN_ASSET, (gltf, scale) => {
  carGunGroup = new THREE.Group();
  gltf.scene.scale.setScalar(scale * 1.6); // 1.6x: read at toy-car proportions
  repairMaterials(gltf.scene);
  carGunGroup.add(gltf.scene);
  carGunGroup.visible = false; // until the first pose update
  scene.add(carGunGroup);
}, 'failed to load blaster-l:');

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Fixed-timestep simulation, render at whatever rate the display gives
let acc = 0;
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  let elapsed = (now - last) / 1000;
  last = now;
  if (elapsed > 0.25) elapsed = 0.25; // tab-back guard
  acc += elapsed;
  // The sim only runs while the test plain is being played; menu screens
  // freeze the world.
  if (menu.screen !== 'playing') acc = 0;
  const backend = inputBackends[activeBackend];
  backend.preFrame();
  while (acc >= FIXED_DT) {
    backend.step(FIXED_DT);
    const cmd = backend.commands();

    if (driving) {
      stepCar(car, cmd.drive, FIXED_DT, carStats);
      clampCarToBounds(car, plain.bounds);
    } else {
      stepPlayer(player, cmd.walk, FIXED_DT, viewYaw);
      clampToBounds(player, plain.bounds);
      const jumpNow = cmd.jump;
      backend.clearJump();
      stepVertical(player, FIXED_DT, { jumpPressed: jumpNow });
      if (player.justLaunched) sfx.jump();
      if (player.justLanded) sfx.land();
    }
    const body = driving ? car : player;

    stepGun(gun, FIXED_DT);
    const muzzle = driving ? body : muzzleOrigin();
    const aim = resolveGunAim(cmd, body, muzzle, liveTargets, viewYaw);
    if (!driving && aim.source !== 'heading') {
      player.heading = aim.targetPoint
        ? Math.atan2(aim.targetPoint.x - player.x, aim.targetPoint.z - player.z)
        : aim.yaw;
    }
    carGunYawOffset = driving ? aim.turretYawOffset : 0;
    if (aim.fire) {
      const shot = tryFire(gun, muzzle.x, muzzle.z, Math.sin(aim.yaw), Math.cos(aim.yaw));
      if (shot) {
        shots.push(shot);
        sfx.shoot();
        // Held-blaster cue (ticket #18): flash + recoil on on-foot shots only.
        if (!driving) {
          muzzleTimer = MUZZLE_TIME;
          recoilT = 1;
        }
      }
    }
    stepProjectiles(shots, FIXED_DT);
    if (shots.length > 0 && liveTargets.length > 0) {
      const { hits, remaining } = detectHits(shots, liveTargets);
      if (hits.length > 0) {
        shots.length = 0;
        shots.push(...remaining);
        for (const hit of hits) {
          particles.spawnSmoke(hit.x, MUZZLE_HEIGHT, hit.z);
          sfx.hit();
        }
      }
    }

    // Enter/exit (one-shot action edge)
    if (cmd.action) {
      backend.clearAction();
      if (driving) {
        driving = false;
        const spot = exitPosition(car);
        player.x = spot.x;
        player.z = spot.z;
        clampToBounds(player, plain.bounds);
        player.heading = car.heading;
      } else if (nearCar(player, car)) {
        driving = true;
      }
    }
    acc -= FIXED_DT;
  }

  const frameCmd = backend.commands();

  // Contextual enter/exit button: visible on Touch when it can do something.
  actionEl.style.display = backend.showActionButton && (driving || nearCar(player, car)) ? 'block' : 'none';
  actionEl.textContent = driving ? 'Exit' : 'Enter';

  if (playerObj) {
    playerObj.visible = !driving;
    playerObj.position.set(player.x, player.y ?? 0, player.z);
    playerObj.rotation.y = player.heading;
  }
  if (playerAnimator) {
    const moveMag = Math.hypot(frameCmd.walk.moveX, frameCmd.walk.moveZ);
    if (driving) {
      playerAnimator.play('drive');
    } else if (muzzleTimer > 0) {
      playerAnimator.play('holding-right-shoot', { speed: 1.3 });
    } else if (moveMag > 0.75) {
      playerAnimator.play('sprint', { speed: 1.1 });
    } else if (moveMag > 0.1) {
      playerAnimator.play('walk', { speed: 1.0 });
    } else {
      playerAnimator.play('idle');
    }
    playerAnimator.update(elapsed);
  }
  if (stickKnobEl) {
    stickKnobEl.style.transform = `translate(${touchState.moveX * 36}px, ${-touchState.moveZ * 36}px)`;
  }
  if (driftEl) driftEl.style.display = driving ? 'block' : 'none';
  if (jumpEl) jumpEl.style.display = driving ? 'none' : 'block';
  // Held-blaster cue decay (ticket #18): flash window and recoil ease-back,
  // scaled by frame elapsed time so the timing is display-rate independent.
  if (muzzleTimer > 0) muzzleTimer = Math.max(0, muzzleTimer - elapsed);
  if (recoilT > 0) recoilT = Math.max(0, recoilT - elapsed / RECOIL_TIME);
  if (muzzleFlash) {
    muzzleFlash.visible = muzzleTimer > 0;
    // Shrink as the flash dies out (fraction of flash time remaining).
    muzzleFlash.scale.setScalar(0.5 + (muzzleTimer / MUZZLE_TIME) * 0.8);
  }
  if (blasterPivot) blasterPivot.position.z = blasterBaseZ - recoilT * 0.08;
  if (carObj) {
    carObj.position.set(car.x, car.y ?? 0, car.z);
    carObj.rotation.y = car.heading;
    updateCarVisuals(carObj, carWheels, car, frameCmd.drive, elapsed);
    if (driving && car.drifting && Math.random() < 0.45) {
      particles.spawnSmoke(car.x, car.y ?? 0, car.z);
    }
  }
  // Car gun follows the nose; yaw = heading + arc offset.
  if (carGunGroup) {
    const cs = Math.sin(car.heading);
    const cc = Math.cos(car.heading);
    carGunGroup.position.set(car.x + CAR_GUN_NOSE_OFFSET * cs, (car.y ?? 0) + CAR_GUN_HEIGHT, car.z + CAR_GUN_NOSE_OFFSET * cc);
    carGunGroup.rotation.y = car.heading + carGunYawOffset;
    carGunGroup.visible = true;
  }
  particles.update(elapsed);

  // Follow camera: behind and above, looking at the active body. Height and
  // distance come from the active Input backend and body state (ADR-0005).
  const focus = driving ? car : player;
  if (driving || backend.followHeadingOnFoot) {
    viewYaw += shortestAngle(viewYaw, focus.heading) * Math.min(1, elapsed * 4);
  }
  const { dist: camDist, height: camHeight } = cameraOffsetFor(activeBackend, driving);
  const focusY = focus.y ?? 0;
  camera.position.set(
    focus.x - Math.sin(viewYaw) * camDist,
    camHeight + focusY * 0.65,
    focus.z - Math.cos(viewYaw) * camDist
  );
  camera.lookAt(focus.x, 1 + focusY * 0.5, focus.z);
  camera.updateMatrixWorld();
  backend.preFrame();

  // Reticle: shares resolveAim with the sim loop so Desktop and Touch stay in sync.
  if (reticleEl) {
    const showReticle = menu.screen === 'playing' && gun.reloadTimer === 0;
    if (showReticle) {
      const rBody = driving ? car : player;
      const rOrigin = driving ? car : muzzleOrigin();
      const rAim = resolveGunAim(backend.commands(), rBody, rOrigin, liveTargets, viewYaw);
      let rPt;
      if (rAim.targetPoint) {
        rPt = new THREE.Vector3(rAim.targetPoint.x, rAim.source === 'cursor' ? 0 : MUZZLE_HEIGHT, rAim.targetPoint.z);
      } else {
        const pt = reticleWorldPoint(rOrigin, rAim.yaw);
        rPt = new THREE.Vector3(pt.x, MUZZLE_HEIGHT, pt.z);
      }
      const v = rPt.project(camera);
      if (v.z < 1) {
        reticleEl.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
        reticleEl.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
        reticleEl.style.display = 'block';
        reticleEl.classList.toggle('hot', rayTargetHit(rOrigin, rAim.yaw, liveTargets));
      } else {
        reticleEl.style.display = 'none';
      }
    } else {
      reticleEl.style.display = 'none';
    }
  }

  // Projectile meshes mirror the logic-layer list (ticket #4)
  for (const [shot, mesh] of shotMeshes) {
    if (!shots.includes(shot)) {
      scene.remove(mesh);
      shotMeshes.delete(shot);
    }
  }
  for (const shot of shots) {
    let mesh = shotMeshes.get(shot);
    if (!mesh) {
      mesh = new THREE.Mesh(boltGeo, boltMat);
      scene.add(mesh);
      shotMeshes.set(shot, mesh);
    }
    mesh.position.set(shot.x, MUZZLE_HEIGHT, shot.z);
    // Long axis along the travel direction (geometry pre-rotated to +z).
    mesh.rotation.y = Math.atan2(shot.dx, shot.dz);
  }

  updateHud();

  updateShadowRig(focus);
  renderer.render(scene, camera);
}

// Debug handle for tests / console poking; not used by game logic.
window.__game = {
  player,
  car,
  gun,
  shots,
  desktopState,
  touchState,
  camera,
  get screen() { return menu.screen; },
  get menu() { return menu; },
  get driving() { return driving; },
  get bounds() { return plain.bounds; },
  get activeBackend() { return activeBackend; },
  get controlsSetting() { return inputSelector.setting; },
  setControlsSetting: applyControlsSetting,
  get targets() { return liveTargets; },
  get carGunYawOffset() { return carGunYawOffset; },
  get viewYaw() { return viewYaw; },
  get drawCalls() { return renderer.info.render.calls; },
  scene,
};
requestAnimationFrame(frame);
