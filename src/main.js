// Render shell: three.js scene, GLB loading, follow camera, fixed-step loop.
// All game rules live in the logic layer (src/); this file stays thin. The
// world is built from a Level's config - a Spine of Areas plus an optional
// Side Area (ticket #20) - through one data-driven path: every Area carries
// its own bounds, road, props, targets, spawns, Puzzle and Gate as data, so
// a hand-authored or generated Level needs no shell code.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadAssetIndex } from './assetIndex.js';
import { createInputState, keyboardBackend } from './input.js';
import { touchBackend } from './touchControls.js';
import { desktopBackend } from './desktopControls.js';
import { createPlayerState, stepPlayer, HEALTH_MAX } from './player.js';
import { createCarState, stepCar, nearCar, exitPosition } from './carModel.js';
import {
  createGunState,
  stepGun,
  tryFire,
  stepProjectiles,
  detectHits,
  AMMO_MAX,
  RELOAD_TIME,
} from './gun.js';
import {
  LEVELS,
  validateLevel,
  createProgress,
  recordLevelFinished,
  serializeProgress,
  deserializeProgress,
} from './levels.js';
import {
  createChainState,
  resolveChainMove,
  registerChainHit,
  chainObjectiveText,
  blockShots,
} from './levelChain.js';
import { createMenuState, play, startLevel, leaveLevel, gridEntries } from './menus.js';
import { computePixelRatio } from './mobile.js';
import { groupForMerge } from './staticBatch.js';
import { validateLevelGuarantees } from './guarantees.js';
import { spineTotalScore } from './proceduralRules.js';

const FIXED_DT = 1 / 60;

// Levels fail loudly with named errors if their config is bad (tickets
// #5, #14, #20) or breaks a generation guarantee (#21) - before anything
// renders. The shipped Levels are played on foot (no Car archetype is owned
// yet) and each must clear the ramp from the previous Level's Spine total.
LEVELS.forEach((lvl, i) => {
  const errors = [
    ...validateLevel(lvl),
    ...validateLevelGuarantees(lvl.config, {
      ownedArchetypes: [],
      previousTotal: i === 0 ? null : spineTotalScore(LEVELS[i - 1].config),
    }),
  ];
  if (errors.length > 0) {
    throw new Error(`invalid level ${lvl.id}:\n${errors.join('\n')}`);
  }
});

// Level progress lives in the pure levels module; the shell only reads and
// writes the stored string in local storage.
const PROGRESS_KEY = 'chat-cool-game-progress-v1';
let progress = deserializeProgress(localStorage.getItem(PROGRESS_KEY) ?? '');

function saveProgress() {
  localStorage.setItem(PROGRESS_KEY, serializeProgress(progress));
}

// Menus (ticket #15): the screen machine is pure (src/menus.js); the shell
// renders the DOM overlays and forwards clicks. The sim only steps while a
// Level is being played.
let menu = createMenuState();
const titleEl = document.getElementById('title-screen');
const selectEl = document.getElementById('level-select');
const gridEl = document.getElementById('level-grid');
const leaveEl = document.getElementById('leave-level');

function renderMenu() {
  document.body.dataset.screen = menu.screen;
  titleEl.hidden = menu.screen !== 'title';
  selectEl.hidden = menu.screen !== 'select';
  leaveEl.hidden = menu.screen !== 'playing';
  if (menu.screen === 'select') {
    gridEl.textContent = '';
    // Grid entries come from the levels module's progress record (persisted
    // in local storage), so locked/completed states survive a reload.
    for (const entry of gridEntries(LEVELS, progress)) {
      const btn = document.createElement('button');
      btn.textContent =
        entry.status === 'locked' ? `${entry.title} (Locked)`
        : entry.status === 'completed' ? `${entry.title} (Completed)`
        : entry.title;
      btn.disabled = !entry.startable;
      btn.addEventListener('click', () => startLevelById(entry.id));
      gridEl.appendChild(btn);
    }
  }
}

function startLevelById(levelId) {
  const next = LEVELS.find((l) => l.id === levelId);
  if (!next || !assets) return; // grid entries are derived from LEVELS, so unknown ids never come from UI
  menu = startLevel(menu, levelId);
  // Fresh run of the chosen Level: chain, bodies and world all come from
  // ITS config, so this never assumes level 1's street.
  loadLevel(next);
  renderMenu();
}

