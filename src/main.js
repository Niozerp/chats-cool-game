// Render shell: three.js scene, GLB loading, street layout, follow camera.
// All game rules live in the logic layer (src/); this file stays thin.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadAssetIndex } from './assetIndex.js';
import { createInputState, keyboardBackend } from './input.js';
import { touchBackend } from './touchControls.js';
import { createPlayerState, stepPlayer, clampToBounds } from './player.js';

const FIXED_DT = 1 / 60;
const STREET = {
  // data-driven street slice: road runs along z, houses on both sides
  length: 40, // z extent (road tiles are ~4m each)
  halfRoadWidth: 4,
};
const BOUNDS = {
  minX: -STREET.halfRoadWidth - 6,
  maxX: STREET.halfRoadWidth + 6,
  minZ: -STREET.length / 2,
  maxZ: STREET.length / 2,
};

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
let cameraYaw = 0;

const loader = new GLTFLoader();
const assets = await loadAssetIndex();

function place(name, x, z, rotY = 0, scale = 1) {
  loader.load(
    assets.resolve(name),
    (gltf) => {
      const obj = gltf.scene;
      obj.position.set(x, 0, z);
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

// Street: road strip along z. Suburban kit paths sit beside it; simplest
// reliable look is a dark road mesh + kit props (trees, fences, buildings).
const road = new THREE.Mesh(
  new THREE.PlaneGeometry(STREET.halfRoadWidth * 2, STREET.length),
  new THREE.MeshLambertMaterial({ color: 0x4a4a52 })
);
road.rotation.x = -Math.PI / 2;
road.position.y = 0.02;
road.receiveShadow = true;
scene.add(road);

for (let z = -STREET.length / 2 + 4; z <= STREET.length / 2 - 4; z += 8) {
  place('tree-large', -STREET.halfRoadWidth - 4, z + 2);
  place('tree-small', STREET.halfRoadWidth + 4, z - 2);
}
for (let z = -STREET.length / 2 + 6; z <= STREET.length / 2 - 6; z += 16) {
  place('building-type-a', -STREET.halfRoadWidth - 12, z);
  place('building-type-c', STREET.halfRoadWidth + 12, z + 8);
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
  while (acc >= FIXED_DT) {
    stepPlayer(player, input, FIXED_DT, cameraYaw);
    clampToBounds(player, BOUNDS);
    acc -= FIXED_DT;
  }

  if (playerObj) {
    playerObj.position.set(player.x, 0, player.z);
    playerObj.rotation.y = player.heading;
  }

  // Follow camera: behind and above, looking at the player. cameraYaw is the
  // direction the camera looks, so input forward = away from camera.
  cameraYaw = player.heading;
  const camDist = 8;
  const camHeight = 5;
  camera.position.set(
    player.x - Math.sin(cameraYaw) * camDist,
    camHeight,
    player.z - Math.cos(cameraYaw) * camDist
  );
  camera.lookAt(player.x, 1, player.z);

  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
