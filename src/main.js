// Render shell: three.js scene, GLB loading, street layout, follow camera.
// All game rules live in the logic layer (src/); this file stays thin.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadAssetIndex } from './assetIndex.js';
import { createInputState, keyboardBackend } from './input.js';
import { touchBackend } from './touchControls.js';
import { aimStickBackend } from './aimStick.js';
import { desktopBackend } from './desktopControls.js';
import { createPlayerState, stepPlayer, clampToBounds } from './player.js';
import {
  createCarState,
  stepCar,
  clampCarToBounds,
  nearCar,
  exitPosition,
  carStatsForOwned,
} from './carModel.js';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats, CAR_GUN_ASSET, CAR_GUN_NOSE_OFFSET, CAR_GUN_HEIGHT, clampGunArc } from './carModels.js';
import { reticleWorldPoint, rayTargetHit } from './reticle.js';
import {
  createGunState,
  stepGun,
  tryFire,
  stepProjectiles,
  detectHits,
} from './gun.js';
import {
  createPuzzleState,
  registerHit,
  applyGate,
} from './puzzle.js';
import {
  levelAreas,
  recordLevelFinished,
  serializeProgress,
  deserializeProgress,
  serializeWorld,
  deserializeWorld,
  advanceWorld,
  respawnAfterFailure,
  respawnSpawn,
  applyGateReward,
  knownLevels,
  levelById,
  continuationLevelId,
} from './levels.js';
import { createChainState, solveGate, isGateOpen, nextGateIndex } from './levelChains.js';
import { createMenuState, play, leavePlay, startLevel, completeLevel } from './menus.js';
import { createTestPlain, plainDebugLine, PLAIN_HALF_SIZE } from './testPlain.js';
import { computePixelRatio } from './mobile.js';
import { groupForMerge } from './staticBatch.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roadTilesForLayout } from './levelLayouts.js';
import { stepVertical } from './ramps.js';
import { storyForLevel } from './story.js';
import {
  createRichPuzzleState,
  stepRichPuzzle,
  hitPuzzleNode,
  breakPuzzleCrate,
  updateRichPuzzlePosition,
  richObjectiveText,
} from './puzzleTypes.js';
import { createSoundEngine } from './audio.js';
import { createCharacterAnimator, findCarWheels, updateCarVisuals, makeLabelSprite } from './animations.js';
import { createParticleSystem } from './effects.js';
import {
  STATS_STORAGE_KEY,
  createRunStats,
  serializeStats,
  deserializeStats,
  stepLevelTimer,
  recordShotFired,
  recordShotHit,
  isOnRoad,
  hitStaticProp,
  stepDrivingStats,
  recordLevelCompletion,
} from './stats.js';

const FIXED_DT = 1 / 60;

// The world Play opens (ticket #38): a flat, empty test plain defined in
// src/testPlain.js. The puzzle game's Level path (applyLevel and the
// Level-only blocks in the frame loop) stays in this file until ticket #39
// deletes the puzzle chain, but nothing starts a Level any more. While the
// plain is up `level` is null and the per-Area lists are empty, so those
// blocks are skipped or run over nothing.
const plain = createTestPlain();
let level = null; // the puzzle Level being played, when one is
let areas = []; // a Level's Areas: a chain Level's Spine plus optional Side Area
let areaConfig = null; // a Level's first Area config, where its boot spawns come from
let bounds = plain.bounds;
let boundsList = [bounds]; // per-Area playable bounds, same order as `areas`
let targetsList = []; // per-Area shootable targets
const PROGRESS_KEY = 'chat-cool-game-progress-v1';
let progress = deserializeProgress(localStorage.getItem(PROGRESS_KEY) ?? '');

// World persistence (ticket #25): Seed plus owned Cars plus solved Gates -
// the whole world (seed + continuation position) survives a reload and
// replays deterministically. The chain is generated on demand from the
// persisted seed; no eager level list exists.
const WORLD_KEY = 'chat-cool-game-world-v1';
let world = deserializeWorld(localStorage.getItem(WORLD_KEY) ?? '');

function saveWorld() {
  localStorage.setItem(WORLD_KEY, serializeWorld(world));
}

// The chain index of the level currently being played (0 = hand tutorial,
// >= 1 = generated), so completion can advance the world position.
let currentLevelIndex = 0;

function levelsList() {
  // The record/list functions need the current level present even when the
  // world has not advanced past it yet, plus the next chain step, so a
  // finished Level always has a successor to continue with.
  const known = knownLevels(world);
  const next = levelById(world, continuationLevelId(world, progress));
  const list = next && !known.some((l) => l.id === next.id) ? [...known, next] : known;
  return list.some((l) => l.id === level.id) ? list : [...list, level];
}

function saveProgress() {
  localStorage.setItem(PROGRESS_KEY, serializeProgress(progress));
}

// Player performance stats for the puzzle Levels (speed, accuracy, driving
// score), persisted in localStorage. Only the retained Level path records
// or saves them; nothing on the test plain does, so every stats call in the
// frame loop sits behind an `if (level)` check.
let stats = deserializeStats(localStorage.getItem(STATS_STORAGE_KEY) ?? '');
let runStats = createRunStats();

function saveStats() {
  localStorage.setItem(STATS_STORAGE_KEY, serializeStats(stats));
}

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

// Retired puzzle Level path (ADR-0003). Starting a Level by id has been
// unreachable since Play opened the test plain (ticket #38). It stays, with
// applyLevel and the Level-only blocks in the frame loop, until ticket #39
// deletes the puzzle chain.
function startLevelById(levelId) {
  // Generated levels are looked up (and generated) on demand from the
  // persisted world seed (ticket #25); hand levels come from HAND_LEVELS.
  const next = levelById(world, levelId);
  if (!next) return; // grid entries are derived from the world, so unknown ids never come from UI
  menu = startLevel(menu, levelId);
  level = next;
  currentLevelIndex = levelId === 'level-1' ? 0 : Number(levelId.slice('level-'.length)) - 1;
  applyLevel(next);
  renderMenu();
}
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

// Per-Level world content (ticket #16): everything a Level defines lives in
// this group so switching Levels clears it wholesale.
const worldGroup = new THREE.Group();
scene.add(worldGroup);
let levelGen = 0; // generation counter; stale async loads are dropped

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