document.getElementById('play').addEventListener('click', () => {
  menu = play(menu);
  renderMenu();
});
leaveEl.addEventListener('click', () => {
  menu = leaveLevel(menu);
  renderMenu();
});
renderMenu();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb); // daytime sky
scene.fog = new THREE.Fog(0x87ceeb, 60, 140);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(computePixelRatio(devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

// Daytime lighting: sun + soft sky fill. Shadow budget (ticket #6): one
// directional light, 1024px map, tight 80x80m frustum - the cheapest shadow
// setup that still reads at street scale. The frustum follows the player
// (ticket #20) so it covers the current Area wherever the Spine leads.
const sun = new THREE.DirectionalLight(0xfff2d0, 2.2);
sun.position.set(30, 50, 20);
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
scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0));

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

// Kenney kits ship flat colormap materials; the character kit in particular
// is marked unlit (KHR_materials_unlit), which GLTFLoader renders as
// MeshBasicMaterial - it ignored the sun entirely and read as flat (ticket
// #9). Convert those to standard materials sharing the same colormap, and
// clamp the PBR ones to matte so the style stays consistent.
function repairMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const m = o.material;
    if (m.isMeshBasicMaterial || m.isMeshUnlitMaterial) {
      o.material = new THREE.MeshStandardMaterial({
        map: m.map ?? null,
        color: m.color.clone(),
        roughness: 1,
        metalness: 0,
        side: m.side,
      });
    } else {
      m.roughness = 1;
      m.metalness = 0;
      m.needsUpdate = true;
    }
  });
}

// Ground detail (ticket #9): the flat grass color gave no speed/position
// cue while driving. A small procedural noise texture keeps it cheap (one
// 128px canvas, repeated) while breaking up the expanse.
const GROUND_TEX_M = 5; // meters per texture repeat (the original 120m plane / 24)
const groundTex = (() => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#7aa35c';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2600; i++) {
    const shade = 92 + Math.floor(Math.random() * 40);
    ctx.fillStyle = `rgba(${shade}, ${shade + 28}, ${shade - 10}, 0.25)`;
    const r = 1 + Math.random() * 2.5;
    ctx.beginPath();
    ctx.arc(Math.random() * 128, Math.random() * 128, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 24);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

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

// -------------------------------------------------------------------------
// Level runtime (tickets #5, #14, #20). loadLevel rebuilds all of this from
// the Level's config: the chain (one PuzzleState per Spine Area plus which
// Area the player is in), one Car per Spine Area at its carSpawn, and the
// world geometry of every Area - Spine and Side alike.
let assets = null;
let level = null;
let chain = null;
let levelCompleted = false;
const player = createPlayerState();
let playerObj = null;
let viewYaw = 0;
let cars = [];
let carObjs = [];
let driving = -1; // index into cars; -1 means on foot
const actionEl = document.getElementById('action');
actionEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  input.action = true;
});

// Fire button (ticket #4): held flag, matching the keyboard's fire keys.
const fireEl = document.getElementById('fire');
fireEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  input.fire = true;
});
// Cancelled touches and window blur must also release the held fire flag,
// or a touch cancelled off-button would leave the gun auto-firing.
addEventListener('pointerup', releaseFire);
addEventListener('pointercancel', releaseFire);
addEventListener('blur', releaseFire);
function releaseFire() {
  input.fire = false;
}

// The always-live gun (ticket #4). Pose comes from the active body: on foot
// the player heading, from the car the car heading (drift angle shapes shots).
const gun = createGunState();
const shots = [];
const shotMeshes = new Map(); // projectile -> sphere mesh
const shotGeo = new THREE.SphereGeometry(0.15, 8, 8);
const shotMat = new THREE.MeshBasicMaterial({ color: 0xffdd44 });
const targetObjs = new Map(); // config target placement -> { obj, respawnAt }

// Shared puzzle dressing (ticket #5): every Spine Area renders the same
// red ring + glow and the same yellow gate bar, placed from its config.
const ringGeo = new THREE.TorusGeometry(0.9, 0.28, 12, 32);
const ringMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff3333, emissiveIntensity: 1.0 });
const gateMat = new THREE.MeshStandardMaterial({ color: 0xffcc00, emissive: 0xffbb00, emissiveIntensity: 0.8 });

