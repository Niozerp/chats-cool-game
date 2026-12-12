// Procedural surface/ground/road textures, stylized PBR material repair,
// zero-pass Fresnel rim hook, Ultra hero Car clearcoat, Low-tier Lambert pairs,
// and wreck styling (ADR-0008, tickets #9, #45, #50, #114, #116).
import * as THREE from 'three';

export const FRESNEL_RIM_CACHE_KEY = 'orbit-eats-fresnel-rim-v1';
export const TRIPLANAR_GROUND_CACHE_KEY = 'orbit-eats-triplanar-ground-v1';
export const DEFAULT_RIM_STRENGTH = 0.45;

// Shared Fresnel uniforms updated live across tiers and lighting phases without shader recompilation.
export const sharedRimUniforms = {
  uRimStrength: { value: DEFAULT_RIM_STRENGTH },
  uRimColor: { value: new THREE.Color(0xfff5db) },
};

export const MATERIAL_CLASS_PROFILES = Object.freeze({
  car: Object.freeze({
    roughness: 0.4,
    metalness: 0.08,
    rim: true,
    clearcoatEligible: true,
    castShadow: true,
    receiveShadow: true,
  }),
  blaster: Object.freeze({
    roughness: 0.42,
    metalness: 0.08,
    rim: true,
    clearcoatEligible: false,
    castShadow: true,
    receiveShadow: true,
  }),
  pickup: Object.freeze({
    roughness: 0.38,
    metalness: 0.1,
    rim: true,
    clearcoatEligible: false,
    castShadow: false,
    receiveShadow: false,
  }),
  zombie: Object.freeze({
    roughness: 0.82,
    metalness: 0,
    rim: true,
    clearcoatEligible: false,
    castShadow: false,
    receiveShadow: false,
  }),
  character: Object.freeze({
    roughness: 0.72,
    metalness: 0,
    rim: true,
    clearcoatEligible: false,
    castShadow: true,
    receiveShadow: true,
  }),
  building: Object.freeze({
    roughness: 0.9,
    metalness: 0,
    rim: false,
    clearcoatEligible: false,
    castShadow: true,
    receiveShadow: true,
  }),
  prop: Object.freeze({
    roughness: 0.9,
    metalness: 0,
    rim: false,
    clearcoatEligible: false,
    castShadow: false,
    receiveShadow: true,
  }),
  terrain: Object.freeze({
    roughness: 0.94,
    metalness: 0,
    rim: false,
    clearcoatEligible: false,
    castShadow: false,
    receiveShadow: true,
  }),
  road: Object.freeze({
    roughness: 0.9,
    metalness: 0,
    rim: false,
    clearcoatEligible: false,
    castShadow: false,
    receiveShadow: true,
  }),
});

export function setFresnelRimEnabled(enabled, strength = DEFAULT_RIM_STRENGTH) {
  sharedRimUniforms.uRimStrength.value = enabled ? strength : 0;
}

/**
 * Attach zero-pass view-space Fresnel rim lighting to a MeshStandardMaterial / MeshPhysicalMaterial.
 * Works identically on InstancedMesh and SkinnedMesh without extra draw calls.
 */
export function attachFresnelRim(mat) {
  if (!mat) return mat;
  if (mat.userData.fresnelRim && mat.customProgramCacheKey?.() === FRESNEL_RIM_CACHE_KEY) {
    return mat;
  }
  mat.userData.fresnelRim = true;
  mat.customProgramCacheKey = () => FRESNEL_RIM_CACHE_KEY;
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
  return mat;
}

/**
 * Clone a material while re-attaching any Fresnel rim shader hook dropped by Three's mat.clone().
 */
export function cloneMaterialWithHooks(mat) {
  const cloned = mat.clone();
  if (mat.userData?.fresnelRim) {
    attachFresnelRim(cloned);
  }
  return cloned;
}