const ringEnergyTex = (() => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#dddddd';
  for (let i = 0; i < 128; i += 16) {
    ctx.fillRect(i, 0, 8, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();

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

// Procedural textures for gates and stunt ramps so no world geometry is untextured.
const gateTex = (() => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffbb00';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#332200';
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i - 112, 128);
    ctx.lineTo(i - 128, 128);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
const rampTex = (() => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#444850';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ffaa22';
  ctx.fillRect(0, 0, 14, 128);
  ctx.fillRect(114, 0, 14, 128);
  ctx.strokeStyle = '#ffdd33';
  ctx.lineWidth = 10;
  for (const y of [28, 68, 108]) {
    ctx.beginPath();
    ctx.moveTo(28, y + 14);
    ctx.lineTo(64, y - 14);
    ctx.lineTo(100, y + 14);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
const rampMat = new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.75, metalness: 0.05 });

// Input: both backends write one shared state
const input = createInputState();
keyboardBackend(input);
const stickEl = document.getElementById('stick');
if (stickEl) touchBackend(input, stickEl);

// Desktop pointer-lock backend (ticket #10): writes aim deltas and mouse
// fire into the same shared state. Click the canvas to lock, Esc releases;
// WASD/Space come from the keyboard backend above.
const desktop = desktopBackend(input, renderer.domElement);
const AIM_SENS = 0.0025; // radians per pixel of mouse travel

// Spawns come from the plain's definition (src/testPlain.js), not hardcoded
// numbers.
const player = createPlayerState(plain.playerSpawn.x, plain.playerSpawn.z, 0);
let playerObj = null;
let viewYaw = 0;

// The Car waits a short walk ahead of the player, who starts On foot.
const car = createCarState(plain.carSpawn.x, plain.carSpawn.z, 0);
let carObj = null;
let driving = false;
// The plain always runs the Starter Car. Earned-Car progression (ticket #23)
// belongs to the retired Level path (finishCurrentLevel below) and never
// applies here.
let ownedCars = 0;
let carStats = carStatsForOwned(0);
const actionEl = document.getElementById('action');
actionEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  input.action = true;
});
const jumpEl = document.getElementById('jump');
if (jumpEl) {
  jumpEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    input.jump = true;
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
  aimStickBackend(input, aimZoneEl, globalThis, {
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

// The always-live gun (ticket #4). Pose comes from the active body: on foot
// the player heading, from the car the car heading (drift angle shapes shots).
const gun = createGunState();
const shots = [];
const shotMeshes = new Map(); // projectile -> bolt mesh
// Touch aim state (ticket #33): last absolute aim yaw and whether the aim
// stick has ever been used (touch devices only).
let touchAimYaw = 0;
let touchAimSeen = false;
// Live shootable targets for the reticle highlight preview (ticket #33).
let liveTargets = [];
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
const targetObjs = new Map(); // layout target -> { obj, respawnAt }

// Gate puzzles (ticket #5/#20): logic lives in puzzle.js/levelChains.js,
// the shell only renders the color-coded pieces and reports hits into the
// per-Area puzzle states. One puzzle, one gate and one red ring per Area;
// a solved Gate stays open for the rest of the Level (free backtracking).
let puzzles = []; // one per Area, same order as `areas`
let richPuzzles = []; // per Area: rich puzzle state or null
let richVisuals = []; // per Area: { nodes: [{mesh, ring}], crates: [{obj}], jumpRing, pickupObj, dropRing }
let levelRamps = []; // all RampSpec in current level
let npcAnimators = []; // AnimationMixers for story NPCs
let currentStory = storyForLevel(0, world.seed);
let puzzleRings = []; // per Area: { mesh, glow }
let gates = []; // per Area: { group, gate }
let spineCount = 1; // Areas 0..spineCount-1 are the Spine; the rest is bonus
let chainState = createChainState(1); // Spine traversal (levelChains.js)
const gateMat = new THREE.MeshStandardMaterial({ map: gateTex, color: 0xffdd44, emissive: 0xffaa00, emissiveIntensity: 0.45, roughness: 0.6 });
const ringMat = new THREE.MeshStandardMaterial({ map: ringEnergyTex, color: 0xff2222, emissive: 0xff3333, emissiveIntensity: 0.85, roughness: 0.5 });
let levelCompleted = false; // set by finishCurrentLevel on the Level path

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

function loadStaticBatch({ name, placements, gen }) {
  // The manifest's per-kit scale is the only scale source (spec #7): the
  // shell never multiplies scale by hand.
  loadScaled(name, (gltf, scale) => {
    if (gen !== levelGen) return; // a newer Level started while this loaded
    // Collect the prototype's geometry/material pairs with each mesh node's
      // world transform (GLB hierarchies are not always identity), then bake
      // placement * nodeMatrix into cloned geometry and merge per material.
      gltf.scene.updateMatrixWorld(true);
      repairMaterials(gltf.scene);
      const geoByMat = new Map(); // material -> [{geo, nodeMatrix}]
      gltf.scene.traverse((o) => {
        if (o.isMesh) {
          if (!geoByMat.has(o.material)) geoByMat.set(o.material, []);
          geoByMat.get(o.material).push({ geo: o.geometry, nodeMatrix: o.matrixWorld.clone() });
        }
      });
      const group = new THREE.Group();
      // Compute combined X/Z center across all meshes of the prototype so
      // corner-pivoted kit props (e.g. racing-kit barriers/grandstands,
      // holiday-kit fences) land cleanly at their declared (x, z) position.
      let cx = 0;
      let cz = 0;
      if (!name.startsWith('road')) {
        const protoBox = new THREE.Box3();
        for (const protos of geoByMat.values()) {
          for (const { geo, nodeMatrix } of protos) {
            const tmp = geo.clone();
            tmp.applyMatrix4(nodeMatrix);
            tmp.computeBoundingBox();
            if (tmp.boundingBox) protoBox.union(tmp.boundingBox);
            tmp.dispose();
          }
        }
        if (!protoBox.isEmpty()) {
          const c = new THREE.Vector3();
          protoBox.getCenter(c);
          cx = c.x;
          cz = c.z;
        }
      }
      for (const [mat, protos] of geoByMat) {
        // Pre-bake each node's transform once, then clone per placement.
        const protosBaked = protos.map(({ geo, nodeMatrix }) => {
          const g = geo.clone();
          g.applyMatrix4(nodeMatrix);
          if (cx !== 0 || cz !== 0) g.translate(-cx, 0, -cz);
          return g;
        });
        const baked = [];
        for (const p of placements) {
          const m = new THREE.Matrix4().compose(
            new THREE.Vector3(p.x, p.y ?? 0, p.z),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotY ?? 0, 0)),
            new THREE.Vector3((p.scale ?? 1) * scale, (p.scale ?? 1) * scale, (p.scale ?? 1) * scale)
          );
          for (const proto of protosBaked) {
            const g = proto.clone();
            g.applyMatrix4(m);
            baked.push(g);
          }
        }
        const mesh = new THREE.Mesh(mergeGeometries(baked), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      worldGroup.add(group);
  });
}

// The playable bounds of the Area currently containing a position; outside
// every Area, the Area whose bounds are nearest to the position (so a body
// that momentarily overshoots an Area edge is clamped back into it, not
// snapped into some other Area).
function boundsAt(x, z) {
  for (const b of boundsList) {
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return b;
  }
  let best = boundsList[0];
  let bestD = Infinity;
  for (const b of boundsList) {
    const dx = Math.max(b.minX - x, 0, x - b.maxX);
    const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

// Natural 360-degree sculpted terrain enclosure (hedgerows + rolling hills +
// outer mountain/tree ridges) wrapping the level's exact footprint so players
// never see empty flat ground stretching into infinity.
function buildPerimeterEnclosure(bList, biome) {
  const minX = Math.min(...bList.map((b) => b.minX));
  const maxX = Math.max(...bList.map((b) => b.maxX));
  const minZ = Math.min(...bList.map((b) => b.minZ));
  const maxZ = Math.max(...bList.map((b) => b.maxZ));
  const isInsideAny = (x, z, pad = 12) =>
    bList.some((b) => x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad);

  const hedgeGeos = [];
  const hillGeos = [];
  const ridgeGeos = [];

  const addScaled = (arr, baseGeo, x, y, z, sx, sy, sz, rotY = 0) => {
    const g = baseGeo.clone();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(sx, sy, sz)
    );
    g.applyMatrix4(m);
    arr.push(g);
  };

  const bushBase = new THREE.DodecahedronGeometry(1, 1);
  const hillBase = new THREE.SphereGeometry(1, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const peakBase = new THREE.ConeGeometry(1, 1, 7);

  // 1. Lush continuous hedge / tree-canopy wall directly behind the buildings
  const hMinX = minX - 17;
  const hMaxX = maxX + 17;
  const hMinZ = minZ - 16;
  const hMaxZ = maxZ + 16;
  let hIdx = 0;
  for (let z = hMinZ; z <= hMaxZ; z += 5.5) {
    for (const x of [minX - 15.5, maxX + 15.5]) {
      if (isInsideAny(x, z, 11.5)) continue;
      const r = 3.6 + ((hIdx++ * 7) % 10) * 0.14;
      addScaled(hedgeGeos, bushBase, x, r * 0.55, z, r * 1.1, r * 0.95, r * 1.25, hIdx * 0.7);
    }
  }
  for (let x = hMinX; x <= hMaxX; x += 5.5) {
    for (const z of [minZ - 14.5, maxZ + 14.5]) {
      if (isInsideAny(x, z, 11.5)) continue;
      const r = 3.8 + ((hIdx++ * 11) % 10) * 0.15;
      addScaled(hedgeGeos, bushBase, x, r * 0.55, z, r * 1.25, r * 0.95, r * 1.1, hIdx * 0.5);
    }
  }

  // 2. Inner ring of overlapping rolling hills completely encircling the level
  const pMinX = minX - 28;
  const pMaxX = maxX + 28;
  const pMinZ = minZ - 26;
  const pMaxZ = maxZ + 26;
  let k = 0;
  const placeHill = (x, z, radius, height) => {
    if (isInsideAny(x, z, 15)) return;
    addScaled(hillGeos, hillBase, x, -0.5, z, radius, height, radius * (0.9 + (k % 3) * 0.15), k * 0.9);
    k++;
  };
  for (let z = pMinZ; z <= pMaxZ; z += 13) {
    placeHill(pMinX, z, 15 + (k % 4) * 2.2, 8.5 + (k % 5) * 1.6);
    placeHill(pMaxX, z, 15 + ((k + 2) % 4) * 2.2, 8.5 + ((k + 3) % 5) * 1.6);
  }
  for (let x = pMinX; x <= pMaxX; x += 13) {
    placeHill(x, pMinZ, 16 + (k % 4) * 2.2, 9.5 + (k % 5) * 1.7);
    placeHill(x, pMaxZ, 16 + ((k + 1) % 4) * 2.2, 9.5 + ((k + 2) % 5) * 1.7);
  }

  // 3. Outer skyline ridge ring sealing the horizon in all directions
  const rMinX = minX - 44;
  const rMaxX = maxX + 44;
  const rMinZ = minZ - 42;
  const rMaxZ = maxZ + 42;
  const usePeaks = biome?.id === 'winter';
  const placeRidge = (x, z) => {
    const rad = 22 + (k % 5) * 3;
    const h = (usePeaks ? 24 : 17) + (k % 4) * 3.5;
    if (usePeaks) {
      addScaled(ridgeGeos, peakBase, x, h * 0.45, z, rad * 0.85, h, rad * 0.85, k * 0.6);
    } else {
      addScaled(ridgeGeos, hillBase, x, -0.8, z, rad, h, rad * 1.1, k * 0.6);
    }
    k++;
  };
  for (let z = rMinZ; z <= rMaxZ; z += 18) {
    placeRidge(rMinX, z);
    placeRidge(rMaxX, z);
  }
  for (let x = rMinX; x <= rMaxX; x += 18) {
    placeRidge(x, rMinZ);
    placeRidge(x, rMaxZ);
  }

  bushBase.dispose();
  hillBase.dispose();
  peakBase.dispose();

  const group = new THREE.Group();
  const hedgeColor = biome?.hedgeColor ?? '#3f7634';
  const hillColor = biome?.hillColor ?? '#5c8a47';
  const ridgeColor = biome?.ridgeColor ?? '#487338';
  if (hedgeGeos.length) {
    const m = new THREE.Mesh(
      mergeGeometries(hedgeGeos),
      new THREE.MeshStandardMaterial({ map: groundTexFor(hedgeColor), roughness: 0.95, metalness: 0 })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (hillGeos.length) {
    const m = new THREE.Mesh(
      mergeGeometries(hillGeos),
      new THREE.MeshStandardMaterial({ map: groundTexFor(hillColor), roughness: 0.98, metalness: 0 })
    );
    m.receiveShadow = true;
    group.add(m);
  }
  if (ridgeGeos.length) {
    const m = new THREE.Mesh(
      mergeGeometries(ridgeGeos),
      new THREE.MeshStandardMaterial({ map: groundTexFor(ridgeColor), roughness: 1, metalness: 0 })
    );
    group.add(m);
  }
  return group;
}

// Drop the previous world's meshes (geometry disposed). The ground, sky and
// shared kit prototypes are world-independent and stay.
function clearWorldGroup() {
  worldGroup.traverse((o) => {
    if (o.isMesh && o.geometry) o.geometry.dispose();
  });
  worldGroup.clear();
  targetObjs.clear();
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
// to their spawns, On foot, and no Level is loaded. The per-Area lists are
// only ever filled by applyLevel below, which nothing starts, so they stay
// empty.
function applyTestPlain() {
  level = null;
  bounds = plain.bounds;
  boundsList = [bounds];

  scene.background = new THREE.Color(PLAIN_SKY_COLOR);
  scene.fog = new THREE.Fog(PLAIN_SKY_COLOR, PLAIN_FOG_NEAR, PLAIN_FOG_FAR);
  groundMat.map = groundTexFor(PLAIN_GROUND_COLOR, PLAIN_GROUND_TILES);
  groundMat.needsUpdate = true;
  ground.position.set(0, 0, 0);

  clearWorldGroup();

  placeBodiesAtSpawns(plain.playerSpawn, plain.carSpawn);
}

// Build (or rebuild) the world for a Level (ticket #16): world content comes
// entirely from the level's layout, so every Level plays through the same
// path. Also resets the puzzle, the completion flag and the bodies.
function applyLevel(nextLevel) {
  // A Level is built from the asset manifest (assets.resolve below), so
  // there is nothing to build until it has loaded.
  if (!assets) return;
  levelGen++;
  const gen = levelGen;
  // Normalize the Level to its Areas (ticket #20): single-Area Levels yield
  // one entry, chain Levels their Spine plus Side Area. The build loop below
  // is identical for both - no hand-coded world logic per shape.
  areas = levelAreas(nextLevel);
  spineCount = Array.isArray(nextLevel.spine) ? nextLevel.spine.length : 1;
  chainState = createChainState(spineCount);
  puzzles = areas.map(() => createPuzzleState());
  richPuzzles = areas.map((a) => (a.puzzleSpec ? createRichPuzzleState(a.puzzleSpec) : null));
  richVisuals = [];
  levelRamps = areas.flatMap((a) => (Array.isArray(a.ramps) ? a.ramps : []));
  if (currentLevelIndex === 0 && levelRamps.length === 0) {
    // Give Level 1 a fun starter stunt ramp on the street!
    levelRamps.push({ x: 0, z: 4, width: 4.5, length: 6, height: 1.5, dirZ: 1, asset: 'roadRamp' });
  }
  npcAnimators = [];
  currentStory = nextLevel.story ?? storyForLevel(currentLevelIndex, world.seed);
  // Apply biome sky, fog & ground palette and recenter ground under the level
  scene.background = new THREE.Color(currentStory.biome.skyColor);
  scene.fog = new THREE.Fog(currentStory.biome.fogColor, 48, 122);
  groundMat.map = groundTexFor(currentStory.biome.groundColor ?? '#7aa35c');
  groundMat.needsUpdate = true;
  boundsList = areas.map((a) => a.layout.bounds);
  const midZ = (Math.min(...boundsList.map((b) => b.minZ)) + Math.max(...boundsList.map((b) => b.maxZ))) / 2;
  ground.position.set(0, 0, midZ);
  targetsList = areas.map((a) => a.layout.targets);
  areaConfig = areas[0].config;
  bounds = boundsList[0];

  clearWorldGroup();

  // Natural 360-degree terrain enclosure (hedges + rolling hills + skyline ridge)
  worldGroup.add(buildPerimeterEnclosure(boundsList, currentStory.biome));

  // Fresh run: every Area's puzzle unsolved, every gate closed, completion
  // booting from the persisted record (a replayed Level doesn't re-finish).
  puzzleRings = [];
  gates = [];
  levelCompleted = progress.completed.includes(nextLevel.id);
  runStats = createRunStats();

  // Bodies back to the first Area's spawns, on foot. A Level is never
  // assumed to start on level 1's street.
  placeBodiesAtSpawns(areaConfig.playerSpawn, areaConfig.carSpawn);

  // Per-Area dressing (ticket #20): the red puzzle ring, the gate, the
  // road, the props and the shootable targets - all from the layout data.
  areas.forEach((area, i) => {
    const cfg = area.config;
    const lay = area.layout;

    // Puzzle target dressing: classic red ring for Level 1 / non-rich areas;
    // rich procedural puzzles spawn their own numbered targets, crates, ramps, or food pickups.
    const rp = richPuzzles[i];
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.28, 12, 32), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cfg.puzzleTarget.x, 1.2, cfg.puzzleTarget.z);
    ring.visible = !rp;
    worldGroup.add(ring);
    const glow = new THREE.PointLight(0xff4444, rp ? 0 : 15, 14);
    glow.position.copy(ring.position);
    worldGroup.add(glow);
    puzzleRings.push({ mesh: ring, glow });

    const rv = { nodes: [], crates: [], jumpRing: null, pickupObj: null, dropRing: null };
    richVisuals.push(rv);
    if (rp) {
      for (const node of rp.nodes) {
        const nMat = new THREE.MeshStandardMaterial({ map: ringEnergyTex, color: node.color ?? 0xff4455, emissive: node.color ?? 0xff4455, emissiveIntensity: 0.65, roughness: 0.5 });
        const nRing = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.24, 12, 28), nMat);
        nRing.position.set(node.x, 1.35, node.z);
        worldGroup.add(nRing);
        const hex = '#' + (node.color ?? 0xff4455).toString(16).padStart(6, '0');
        const badge = makeLabelSprite(node.label ?? '★', hex, 0.9);
        badge.position.set(node.x, 2.8, node.z);
        worldGroup.add(badge);
        rv.nodes.push({ mesh: nRing, badge, mat: nMat, node });
      }
      for (const c of rp.crates) {
        const box = new THREE.Group();
        box.position.set(c.x, 0, c.z);
        worldGroup.add(box);
        rv.crates.push({ obj: box, crate: c });
        loadScaled('crate-medium', (gltf, scale) => {
          if (gen !== levelGen) return;
          const m = gltf.scene;
          m.scale.setScalar(scale * 1.4);
          repairMaterials(m);
          box.add(m);
        });
      }
      if (rp.spec.jumpRing) {
        const jr = rp.spec.jumpRing;
        const jRing = new THREE.Mesh(
          new THREE.TorusGeometry(2.1, 0.24, 12, 32),
          new THREE.MeshStandardMaterial({ map: ringEnergyTex, color: 0xffdd22, emissive: 0xffaa00, emissiveIntensity: 0.85, roughness: 0.5 })
        );
        jRing.position.set(jr.x, jr.y, jr.z);
        worldGroup.add(jRing);
        rv.jumpRing = jRing;
      }
      if (rp.spec.pickup) {
        const pk = rp.spec.pickup;
        const pGroup = new THREE.Group();
        pGroup.position.set(pk.x, 0.9, pk.z);
        worldGroup.add(pGroup);
        rv.pickupObj = pGroup;
        loadScaled(pk.asset, (gltf, scale) => {
          if (gen !== levelGen) return;
          const m = gltf.scene;
          m.scale.setScalar(scale * 2.2);
          repairMaterials(m);
          pGroup.add(m);
        });
      }
      if (rp.spec.dropZone) {
        const dz = rp.spec.dropZone;
        const dRing = new THREE.Mesh(
          new THREE.TorusGeometry(2.2, 0.2, 10, 32),
          new THREE.MeshStandardMaterial({ map: ringEnergyTex, color: 0x38e07b, emissive: 0x22cc66, emissiveIntensity: 0.85, roughness: 0.5 })
        );
        dRing.rotation.x = Math.PI / 2;
        dRing.position.set(dz.x, 0.18, dz.z);
        worldGroup.add(dRing);
        const badge = makeLabelSprite('DROP', '#22aa55', 0.85);
        badge.position.set(dz.x, 2.2, dz.z);
        worldGroup.add(badge);
        rv.dropRing = dRing;
      }
    }

    // Gate dressing (Spine Areas only, per spec #19/#24): geometry rebuilt
    // to span this area's gate segment. Side Areas play gate-free - their
    // puzzle is an unscored optional detour and never blocks the way.
    if (i < spineCount) {
      const g = cfg.gate;
      const gateGroup = new THREE.Group();
      const gateMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 2.6, Math.hypot(g.x2 - g.x1, g.z2 - g.z1)),
        gateMat
      );
      gateMesh.position.y = 1.3;
      gateMesh.castShadow = true;
      gateGroup.add(gateMesh);
      gateGroup.position.set((g.x1 + g.x2) / 2, 0, (g.z1 + g.z2) / 2);
      gateGroup.rotation.y = Math.atan2(g.x2 - g.x1, g.z2 - g.z1);
      worldGroup.add(gateGroup);
      gates.push({ group: gateGroup, gate: g, lift: 0 });
    }

    // Road spacing flows from the manifest (one source of truth): the
    // generator emits its racing-kit targetMeters as referenceSizeMeters on
    // roadStraight; the layout's own bounds are tiled with it.
    const roadTiles = roadTilesForLayout(lay, assets.resolve(lay.roadTile).referenceSizeMeters);

    // Static world geometry (ticket #6): merge placements per asset and
    // material so draw calls scale with distinct assets, not with placements.
    const staticBatches = groupForMerge([...roadTiles, ...lay.props]);
    for (const batch of staticBatches) loadStaticBatch({ ...batch, gen });

    // Shootable markers: render each and track hit state.
    for (const t of targetsList[i]) {
      loadScaled(t.name, (gltf, scale) => {
        if (gen !== levelGen) return; // a newer Level started while this loaded
        const obj = gltf.scene;
        obj.position.set(t.x, 0, t.z);
        obj.scale.setScalar(scale);
        repairMaterials(obj);
        worldGroup.add(obj);
        targetObjs.set(t, { obj, respawnAt: 0 });
      }, `failed to load target ${t.name}:`);
    }
  });

  // Render all stunt ramps in this Level
  for (const r of levelRamps) {
    const rampMesh = new THREE.Mesh(
      new THREE.BoxGeometry(r.width, 0.25, Math.hypot(r.length, r.height)),
      rampMat
    );
    rampMesh.position.set(r.x, r.height / 2, r.z);
    rampMesh.rotation.x = -Math.atan2(r.height, r.length) * (r.dirZ === -1 ? -1 : 1);
    rampMesh.receiveShadow = true;
    rampMesh.castShadow = true;
    worldGroup.add(rampMesh);
  }

  // Spawn friendly Story NPC waving on the sidewalk near spawn
  loadScaled(currentStory.npcAsset, (gltf, scale) => {
    if (gen !== levelGen) return;
    const npc = gltf.scene;
    npc.position.set(areaConfig.playerSpawn.x - 4.2, 0, areaConfig.playerSpawn.z + 2.5);
    npc.rotation.y = Math.PI * 0.35;
    npc.scale.setScalar(scale);
    repairMaterials(npc);
    const anim = createCharacterAnimator(gltf);
    anim.play('emote-yes', { speed: 0.85 });
    npcAnimators.push(anim);
    const nameTag = makeLabelSprite(currentStory.npcName, '#2563eb', 0.72);
    nameTag.position.set(0, 2.5 / scale, 0);
    npc.add(nameTag);
    worldGroup.add(npc);
  });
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
let carGunArcOffset = 0; // radians relative to car.heading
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

// Soft failure (spec #19): respawn at the current Area spawn - all owned
// Cars stay, the world position stays, and solved Gates stay open (the
// chain state's solved list is carried over untouched). The shell only
// moves the bodies; the state rules live in levels.js
// (respawnAfterFailure/respawnSpawn). Its one trigger was the dev hook
// window.__game.respawnCurrentArea, removed with the other puzzle entry
// points (ticket #38); there is no automatic fail-state.
function respawnCurrentArea() {
  const failed = respawnAfterFailure(world, chainState);
  world = failed.world;
  chainState = failed.chainState;
  const i = Math.min(chainState.current, areas.length - 1);
  const cfg = areas[i].config;
  const spawn = respawnSpawn(level, chainState.current);
  placeBodiesAtSpawns(spawn, cfg.carSpawn);
}

function finishCurrentLevel(areaIndex) {
  const earned = applyGateReward(areas[areaIndex].gateReward, ownedCars);
  if (earned !== ownedCars) {
    ownedCars = earned;
    carStats = carStatsForOwned(ownedCars);
    applyCarModel(); // earned archetype change swaps the visible body (ticket #31)
  }
  levelCompleted = true;
  sfx.levelComplete();
  recordLevelCompletion(stats, runStats);
  saveStats();
  progress = recordLevelFinished(progress, levelsList(), level.id);
  if (currentLevelIndex >= 1) {
    world = advanceWorld(world, currentLevelIndex, level);
    saveWorld();
  }
  saveProgress();
  menu = completeLevel(levelsList(), level.id);
  renderMenu();
}

function shortestAngle(from, to) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

// Fixed-timestep simulation, render at whatever rate the display gives
let acc = 0;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let elapsed = (now - last) / 1000;
  last = now;
  if (elapsed > 0.25) elapsed = 0.25; // tab-back guard
  acc += elapsed;
  // Pointer lock state is read once per frame (ticket #10). NOTE: despite
  // the name history, this is pointer-lock state, not aiming.
  const pointerLocked = desktop.locked();
  // The sim only runs while the test plain is being played; menu screens
  // freeze the world.
  if (menu.screen !== 'playing') acc = 0;
  while (acc >= FIXED_DT) {
    if (level) stepLevelTimer(runStats, FIXED_DT);
    // Gate blocking (ticket #5): the closed gate stops bodies that try to
    // cross it; once solved, it never blocks.
    const prevX = driving ? car.x : player.x;
    const prevZ = driving ? car.z : player.z;
    let carCollided = false;
    if (driving) {
      stepCar(car, { throttle: input.moveZ, steer: input.moveX }, FIXED_DT, carStats);
    } else {
      stepPlayer(player, input, FIXED_DT, viewYaw);
    }
    const body = driving ? car : player;
    // Gate blocking (ticket #5/#20): each Area's closed gate stops bodies
    // that try to cross its segment. Runs BEFORE bounds clamping so the
    // gate - not the next Area's edge - is what stops a fast body. Solved
    // gates never block again - they stay open for the rest of the Level,
    // so backtracking is free.
    for (let i = 0; i < gates.length; i++) {
      if (puzzles[i].solved) continue;
      const gateHit = applyGate(gates[i].gate, false, prevX, prevZ, body.x, body.z);
      if (gateHit.blocked) {
        body.x = gateHit.x;
        body.z = gateHit.z;
        if (driving) {
          car.vx = 0;
          car.vz = 0;
          carCollided = true;
        }
        break;
      }
    }
    if (driving) {
      const curBounds = boundsAt(car.x, car.z);
      const preClampX = car.x;
      const preClampZ = car.z;
      clampCarToBounds(car, curBounds);
      if (car.x !== preClampX || car.z !== preClampZ) carCollided = true;
      const carSpeed = Math.hypot(car.vx, car.vz);
      if (level) {
        // Driving stats read the Level's road and props; the plain has neither.
        const curAreaIdx = Math.max(0, boundsList.indexOf(curBounds));
        const curArea = areas[curAreaIdx];
        const roadHalfW = (assets?.resolve?.(curArea.layout.roadTile)?.referenceSizeMeters ?? 12) / 2;
        const onRoad = isOnRoad(car.x, car.z, curBounds, curArea.layout.roadAxis, roadHalfW);
        if (!carCollided && carSpeed >= 0.25 && hitStaticProp(car.x, car.z, curArea.layout.props)) {
          carCollided = true;
        }
        stepDrivingStats(stats, runStats, { dt: FIXED_DT, speed: carSpeed, onRoad, collided: carCollided });
      }
      stepVertical(car, levelRamps, FIXED_DT, { speed: carSpeed, isCar: true });
      if (car.justLaunched) { sfx.jump(); particles.spawnBurst(car.x, car.y, car.z, 0xffcc22, 8, 4, 0.45); }
      if (car.justLanded) { sfx.land(); particles.spawnBurst(car.x, car.y, car.z, 0xd9cbb8, 6, 3, 0.35); }
    } else {
      clampToBounds(player, boundsAt(player.x, player.z));
      const jumpNow = input.jump;
      input.jump = false;
      stepVertical(player, levelRamps, FIXED_DT, { jumpPressed: jumpNow, isCar: false });
      if (player.justLaunched) sfx.jump();
      if (player.justLanded) sfx.land();
    }

    // Gun: fire from the active body's pose (ticket #4). From the car the
    // heading includes the drift angle, so a slide shapes where shots go.
    // While pointer-locked (ticket #10) shots go where the crosshair points.
    // On foot (ticket #28) the spawn point is the blaster barrel tip; car
    // shots keep the body-pose origin.
    stepGun(gun, FIXED_DT);
    // Touch aim (ticket #33): the stick's analog vector becomes an absolute
    // yaw; it persists after release so the gun holds the last aim direction.
    if (input.aimActive) {
      touchAimYaw = Math.atan2(input.aimVecX, -input.aimVecY);
      touchAimSeen = true;
    }
    // On foot the character faces the aim while the stick is held.
    if (!driving && input.aimActive) player.heading = touchAimYaw;
    // Fire direction: pointer-lock mouse yaw, else the touch aim (persisted
    // after release), else the body heading. From the car the touch aim is
    // clamped to the ±60° gun arc so drift still shapes where shots go.
    let fireYaw;
    if (pointerLocked) {
      fireYaw = viewYaw;
      carGunArcOffset = 0;
    } else if (touchAimSeen) {
      if (driving) {
        carGunArcOffset = clampGunArc(shortestAngle(car.heading, touchAimYaw));
        fireYaw = car.heading + carGunArcOffset;
      } else {
        carGunArcOffset = 0;
        fireYaw = touchAimYaw;
      }
    } else {
      carGunArcOffset = 0;
      fireYaw = body.heading;
    }
    const muzzle = driving ? body : muzzleOrigin();
    const firing = input.fire || input.fireTouch;
    if (firing) {
      const shot = tryFire(gun, muzzle.x, muzzle.z, Math.sin(fireYaw), Math.cos(fireYaw));
      if (shot) {
        shots.push(shot);
        if (level) recordShotFired(stats, runStats);
        sfx.shoot();
        // Held-blaster cue (ticket #18): flash + recoil on on-foot shots only.
        if (!driving) {
          muzzleTimer = MUZZLE_TIME;
          recoilT = 1;
        }
      }
    }
    stepProjectiles(shots, FIXED_DT);
    const live = targetsList.flat().filter((t) => !targetObjs.get(t)?.respawnAt);
    // Reticle highlight preview reads this list in the render phase.
    liveTargets = live;
    const richNodeMap = new Map();
    const richCrateMap = new Map();
    for (let i = 0; i < puzzles.length; i++) {
      if (puzzles[i].solved) continue;
      const rp = richPuzzles[i];
      if (!rp) {
        live.push(areas[i].config.puzzleTarget);
      } else {
        stepRichPuzzle(rp, FIXED_DT);
        const spatial = updateRichPuzzlePosition(rp, body.x, body.y ?? 0, body.z, !!body.airborne);
        if (spatial.changed) {
          if (rp.carryingPickup && !rp.delivered) sfx.pickup();
          if (rp.jumpCleared && !spatial.solved) { sfx.hit(2); particles.spawnBurst(body.x, (body.y ?? 0) + 1, body.z, 0xffdd22, 12, 6, 0.6); }
          if (spatial.solved) {
            puzzles[i].solved = true;
            sfx.gateOpen();
            particles.spawnConfetti(body.x, (body.y ?? 0) + 2, body.z);
            if (i < spineCount && solveGate(chainState, i) && nextGateIndex(chainState) === -1 && !levelCompleted) {
              finishCurrentLevel(i);
            }
          }
        }
        rp.nodes.forEach((n, ni) => {
          if (!n.hit) { live.push(n); richNodeMap.set(n, { ai: i, ni }); }
        });
        rp.crates.forEach((c, ci) => {
          if (!c.broken) {
            live.push(c);
            richCrateMap.set(c, { ai: i, ci });
            // Cars can ram straight through crates!
            if (driving && Math.hypot(car.x - c.x, car.z - c.z) < 2.2) {
              if (breakPuzzleCrate(rp, ci)) {
                sfx.smash();
                particles.spawnBurst(c.x, 0.8, c.z, 0xc88a4b, 12, 6, 0.55);
              }
            }
          }
        });
      }
    }
    const { hits, remaining } = detectHits(shots, live);
    shots.length = 0;
    shots.push(...remaining);
    if (level && hits.length > 0) recordShotHit(stats, runStats, hits.length);
    const nowS = performance.now() / 1000;
    for (const t of hits) {
      if (richCrateMap.has(t)) {
        const { ai, ci } = richCrateMap.get(t);
        if (breakPuzzleCrate(richPuzzles[ai], ci)) {
          sfx.smash();
          particles.spawnBurst(t.x, 0.8, t.z, 0xc88a4b, 12, 6, 0.55);
        }
        continue;
      }
      if (richNodeMap.has(t)) {
        const { ai, ni } = richNodeMap.get(t);
        const res = hitPuzzleNode(richPuzzles[ai], ni);
        if (res.reset) {
          sfx.buzz();
        } else if (res.changed) {
          sfx.hit(ni);
          particles.spawnBurst(t.x, 1.3, t.z, t.color ?? 0xffdd22, 10, 5, 0.5);
        }
        if (res.solved) {
          puzzles[ai].solved = true;
          sfx.gateOpen();
          particles.spawnConfetti(t.x, 2, t.z);
          if (ai < spineCount && solveGate(chainState, ai) && nextGateIndex(chainState) === -1 && !levelCompleted) {
            finishCurrentLevel(ai);
          }
        }
        continue;
      }
      const ai = puzzles.findIndex((_, i) => areas[i].config.puzzleTarget === t);
      if (ai !== -1) {
        // Puzzle hits accumulate in the logic layer (ticket #5)
        if (registerHit(puzzles[ai], areas[ai].config.puzzleTarget)) {
          // Spine handoff (ticket #20): solving a Spine Area's puzzle opens
          // its gate into the next Area; the Level finish condition (ticket
          // #14) fires once every Spine gate is solved. Side-Area puzzles
          // only open their own bonus gate - they never finish the Level.
          if (
            ai < spineCount &&
            solveGate(chainState, ai) &&
            nextGateIndex(chainState) === -1 &&
            !levelCompleted
          ) {
            // Gate reward (ticket #23): the earn logic lives in the logic
            // layer (applyGateReward, levels.js) - the shell only applies the
            // result: stats take over the driven car at once.
            finishCurrentLevel(ai);
          }
        }
        continue;
      }
      const rec = targetObjs.get(t);
      if (rec && !rec.respawnAt) {
        rec.respawnAt = nowS + 1.5;
        rec.obj.position.y = -2; // knocked down
      }
    }
    for (const t of targetsList.flat()) {
      const rec = targetObjs.get(t);
      if (rec?.respawnAt && nowS >= rec.respawnAt) {
        rec.respawnAt = 0;
        rec.obj.position.y = 0;
      }
    }

    // Enter/exit (one-shot action edge)
    if (input.action) {
      input.action = false;
      if (driving) {
        driving = false;
        const spot = exitPosition(car);
        const exitBounds = boundsAt(car.x, car.z);
        player.x = Math.min(Math.max(spot.x, exitBounds.minX), exitBounds.maxX);
        player.z = Math.min(Math.max(spot.z, exitBounds.minZ), exitBounds.maxZ);
        player.heading = car.heading;
      } else if (nearCar(player, car)) {
        driving = true;
      }
    }
    acc -= FIXED_DT;
  }

  // Contextual enter/exit button: visible when it can do something.
  actionEl.style.display = driving || nearCar(player, car) ? 'block' : 'none';
  actionEl.textContent = driving ? 'Exit' : 'Enter';

  if (playerObj) {
    playerObj.visible = !driving;
    playerObj.position.set(player.x, player.y ?? 0, player.z);
    playerObj.rotation.y = player.heading;
  }
  if (playerAnimator) {
    const moveMag = Math.hypot(input.moveX, input.moveZ);
    if (driving) {
      playerAnimator.play('drive');
    } else if (muzzleTimer > 0 || input.fire || input.fireTouch) {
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
  for (const a of npcAnimators) a.update(elapsed);
  if (stickKnobEl) {
    stickKnobEl.style.transform = `translate(${input.moveX * 36}px, ${-input.moveZ * 36}px)`;
  }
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
    updateCarVisuals(carObj, carWheels, car, input, elapsed);
    if (driving && car.drifting && Math.random() < 0.45) {
      particles.spawnSmoke(car.x, car.y ?? 0, car.z);
    }
  }
  // Car gun follows the nose; yaw = heading + arc offset (ticket #33).
  if (carGunGroup) {
    const cs = Math.sin(car.heading);
    const cc = Math.cos(car.heading);
    carGunGroup.position.set(car.x + CAR_GUN_NOSE_OFFSET * cs, (car.y ?? 0) + CAR_GUN_HEIGHT, car.z + CAR_GUN_NOSE_OFFSET * cc);
    carGunGroup.rotation.y = car.heading + carGunArcOffset;
    carGunGroup.visible = true;
  }
  particles.update(elapsed);

  // Follow camera: behind and above, looking at the active body. viewYaw
  // eases toward its heading so the camera doesn't snap on turns. While
  // pointer-locked (ticket #10) the mouse owns the camera yaw directly and
  // the on-foot character faces the crosshair.
  const focus = driving ? car : player;
  if (pointerLocked) {
    viewYaw -= input.aimDX * AIM_SENS;
    if (!driving) player.heading = viewYaw;
  } else {
    viewYaw += shortestAngle(viewYaw, focus.heading) * Math.min(1, elapsed * 4);
  }
  // aimDX/aimDY are the shared-state contract (InputState; tests depend on
  // both). Aim is yaw-only here because the follow camera has no pitch;
  // aimDX drives yaw and aimDY is reserved for when pitch exists. Both
  // deltas are consumed each frame.
  input.aimDX = 0;
  input.aimDY = 0;
  const camDist = 8;
  const camHeight = 5;
  const focusY = focus.y ?? 0;
  camera.position.set(
    focus.x - Math.sin(viewYaw) * camDist,
    camHeight + focusY * 0.65,
    focus.z - Math.cos(viewYaw) * camDist
  );
  camera.lookAt(focus.x, 1 + focusY * 0.5, focus.z);

  // Reticle (ticket #33): a DOM crosshair projected RETICLE_DISTANCE meters
  // along the fire direction, on every platform. Hidden outside play and
  // while reloading; highlighted when the shot ray would connect.
  if (reticleEl) {
    const showReticle = menu.screen === 'playing' && gun.reloadTimer === 0;
    if (showReticle) {
      const rBody = driving ? car : player;
      const rOrigin = driving ? car : muzzleOrigin();
      let rYaw;
      if (pointerLocked) {
        rYaw = viewYaw;
      } else if (touchAimSeen) {
        rYaw = driving ? car.heading + clampGunArc(shortestAngle(car.heading, touchAimYaw)) : touchAimYaw;
      } else {
        rYaw = rBody.heading;
      }
      const pt = reticleWorldPoint(rOrigin, rYaw);
      const v = new THREE.Vector3(pt.x, MUZZLE_HEIGHT, pt.z).project(camera);
      if (v.z < 1) {
        reticleEl.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
        reticleEl.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
        reticleEl.style.display = 'block';
        reticleEl.classList.toggle('hot', rayTargetHit(rOrigin, rYaw, liveTargets));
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

  // Puzzle dressing (ticket #5/#20): the red rings spin, each gate lifts out
  // of the way once its area's puzzle solves. Scaled by the frame's elapsed
  // time so animation speed is display-refresh independent. The lists are
  // empty on the test plain, so there is nothing to animate.
  const tSec = performance.now() / 1000;
  for (const { mesh } of puzzleRings) mesh.rotation.z += elapsed * 1.2;
  richVisuals.forEach((rv, i) => {
    const rp = richPuzzles[i];
    if (!rp) return;
    for (const item of rv.nodes) {
      item.mesh.rotation.y += elapsed * 2.0;
      item.mesh.visible = !item.node.hit;
      item.badge.visible = !item.node.hit;
    }
    for (const item of rv.crates) {
      item.obj.visible = !item.crate.broken;
    }
    if (rv.jumpRing) {
      rv.jumpRing.rotation.z += elapsed * 1.6;
      rv.jumpRing.visible = !rp.jumpCleared;
    }
    if (rv.pickupObj) {
      rv.pickupObj.visible = !rp.carryingPickup && !rp.delivered;
      rv.pickupObj.rotation.y += elapsed * 1.8;
      rv.pickupObj.position.y = 0.9 + Math.sin(tSec * 3.2) * 0.2;
    }
    if (rv.dropRing) {
      rv.dropRing.scale.setScalar(1 + Math.sin(tSec * 4) * 0.08);
      rv.dropRing.visible = !rp.delivered;
    }
  });
  for (let i = 0; i < gates.length; i++) {
    const entry = gates[i];
    if (puzzles[i].solved && entry.lift < 1) {
      entry.lift = Math.min(1, entry.lift + elapsed * 1.2);
      entry.group.position.y = entry.lift * 3.2;
    }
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
  get screen() { return menu.screen; },
  get menu() { return menu; },
  get driving() { return driving; },
  get bounds() { return plain.bounds; },
  get pointerLocked() { return desktop.locked(); },
  get drawCalls() { return renderer.info.render.calls; },
  scene,
};
requestAnimationFrame(frame);