let world = null; // THREE.Group holding everything built from the config
let worldGen = 0; // guards async loads that outlive the Level they were for
let gates = []; // per Spine Area: { group, lift }
let rings = []; // per Spine Area: { mesh, glow }

// Objective HUD (ticket #5): short text, always visible, updated per frame.
const objectiveEl = document.getElementById('objective');

// Ammo/cooldown HUD (ticket #4)
const hudEl = document.getElementById('hud');
let hudFlashUntil = 0;

function updateHud(nowS) {
  if (!hudEl) return;
  if (gun.reloadTimer > 0) {
    const pct = Math.round((1 - gun.reloadTimer / RELOAD_TIME) * 100);
    hudEl.textContent = `Reloading ${pct}%`;
    hudEl.style.background = 'rgba(255, 170, 60, 0.55)';
  } else {
    const cool = gun.cooldown > 0 ? ` (cooling)` : '';
    hudEl.textContent = `Health ${player.health}/${HEALTH_MAX} | Ammo ${gun.ammo}/${AMMO_MAX}${cool}`;
    hudEl.style.background = 'rgba(0, 0, 0, 0.45)';
  }
  if (nowS < hudFlashUntil) hudEl.textContent = 'HIT!';
}

const loader = new GLTFLoader();
assets = await loadAssetIndex();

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

// -------------------------------------------------------------------------
// Level loading: everything the Level shows is derived from its config.

function currentArea() {
  return level.config.spine[chain.areaIndex];
}

function allAreas() {
  const { spine, sideArea } = level.config;
  return sideArea ? [...spine, sideArea] : spine;
}

function allTargets() {
  return allAreas().flatMap((a) => a.targets ?? []);
}

function activeBody() {
  return driving !== -1 ? cars[driving] : player;
}

