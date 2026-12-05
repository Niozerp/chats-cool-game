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
import { BOUNDS, roadTiles, props } from './streetLayout.js';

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
  actionEl.style.display = driving || (!driving && nearCar(player, car)) ? 'block' : 'none';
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

  renderer.render(scene, camera);
}

// Debug handle for tests / console poking; not used by game logic.
window.__game = { player, car, get driving() { return driving; }, scene };
requestAnimationFrame(frame);