const clearcoatCache = new WeakMap();
export function createHeroCarClearcoatMaterial(stdMat) {
  if (!stdMat) return stdMat;
  let phys = clearcoatCache.get(stdMat);
  if (!phys) {
    phys = new THREE.MeshPhysicalMaterial({
      name: stdMat.name,
      map: stdMat.map ?? null,
      color: stdMat.color ? stdMat.color.clone() : new THREE.Color(0xffffff),
      roughness: 0.36,
      metalness: 0.08,
      clearcoat: 0.58,
      clearcoatRoughness: 0.16,
      side: stdMat.side,
      transparent: stdMat.transparent,
      opacity: stdMat.opacity,
    });
    phys.userData.materialCategory = 'car';
    phys.userData.stdMat = stdMat;
    attachFresnelRim(phys);
    clearcoatCache.set(stdMat, phys);
  }
  return phys;
}

/**
 * Swap active hero Car meshes between clearcoat MeshPhysicalMaterial (Ultra only)
 * and standard satin MeshStandardMaterial (Low/Medium/High). Skips wrecked meshes.
 */
export function applyHeroCarClearcoat(root, enabled) {
  if (!root) return;
  root.traverse((o) => {
    if (!o.isMesh || !o.material || o.userData?.isHeadlight) return;
    if (Array.isArray(o.material)) {
      o.material = o.material.map((m) => swapSingleClearcoat(m, enabled));
    } else {
      o.material = swapSingleClearcoat(o.material, enabled);
    }
  });
}

function swapSingleClearcoat(mat, enabled) {
  if (!mat || mat.userData?.isWreckDarkened) return mat;
  if (enabled) {
    if (mat.isMeshPhysicalMaterial && mat.userData?.stdMat) return mat;
    return createHeroCarClearcoatMaterial(mat);
  }
  if (mat.isMeshPhysicalMaterial && mat.userData?.stdMat) {
    return mat.userData.stdMat;
  }
  return mat;
}

const lambertCache = new WeakMap();
export function createLambertPair(pbrMat) {
  if (!pbrMat || pbrMat.isMeshLambertMaterial) return pbrMat;
  if (pbrMat.userData?.lambertMat) return pbrMat.userData.lambertMat;
  let lambert = lambertCache.get(pbrMat);
  if (!lambert) {
    lambert = new THREE.MeshLambertMaterial({
      name: pbrMat.name,
      map: pbrMat.map ?? null,
      color: pbrMat.color ? pbrMat.color.clone() : new THREE.Color(0xffffff),
      side: pbrMat.side,
      transparent: pbrMat.transparent,
      opacity: pbrMat.opacity,
      alphaTest: pbrMat.alphaTest,
      vertexColors: pbrMat.vertexColors,
      polygonOffset: pbrMat.polygonOffset,
      polygonOffsetFactor: pbrMat.polygonOffsetFactor,
      polygonOffsetUnits: pbrMat.polygonOffsetUnits,
    });
    lambert.userData.materialCategory = pbrMat.userData?.materialCategory ?? 'prop';
    lambert.userData.pbrMat = pbrMat;
    pbrMat.userData.lambertMat = lambert;
    lambertCache.set(pbrMat, lambert);
  }
  return lambert;
}