function nearestCarIndex() {
  let best = -1;
  let bestDist = Infinity;
  cars.forEach((c, i) => {
    const d = Math.hypot(player.x - c.x, player.z - c.z);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

// The car the on-foot player may enter right now, or -1.
function carWithinReach() {
  const i = nearestCarIndex();
  return i !== -1 && nearCar(player, cars[i]) ? i : -1;
}

/** Fresh run of a Level: chain reset, bodies at the first Area's spawns. */
function loadLevel(next) {
  level = next;
  chain = createChainState(level.config);
  // Already-finished Levels don't re-finish after a reload (ticket #14):
  // the flag boots from the persisted record, not just from this session's hits.
  levelCompleted = progress.completed.includes(level.id);
  const first = level.config.spine[0];
  Object.assign(player, createPlayerState(first.playerSpawn.x, first.playerSpawn.z, 0));
  cars = level.config.spine.map((a) => createCarState(a.carSpawn.x, a.carSpawn.z, 0));
  driving = -1;
  viewYaw = 0;
  // A fresh run starts with a fresh gun: no ammo state and no shots carried
  // over from the previous Level (an in-flight shot could otherwise solve
  // the new chain's first Puzzle from nowhere).
  Object.assign(gun, createGunState());
  for (const mesh of shotMeshes.values()) scene.remove(mesh);
  shotMeshes.clear();
  shots.length = 0;
  buildWorld(level.config);
}

/** Build (or rebuild) the whole world from a Level config, Area by Area. */
function buildWorld(config) {
  worldGen += 1;
  const gen = worldGen;
  if (world) {
    scene.remove(world);
    disposeWorld(world);
  }
  world = new THREE.Group();
  scene.add(world);
  targetObjs.clear();
  gates = [];
  rings = [];
  const areas = config.sideArea ? [...config.spine, config.sideArea] : config.spine;

  // Static world geometry (ticket #6): every Area's road tiles and props,
  // merged per asset and material so draw calls scale with distinct assets.
  const statics = areas.flatMap((a) => [...(a.road ?? []), ...(a.props ?? [])]);
  for (const batch of groupForMerge(statics)) loadStaticBatch(world, gen, batch);

  // Shootable fence markers (ticket #4): render each and track hit state.
  for (const t of allTargets()) {
    loadScaled(t.name, (gltf, scale) => {
      if (gen !== worldGen) return;
      const obj = gltf.scene;
      obj.position.set(t.x, 0, t.z);
      obj.scale.setScalar(scale);
      repairMaterials(obj);
      world.add(obj);
      targetObjs.set(t, { obj, respawnAt: 0 });
    }, `failed to load target ${t.name}:`);
  }

  // Puzzle dressing and Gate per Spine Area (ticket #5), placed from config.
  for (const area of config.spine) {
    const mesh = new THREE.Mesh(ringGeo, ringMat);
    mesh.position.set(area.puzzleTarget.x, 1.2, area.puzzleTarget.z);
    mesh.rotation.x = Math.PI / 2; // lie flat, spinning like a ring
    world.add(mesh);
    const glow = new THREE.PointLight(0xff4444, 15, 14);
    glow.position.copy(mesh.position);
    world.add(glow);
    rings.push({ mesh, glow });

    const g = area.gate;
    const group = new THREE.Group();
    const gateLen = Math.hypot(g.x2 - g.x1, g.z2 - g.z1);
    const gateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, gateLen), gateMat);
    gateMesh.position.y = 1.3;
    gateMesh.castShadow = true;
    group.add(gateMesh);
    group.position.set((g.x1 + g.x2) / 2, 0, (g.z1 + g.z2) / 2);
    group.rotation.y = Math.atan2(g.x2 - g.x1, g.z2 - g.z1);
    world.add(group);
    gates.push({ group, lift: 0 });
  }

  // One Car per Spine Area (ticket #3), parked at its carSpawn.
  carObjs = cars.map(() => null);
  cars.forEach((_, i) => {
    loadScaled('vehicle-suv', (gltf, scale) => {
      if (gen !== worldGen) return;
      const carObj = new THREE.Group();
      // Kenney toy-car-kit GLBs model the nose along -z; game heading 0 faces
      // +z (ADR-0001 convention). Rotate the model inside a pivot so the mesh
      // nose matches the physics heading - without this, W visually reverses.
      gltf.scene.rotation.y = Math.PI;
      carObj.add(gltf.scene);
      carObj.scale.setScalar(scale);
      repairMaterials(carObj);
      world.add(carObj);
      carObjs[i] = carObj;
    }, 'failed to load vehicle-suv:');
  });

  fitGround(areas);
}

// Release the GPU resources of a Level's world. Shared shell geometry and
// materials (shots, rings, gates) stay alive across Levels.
function disposeWorld(root) {
  const keepGeo = new Set([ringGeo]);
  const keepMat = new Set([ringMat, gateMat]);
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!keepGeo.has(o.geometry)) o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (keepMat.has(m)) continue;
      m.map?.dispose();
      m.dispose();
    }
  });
}

