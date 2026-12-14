// Centralized GLB asset consumer registry, multi-material template merger,
// and 3-tier loading orchestrator (ADR-0010, tickets #113, #114).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ALL_BREAKABLE_ASSETS } from '../game/breakables.js';
import { COUNTRYSIDE_PROP_ASSETS, TOWN_BUILDING_ASSETS } from '../game/planetGenerator.js';
import { TIER_1_ASSETS, createAssetLoader } from './assetLoader.js';
import { getAllBiomeAssetKeys } from './biomeAssets.js';

export const ALL_TOWN_PROP_ASSETS = [
  ...new Set([
    ...TOWN_BUILDING_ASSETS.houses,
    ...TOWN_BUILDING_ASSETS.farmhouses,
    TOWN_BUILDING_ASSETS.restaurant,
    TOWN_BUILDING_ASSETS.gunShop,
    TOWN_BUILDING_ASSETS.garage,
    TOWN_BUILDING_ASSETS.mechanic,
    ...TOWN_BUILDING_ASSETS.trees,
    TOWN_BUILDING_ASSETS.fence,
    TOWN_BUILDING_ASSETS.path,
    ...TOWN_BUILDING_ASSETS.customers,
    ...COUNTRYSIDE_PROP_ASSETS.groves,
    ...COUNTRYSIDE_PROP_ASSETS.rocks,
    ...COUNTRYSIDE_PROP_ASSETS.landmarks,
    ...ALL_BREAKABLE_ASSETS,
    ...getAllBiomeAssetKeys(),
  ]),
];

/**
 * Merge a GLB scene's sub-meshes per material into instancing-ready geometry parts
 * so multi-material GLBs retain every material without dropping parts.
 * @param {import('three').Object3D} root
 * @param {number} scale
 */
export function extractMergedTemplate(root, scale) {
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  if (meshes.length === 0) return null;

  const byMaterial = new Map();
  for (const m of meshes) {
    let list = byMaterial.get(m.material);
    if (!list) {
      list = [];
      byMaterial.set(m.material, list);
    }
    list.push(m);
  }

  const parts = [];
  for (const [material, groupMeshes] of byMaterial) {
    const geos = groupMeshes.map((o) => {
      o.updateWorldMatrix(true, false);
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      if (o.matrixWorld.determinant() < 0) {
        const pos = g.getAttribute('position');
        if (pos) {
          for (const attrName of Object.keys(g.attributes)) {
            const attr = g.getAttribute(attrName);
            const itemSize = attr.itemSize;
            const arr = attr.array;
            for (let i = 0; i + 2 < pos.count; i += 3) {
              const i1 = (i + 1) * itemSize;
              const i2 = (i + 2) * itemSize;
              for (let k = 0; k < itemSize; k++) {
                const tmp = arr[i1 + k];
                arr[i1 + k] = arr[i2 + k];
                arr[i2 + k] = tmp;
              }
            }
            attr.needsUpdate = true;
          }
        }
      }
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
          g.deleteAttribute(attr);
        }
      }
      return g;
    });

    if (geos.length === 1) {
      parts.push({ geometry: geos[0], material });
      continue;
    }

    const firstKey = Object.keys(geos[0].attributes).sort().join(',');
    const allCompatible = geos.every(
      (g) => Object.keys(g.attributes).sort().join(',') === firstKey,
    );
    const merged = allCompatible ? mergeGeometries(geos, false) : null;
    if (merged) {
      for (const g of geos) g.dispose();
      parts.push({ geometry: merged, material });
    } else {
      for (const g of geos) {
        parts.push({ geometry: g, material });
      }
    }
  }

  if (parts.length === 0) return null;
  return {
    geometry: parts[0].geometry,
    material: parts[0].material,
    parts,
    scale,
  };
}

/**
 * Create the 3-tier GLB model loader and consumer registry.
 * @param {{
 *   assetIndex: ReturnType<import('./assetIndex.js').createAssetIndex>,
 *   gltfLoader?: GLTFLoader,
 *   baseUrl?: string,
 *   onProgress?: (info: { loaded: number, total: number, percent: number, name: string | null }) => void,
 *   onTier1Start?: () => void,
 *   onTier1Finish?: () => void,
 * }} options
 */
export function createModelLoader({
  assetIndex,
  gltfLoader = new GLTFLoader(),
  baseUrl = import.meta.env?.BASE_URL ?? '/',
  onProgress = null,
}) {
  const assetLoader = createAssetLoader({
    assetIndex,
    loadUrl: (url) => gltfLoader.loadAsync(url),
    baseUrl,
    maxConcurrency: 6,
    backgroundConcurrency: 4,
  });

  /** @type {Map<string, Array<{ onDone: (gltf: any, scale: number) => void, errorLabel?: string }>>} */
  const assetHandlers = new Map();
  /** @type {Set<string>} */
  const deliveredAssets = new Set();

  let tier1Ready = false;
  let tier1Promise = Promise.resolve();

  function registerAssetConsumer(name, onDone, errorLabel) {
    let list = assetHandlers.get(name);
    if (!list) {
      list = [];
      assetHandlers.set(name, list);
    }
    list.push({ onDone, errorLabel });
  }

  function deliverAsset(name, gltf, scale) {
    if (deliveredAssets.has(name)) return;
    deliveredAssets.add(name);
    const list = assetHandlers.get(name);
    if (!list) return;
    for (const h of list) {
      h.onDone(gltf, scale);
    }
  }

  function logAssetError(name, err) {
    const label = assetHandlers.get(name)?.[0]?.errorLabel ?? `failed to load ${name}:`;
    console.error(label, err);
  }

  function startTieredLoading({ checkpointCarAsset = null } = {}) {
    const tier1Names = [
      ...new Set([
        ...TIER_1_ASSETS,
        ...(checkpointCarAsset ? [checkpointCarAsset] : []),
      ]),
    ].filter((name) => assetHandlers.has(name));
    const tier1Set = new Set(tier1Names);
    const tier2Names = [...assetHandlers.keys()].filter((name) => !tier1Set.has(name));

    for (const name of tier1Names) {
      assetLoader
        .load(name, { priority: 'high' })
        .then(({ gltf, scale }) => deliverAsset(name, gltf, scale))
        .catch((err) => logAssetError(name, err));
    }
    tier1Promise = assetLoader
      .preloadTier(tier1Names, {
        onProgress: onProgress ?? undefined,
        onError: logAssetError,
      })
      .then(() => {
        tier1Ready = true;
        void assetLoader.prefetchBackground(tier2Names, {
          onEach: ({ name, gltf, scale }) => deliverAsset(name, gltf, scale),
          onError: logAssetError,
        });
      });
    return tier1Promise;
  }

  return {
    assetLoader,
    assetIndex,
    registerAssetConsumer,
    deliverAsset,
    logAssetError,
    startTieredLoading,
    isTier1Ready() {
      return tier1Ready;
    },
    waitForTier1() {
      return tier1Promise;
    },
  };
}
