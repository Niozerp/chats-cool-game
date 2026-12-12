// Procedural surface/ground/road textures, GLB material repair, and wreck styling
// (tickets #9, #45, #50, #114). Extensible category hook for #116 stylized PBR.
import * as THREE from 'three';

const surfaceTexCache = new Map();
export function surfaceTexFor(matName, hexColor) {
  const key = `${matName}|${hexColor}`;
  if (surfaceTexCache.has(key)) return surfaceTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const name = (matName || '').toLowerCase();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  if (name.includes('road')) {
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

/**
 * Repair Kenney GLB materials (convert unlit/basic to lit MeshStandardMaterial,
 * assign procedural micro-grain textures to color-only materials).
 * Accepts optional `{ category }` tag ('car', 'blaster', 'pickup', 'zombie',
 * 'character', 'building', 'prop') as the #116 stylized PBR extension point.
 * @param {import('three').Object3D} root
 * @param {{ category?: string }} [opts]
 */
export function repairMaterials(root, opts = {}) {
  const category = opts?.category ?? 'prop';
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
      o.material.userData.materialCategory = category;
    } else {
      if (!m.map) m.map = fallbackMap;
      m.roughness = 1;
      m.metalness = 0;
      m.userData.materialCategory = category;
      m.needsUpdate = true;
    }
  });
}

const groundTexCache = new Map();
export function groundTexFor(hexColor, tiles = 48) {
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

const GROUND_TILE_SCALE = 48 / 320;
export function createGroundMaterial(groundColor) {
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTexFor(groundColor, 1),
    vertexColors: true,
    roughness: 1,
    metalness: 0,
  });
  groundMat.userData.materialCategory = 'terrain';
  groundMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTileScale = { value: GROUND_TILE_SCALE };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPlanetWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vPlanetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPlanetWorldPos;
uniform float uTileScale;`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
        vec3 triN = abs(normalize(vPlanetWorldPos));
        vec3 triW = pow(triN, vec3(4.0));
        triW /= max(triW.x + triW.y + triW.z, 1e-5);
        vec4 tx = texture2D(map, vPlanetWorldPos.zy * uTileScale);
        vec4 ty = texture2D(map, vPlanetWorldPos.xz * uTileScale);
        vec4 tz = texture2D(map, vPlanetWorldPos.xy * uTileScale);
        diffuseColor *= tx * triW.x + ty * triW.y + tz * triW.z;
      #endif`,
      );
  };
  return groundMat;
}

export function createRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3d4452';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 52 + ((i * 37) % 28);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
    ctx.fillRect((i * 29) % 128, (i * 53) % 128, 2, 2);
  }
  ctx.fillStyle = '#c8d0dc';
  ctx.fillRect(0, 0, 6, 128);
  ctx.fillRect(122, 0, 6, 128);
  ctx.fillStyle = '#f4c542';
  ctx.fillRect(61, 16, 6, 48);
  ctx.fillRect(61, 80, 6, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRoadMaterials() {
  const roadMat = new THREE.MeshStandardMaterial({
    map: createRoadTexture(),
    roughness: 0.95,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const townPadMat = new THREE.MeshStandardMaterial({
    color: 0x4b5363,
    roughness: 0.95,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  return { roadMat, townPadMat };
}

const wreckMaterialCache = new WeakMap();
export function darkenMaterial(mat) {
  let darkened = wreckMaterialCache.get(mat);
  if (!darkened) {
    darkened = mat.clone();
    if (darkened.color) darkened.color.multiplyScalar(0.32);
    wreckMaterialCache.set(mat, darkened);
  }
  return darkened;
}