function loadStaticBatch(parent, gen, { name, placements }) {
  // The manifest's per-kit scale is the only scale source (spec #7): the
  // shell never multiplies scale by hand.
  loadScaled(name, (gltf, scale) => {
    if (gen !== worldGen) return;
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
    for (const [mat, protos] of geoByMat) {
      // Pre-bake each node's transform once, then clone per placement.
      const protosBaked = protos.map(({ geo, nodeMatrix }) => {
        const g = geo.clone();
        g.applyMatrix4(nodeMatrix);
        return g;
      });
      const baked = [];
      for (const p of placements) {
        const m = new THREE.Matrix4().compose(
          new THREE.Vector3(p.x, p.y, p.z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotY, 0)),
          new THREE.Vector3(p.scale * scale, p.scale * scale, p.scale * scale)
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
    parent.add(group);
  });
}

// The ground plane and its texture repeat cover the Level's whole extent
// (every Area plus a margin), at a constant texel density.
function fitGround(areas) {
  const minX = Math.min(...areas.map((a) => a.bounds.minX)) - 60;
  const maxX = Math.max(...areas.map((a) => a.bounds.maxX)) + 60;
  const minZ = Math.min(...areas.map((a) => a.bounds.minZ)) - 60;
  const maxZ = Math.max(...areas.map((a) => a.bounds.maxZ)) + 60;
  const w = maxX - minX;
  const d = maxZ - minZ;
  ground.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
  // The plane lies flat: its local Y axis is world z.
  ground.scale.set(w / 120, d / 120, 1);
  groundTex.repeat.set(w / GROUND_TEX_M, d / GROUND_TEX_M);
}

// Load the player character and keep the handle for the follow camera
loadScaled('character-a', (gltf, scale) => {
  playerObj = gltf.scene;
  // 1.8m human reference comes from the manifest (blocky-characters kit).
  playerObj.scale.setScalar(scale);
  repairMaterials(playerObj);
  scene.add(playerObj);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

function shortestAngle(from, to) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

// The title screen shows the first Level's street behind the overlay.
loadLevel(LEVELS[0]);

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
  // The sim only runs while a Level is being played (ticket #15); menu
  // screens freeze the world and drop any accumulated time.
  if (menu.screen !== 'playing') acc = 0;
  while (acc >= FIXED_DT) {
    const prevX = activeBody().x;
    const prevZ = activeBody().z;
    if (driving !== -1) {
      stepCar(cars[driving], { throttle: input.moveZ, steer: input.moveX }, FIXED_DT);
    } else {
      stepPlayer(player, input, FIXED_DT, viewYaw);
    }
    // Gate handoff (ticket #20): closed Gates stop the body just short of
    // crossing, the reachable Areas' walls clamp it, and the chain's current
    // Area follows it - forward through a solved Gate or back through one.
    const body = activeBody();
    const move = resolveChainMove(chain, level.config, prevX, prevZ, body.x, body.z);
    if (move.blocked) {
      body.x = move.x;
      body.z = move.z;
      if (driving !== -1) {
        body.vx = 0;
        body.vz = 0;
      }
    }

    // Gun: fire from the active body's pose (ticket #4). From the car the
    // heading includes the drift angle, so a slide shapes where shots go.
    // While pointer-locked (ticket #10) shots go where the crosshair points.
    stepGun(gun, FIXED_DT);
    const fireYaw = pointerLocked ? viewYaw : body.heading;
    if (input.fire) {
      const shot = tryFire(gun, body.x, body.z, Math.sin(fireYaw), Math.cos(fireYaw));
      if (shot) shots.push(shot);
    }
    // Shots die on closed Gates and at the walls of the reachable Areas,
    // so the next Area's Puzzle can't be solved through its closed Gate.
    const prevOf = new Map(shots.map((s) => [s, { x: s.x, z: s.z }]));
    stepProjectiles(shots, FIXED_DT);
    const survivors = blockShots(chain, level.config, shots, shots.map((s) => prevOf.get(s) ?? s));
    if (survivors.length !== shots.length) {
      shots.length = 0;
      shots.push(...survivors);
    }
    // Live targets: optional fences plus every unsolved Spine puzzle target.
    const live = allTargets().filter((t) => !targetObjs.get(t)?.respawnAt);
    level.config.spine.forEach((area, i) => {
      if (!chain.puzzles[i].solved) live.push(area.puzzleTarget);
    });
    const { hits, remaining } = detectHits(shots, live);
    shots.length = 0;
    shots.push(...remaining);
    const nowS = performance.now() / 1000;
    for (const t of hits) {
      // Puzzle hits accumulate in the logic layer (ticket #5); the chain
      // reports which Area was hit and whether that finished the Level.
      const hit = registerChainHit(chain, level.config, t);
      if (hit) {
        hudFlashUntil = nowS + (hit.solved ? 1 : 0.5); // gate opens on a solve
        // Level finish condition (tickets #14, #20): every Spine Gate
        // solved. Completion lands in the persisted record and the console.
        if (hit.finished && !levelCompleted) {
          levelCompleted = true;
          progress = recordLevelFinished(progress, LEVELS, level.id);
          saveProgress();
          console.log(`Level complete: ${level.title} (${level.id}) | progress:`, progress);
        }
        continue;
      }
      const rec = targetObjs.get(t);
      if (rec && !rec.respawnAt) {
        rec.respawnAt = nowS + 1.5;
        rec.obj.position.y = -2; // knocked down
        hudFlashUntil = nowS + 0.5;
      }
    }
    for (const rec of targetObjs.values()) {
      if (rec.respawnAt && nowS >= rec.respawnAt) {
        rec.respawnAt = 0;
        rec.obj.position.y = 0;
      }
    }

    // Enter/exit (one-shot action edge)
    if (input.action) {
      input.action = false;
      if (driving !== -1) {
        const car = cars[driving];
        driving = -1;
        const spot = exitPosition(car);
        player.x = spot.x;
        player.z = spot.z;
        player.heading = car.heading;
      } else {
        const withinReach = carWithinReach();
        if (withinReach !== -1) driving = withinReach;
      }
    }
    acc -= FIXED_DT;
  }

  const withinReach = carWithinReach();
  // Contextual enter/exit button: visible when it can do something.
  actionEl.style.display = driving !== -1 || withinReach !== -1 ? 'block' : 'none';
  actionEl.textContent = driving !== -1 ? 'Exit' : 'Enter';

  if (playerObj) {
    playerObj.visible = driving === -1;
    playerObj.position.set(player.x, 0, player.z);
    playerObj.rotation.y = player.heading;
  }
  carObjs.forEach((obj, i) => {
    if (!obj) return;
    obj.position.set(cars[i].x, 0, cars[i].z);
    obj.rotation.y = cars[i].heading;
  });

  // Follow camera: behind and above, looking at the active body. viewYaw
  // eases toward its heading so the camera doesn't snap on turns. While
  // pointer-locked (ticket #10) the mouse owns the camera yaw directly and
  // the on-foot character faces the crosshair.
  const focus = activeBody();
  if (pointerLocked) {
    viewYaw -= input.aimDX * AIM_SENS;
    if (driving === -1) player.heading = viewYaw;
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
  camera.position.set(
    focus.x - Math.sin(viewYaw) * camDist,
    camHeight,
    focus.z - Math.cos(viewYaw) * camDist
  );
  camera.lookAt(focus.x, 1, focus.z);

  // The shadow frustum follows the player so the current Area is covered.
  sun.target.position.set(focus.x, 0, focus.z);
  sun.position.set(focus.x + 30, 50, focus.z + 20);
  sun.target.updateMatrixWorld();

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
      mesh = new THREE.Mesh(shotGeo, shotMat);
      scene.add(mesh);
      shotMeshes.set(shot, mesh);
    }
    mesh.position.set(shot.x, 1, shot.z);
  }

  // Objective text + puzzle dressing (ticket #5): the red rings spin, each
  // gate lifts out of the way once its puzzle solves and stays open.
  // Scaled by the frame's elapsed time so animation speed is display-refresh
  // independent.
  if (objectiveEl) {
    objectiveEl.textContent = chainObjectiveText(chain, level.config, driving !== -1 || withinReach !== -1);
  }
  rings.forEach((r, i) => {
    r.mesh.rotation.z += elapsed * 1.2;
    r.glow.intensity = chain.puzzles[i].solved ? 2 : 15;
  });
  gates.forEach((g, i) => {
    if (chain.puzzles[i].solved && g.lift < 1) {
      g.lift = Math.min(1, g.lift + elapsed * 1.2);
      g.group.position.y = g.lift * 3.2;
    }
  });

  updateHud(performance.now() / 1000);

  renderer.render(scene, camera);
}

// Debug handle for tests / console poking; not used by game logic. Live
// getters: loadLevel swaps the chain, cars and world for the Level played.
window.__game = {
  get player() { return player; },
  /** the Car being driven, else the nearest to the on-foot player */
  get car() { return cars[driving !== -1 ? driving : Math.max(nearestCarIndex(), 0)]; },
  get cars() { return cars; },
  gun,
  shots,
  get chain() { return chain; },
  /** the current Spine Area's puzzle state */
  get puzzle() { return chain.puzzles[chain.areaIndex]; },
  /** the current Spine Area config */
  get areaConfig() { return currentArea(); },
  get areaIndex() { return chain.areaIndex; },
  get level() { return level; },
  get config() { return level.config; },
  get progress() { return progress; },
  get screen() { return menu.screen; },
  get menu() { return menu; },
  startLevelById,
  openLevelSelect() { menu = play(menu); renderMenu(); },
  leaveLevelToSelect() { menu = leaveLevel(menu); renderMenu(); },
  get levelCompleted() { return levelCompleted; },
  get driving() { return driving !== -1; },
  get pointerLocked() { return desktop.locked(); },
  get gateOpen() { return chain.puzzles[chain.areaIndex].solved; },
  get drawCalls() { return renderer.info.render.calls; },
  scene,
};
requestAnimationFrame(frame);