const surfaceTexCache = new Map();
export function surfaceTexFor(matName, hexColor) {
  if (typeof document === 'undefined') return null;
  const key = `${matName}|${hexColor}`;
  if (surfaceTexCache.has(key)) return surfaceTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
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
 * Repair Kenney GLB materials: convert unlit/basic to stylized MeshStandardMaterial,
 * assign procedural micro-grain textures to color-only materials, apply class-tuned
 * satin/matte PBR roughness, and attach zero-pass Fresnel rim on dynamic classes.
 * @param {import('three').Object3D} root
 * @param {{ category?: string }} [opts]
 */
export function repairMaterials(root, opts = {}) {
  const category = opts?.category ?? 'prop';
  const profile = MATERIAL_CLASS_PROFILES[category] ?? MATERIAL_CLASS_PROFILES.prop;
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.castShadow = profile.castShadow;
    o.receiveShadow = profile.receiveShadow;
    const m = o.material;
    const fallbackMap = m.map ?? surfaceTexFor(m.name, m.color ? m.color.getHexString() : 'ffffff');
    let targetMat = m;
    if (m.isMeshBasicMaterial || m.isMeshUnlitMaterial) {
      targetMat = new THREE.MeshStandardMaterial({
        name: m.name,
        map: fallbackMap,
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        roughness: profile.roughness,
        metalness: profile.metalness,
        side: m.side,
      });
      o.material = targetMat;
    } else {
      if (!m.map && fallbackMap) m.map = fallbackMap;
      m.roughness = profile.roughness;
      m.metalness = profile.metalness;
      m.needsUpdate = true;
    }
    targetMat.userData.materialCategory = category;
    targetMat.userData.fresnelRim = Boolean(profile.rim);
    if (profile.rim) {
      attachFresnelRim(targetMat);
    }
  });
}

const groundTexCache = new Map();
export function groundTexFor(hexColor, tiles = 48) {
  if (typeof document === 'undefined') return null;
  const key = `${hexColor}|${tiles}`;
  if (groundTexCache.has(key)) return groundTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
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

function attachTriplanarGroundHook(mat) {
  mat.customProgramCacheKey = () => TRIPLANAR_GROUND_CACHE_KEY;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTileScale = { value: GROUND_TILE_SCALE };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying highp vec3 vPlanetWorldPos;`,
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
varying highp vec3 vPlanetWorldPos;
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
  return mat;
}

export function createGroundMaterials(groundColor) {
  const map = groundTexFor(groundColor, 1);
  const groundMatPbr = new THREE.MeshStandardMaterial({
    map,
    vertexColors: true,
    roughness: MATERIAL_CLASS_PROFILES.terrain.roughness,
    metalness: 0,
  });
  groundMatPbr.userData.materialCategory = 'terrain';
  groundMatPbr.userData.fresnelRim = false;
  attachTriplanarGroundHook(groundMatPbr);

  const groundMatLambert = new THREE.MeshLambertMaterial({
    map,
    vertexColors: true,
  });
  groundMatLambert.userData.materialCategory = 'terrain';
  groundMatLambert.userData.fresnelRim = false;
  attachTriplanarGroundHook(groundMatLambert);

  groundMatPbr.userData.lambertMat = groundMatLambert;
  groundMatLambert.userData.pbrMat = groundMatPbr;
  return { groundMat: groundMatPbr, groundMatPbr, groundMatLambert };
}

export function createGroundMaterial(groundColor) {
  return createGroundMaterials(groundColor).groundMatPbr;
}

export function createRoadTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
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
  const roadTex = createRoadTexture();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: MATERIAL_CLASS_PROFILES.road.roughness,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  roadMat.userData.materialCategory = 'road';
  roadMat.userData.fresnelRim = false;
  const roadMatLambert = createLambertPair(roadMat);

  const townPadMat = new THREE.MeshStandardMaterial({
    color: 0x4b5363,
    roughness: MATERIAL_CLASS_PROFILES.road.roughness,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  townPadMat.userData.materialCategory = 'road';
  townPadMat.userData.fresnelRim = false;
  const townPadMatLambert = createLambertPair(townPadMat);

  return { roadMat, townPadMat, roadMatLambert, townPadMatLambert };
}

const wreckMaterialCache = new WeakMap();
export function darkenMaterial(mat) {
  const base = mat?.userData?.stdMat ?? mat;
  let darkened = wreckMaterialCache.get(base);
  if (!darkened) {
    darkened = cloneMaterialWithHooks(base);
    if (darkened.color) darkened.color.multiplyScalar(0.32);
    darkened.userData.isWreckDarkened = true;
    wreckMaterialCache.set(base, darkened);
  }
  return darkened;
}
