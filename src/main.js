// Render shell: three.js scene, GLB loading, street layout, follow camera.
// All game rules live in the logic layer (src/); this file stays thin.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadAssetIndex } from './assetIndex.js';
import { createInputState, keyboardBackend } from './input.js';
import { touchBackend } from './touchControls.js';
import { createPlayerState, stepPlayer, clampToBounds } from './player.js';
import {
  createCarState,
  stepCar,
  clampCarToBounds,
  nearCar,
  exitPosition,
} from './carModel.js';
import {
  createGunState,
  stepGun,
  tryFire,
  stepProjectiles,
  detectHits,
  AMMO_MAX,
  RELOAD_TIME,
} from './gun.js';
import { BOUNDS, roadTiles, props, targets } from './streetLayout.js';

const FIXED_DT = 1 / 60;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb); // daytime sky
scene.fog = new THREE.Fog(0x87ceeb, 60, 140);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// Daytime lighting: sun + soft sky fill
const sun = new THREE.DirectionalLight(0xfff2d0, 2.2);
sun.position.set(30, 50, 20);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -40;
sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40;
sun.shadow.camera.bottom = -40;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0));

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshLambertMaterial({ color: 0x7aa35c }) // grass
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Input: both backends write one shared state
const input = createInputState();
keyboardBackend(input);
const stickEl = document.getElementById('stick');
if (stickEl) touchBackend(input, stickEl);

const player = createPlayerState(0, 0, 0);
let playerObj = null;
let viewYaw = 0;

// The car sits by the roadside; the player starts on foot (ticket #3).
const car = createCarState(4, -8, 0);
let carObj = null;
let driving = false;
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
const targetObjs = new Map(); // layout target -> { obj, respawnAt }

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
    hudEl.textContent = `Ammo ${gun.ammo}/${AMMO_MAX}${cool}`;
    hudEl.style.background = 'rgba(0, 0, 0, 0.45)';
  }
  if (nowS < hudFlashUntil) hudEl.textContent = 'HIT!';
}

const loader = new GLTFLoader();
const assets = await loadAssetIndex();

function place({ name, x, z, y = 0, rotY = 0, scale = 1 }) {
  loader.load(
    assets.resolve(name),
    (gltf) => {
      const obj = gltf.scene;
      obj.position.set(x, y, z);
      obj.rotation.y = rotY;
      obj.scale.setScalar(scale);
      obj.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      scene.add(obj);
    },
    undefined,
    (err) => console.error(`failed to load ${name}:`, err)
  );
}

// Street from the data-driven layout
for (const tile of roadTiles) place(tile);
for (const prop of props) place(prop);

// Shootable fence markers (ticket #4): render each and track hit state.
for (const t of targets) {
  loader.load(
    assets.resolve(t.name),
    (gltf) => {
      const obj = gltf.scene;
      obj.position.set(t.x, 0, t.z);
      obj.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      scene.add(obj);
      targetObjs.set(t, { obj, respawnAt: 0 });
    },
    undefined,
    (err) => console.error(`failed to load target ${t.name}:`, err)
  );
}

// Load the player character and keep the handle for the follow camera
loader.load(
  assets.resolve('character-a'),
  (gltf) => {
    playerObj = gltf.scene;
    playerObj.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    scene.add(playerObj);
  },
  undefined,
  (err) => console.error('failed to load character-a:', err)
);

// Load the toy car (ticket #3)
loader.load(
  assets.resolve('vehicle-suv'),
  (gltf) => {
    carObj = gltf.scene;
    // Kenney toy-car-kit vehicles are true toy scale (~0.9m); size up to
    // human-scale proportions so it reads next to the character and road.
    carObj.scale.setScalar(3);
    carObj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    scene.add(carObj);
  },
  undefined,
  (err) => console.error('failed to load vehicle-suv:', err)
);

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

// Fixed-timestep simulation, render at whatever rate the display gives
let acc = 0;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let elapsed = (now - last) / 1000;
  last = now;
  if (elapsed > 0.25) elapsed = 0.25; // tab-back guard
  acc += elapsed;
  while (acc >= FIXED_DT) {
    if (driving) {
      stepCar(car, { throttle: input.moveZ, steer: input.moveX }, FIXED_DT);
      clampCarToBounds(car, BOUNDS);
    } else {
      stepPlayer(player, input, FIXED_DT, viewYaw);
      clampToBounds(player, BOUNDS);
    }

    // Gun: fire from the active body's pose (ticket #4). From the car the
    // heading includes the drift angle, so a slide shapes where shots go.
    stepGun(gun, FIXED_DT);
    if (input.fire) {
      const body = driving ? car : player;
      const shot = tryFire(gun, body.x, body.z, Math.sin(body.heading), Math.cos(body.heading));
      if (shot) shots.push(shot);
    }
    stepProjectiles(shots, FIXED_DT);
    const live = targets.filter((t) => !targetObjs.get(t)?.respawnAt);
    const { hits, remaining } = detectHits(shots, live);
    shots.length = 0;
    shots.push(...remaining);
    const nowS = performance.now() / 1000;
    for (const t of hits) {
      const rec = targetObjs.get(t);
      if (rec && !rec.respawnAt) {
        rec.respawnAt = nowS + 1.5;
        rec.obj.position.y = -2; // knocked down
        hudFlashUntil = nowS + 0.5;
      }
    }
    for (const t of targets) {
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
        player.x = Math.min(Math.max(spot.x, BOUNDS.minX), BOUNDS.maxX);
        player.z = Math.min(Math.max(spot.z, BOUNDS.minZ), BOUNDS.maxZ);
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
    playerObj.position.set(player.x, 0, player.z);
    playerObj.rotation.y = player.heading;
  }
  if (carObj) {
    carObj.position.set(car.x, 0, car.z);
    carObj.rotation.y = car.heading;
  }

  // Follow camera: behind and above, looking at the active body. viewYaw
  // eases toward its heading so the camera doesn't snap on turns.
  const focus = driving ? car : player;
  viewYaw += shortestAngle(viewYaw, focus.heading) * Math.min(1, elapsed * 4);
  const camDist = 8;
  const camHeight = 5;
  camera.position.set(
    focus.x - Math.sin(viewYaw) * camDist,
    camHeight,
    focus.z - Math.cos(viewYaw) * camDist
  );
  camera.lookAt(focus.x, 1, focus.z);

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

  updateHud(performance.now() / 1000);

  renderer.render(scene, camera);
}

// Debug handle for tests / console poking; not used by game logic.
window.__game = {
  player,
  car,
  gun,
  shots,
  get driving() { return driving; },
  scene,
};
requestAnimationFrame(frame);
