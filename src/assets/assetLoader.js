// 3-tier GLB asset loader with in-flight Promise deduplication, bounded
// concurrency, safe static scene cloning, Tier 1 progress reporting, and
// Tier 2 low-priority background prefetch (ADR-0010, ticket #113).
import { resolveAssetUrl } from './assetIndex.js';

/**
 * Tier 1 Run-critical GLB assets (~1.8 MB raw): required before the first
 * playable frame on a cold visit. Remaining cars, shop guns, customers,
 * houses, countryside, and biome props stream in Tier 2.
 */
export const TIER_1_ASSETS = Object.freeze([
  'character-a',
  'vehicle-suv',
  'blaster-a',
  'blaster-l',
  'zombie-a',
  'item-coin-gold',
  'building-type-t',
  'building-type-k',
  'building-type-m',
  'building-type-n',
  'building-type-a',
  'building-type-b',
  'fence',
  'path-long',
  'tree-large',
  'tree-small',
]);

/**
 * Create a deduplicating, priority-queued asset loader.
 * @param {{
 *   assetIndex: { resolve(name: string): { path: string, scale: number } },
 *   loadUrl: (url: string) => Promise<any>,
 *   baseUrl?: string,
 *   maxConcurrency?: number,
 *   backgroundConcurrency?: number,
 * }} options
 */
export function createAssetLoader({
  assetIndex,
  loadUrl,
  baseUrl = import.meta.env?.BASE_URL ?? '/',
  maxConcurrency = 6,
  backgroundConcurrency = 4,
}) {
  /** @type {Map<string, Promise<{ name: string, gltf: any, scale: number }>>} */
  const cache = new Map();
  /** @type {Set<string>} */
  const loadedNames = new Set();
  /** @type {Array<{ name: string, priority: 'high' | 'low', start: () => void }>} */
  const highQueue = [];
  /** @type {Array<{ name: string, priority: 'high' | 'low', start: () => void }>} */
  const lowQueue = [];
  /** @type {Map<string, { name: string, priority: 'high' | 'low', start: () => void }>} */
  const queuedByName = new Map();

  let activeHigh = 0;
  let activeLow = 0;

  function drain() {
    while (activeHigh + activeLow < maxConcurrency && highQueue.length > 0) {
      const job = highQueue.shift();
      queuedByName.delete(job.name);
      activeHigh++;
      job.start();
    }
    while (
      activeHigh + activeLow < maxConcurrency &&
      activeLow < backgroundConcurrency &&
      lowQueue.length > 0
    ) {
      const job = lowQueue.shift();
      queuedByName.delete(job.name);
      activeLow++;
      job.start();
    }
  }

  function promoteIfQueued(name) {
    const job = queuedByName.get(name);
    if (!job || job.priority === 'high') return;
    const idx = lowQueue.indexOf(job);
    if (idx >= 0) lowQueue.splice(idx, 1);
    job.priority = 'high';
    highQueue.push(job);
    drain();
  }

  /**
   * Load a logical asset once (deduplicating concurrent and repeat calls).
   * @param {string} name
   * @param {{ priority?: 'high' | 'low' }} [options]
   */
  function load(name, options = {}) {
    const priority = options.priority === 'low' ? 'low' : 'high';
    const existing = cache.get(name);
    if (existing) {
      if (priority === 'high') promoteIfQueued(name);
      return existing;
    }

    const { path, scale } = assetIndex.resolve(name);
    const url = resolveAssetUrl(path, baseUrl);

    const promise = new Promise((resolvePromise, rejectPromise) => {
      const job = {
        name,
        priority,
        start() {
          let req;
          try {
            req = Promise.resolve(loadUrl(url));
          } catch (err) {
            req = Promise.reject(err);
          }
          const finish = () => {
            if (job.priority === 'high') activeHigh--;
            else activeLow--;
            drain();
          };
          req.then(
            (gltf) => {
              loadedNames.add(name);
              finish();
              resolvePromise({ name, gltf, scale });
            },
            (err) => {
              cache.delete(name);
              finish();
              rejectPromise(err);
            }
          );
        },
      };
      queuedByName.set(name, job);
      if (priority === 'high') highQueue.push(job);
      else lowQueue.push(job);
      drain();
    });

    cache.set(name, promise);
    return promise;
  }

  /**
   * Load an asset and return an independent cloned scene graph so multiple
   * static consumers never reparent the same gltf.scene instance.
   * @param {string} name
   * @param {{ priority?: 'high' | 'low' }} [options]
   */
  async function loadSceneClone(name, options = {}) {
    const result = await load(name, options);
    return {
      name: result.name,
      gltf: result.gltf,
      scale: result.scale,
      scene: result.gltf.scene.clone(true),
    };
  }

  /**
   * Preload a batch of assets (Tier 1) and report progress from 0 to 100%.
   * @param {string[]} names
   * @param {{ onProgress?: (info: { loaded: number, total: number, percent: number, name: string | null }) => void, priority?: 'high' | 'low', onError?: (name: string, err: unknown) => void }} [options]
   */
  async function preloadTier(names, options = {}) {
    const unique = [...new Set(names)];
    const total = unique.length;
    const onProgress = options.onProgress;
    const priority = options.priority ?? 'high';

    if (total === 0) {
      onProgress?.({ loaded: 0, total: 0, percent: 100, name: null });
      return { loaded: 0, failed: 0, total: 0 };
    }

    let loaded = 0;
    let failed = 0;
    onProgress?.({ loaded: 0, total, percent: 0, name: null });

    await Promise.all(
      unique.map((name) =>
        load(name, { priority })
          .then(() => {
            loaded++;
            onProgress?.({
              loaded,
              total,
              percent: Math.round(((loaded + failed) / total) * 100),
              name,
            });
          })
          .catch((err) => {
            failed++;
            options.onError?.(name, err);
            onProgress?.({
              loaded,
              total,
              percent: Math.round(((loaded + failed) / total) * 100),
              name,
            });
          })
      )
    );

    return { loaded, failed, total };
  }

  /**
   * Low-priority background prefetch (Tier 2). Yields to high-priority loads.
   * @param {string[]} names
   * @param {{ onEach?: (result: { name: string, gltf: any, scale: number }) => void, onError?: (name: string, err: unknown) => void }} [options]
   */
  async function prefetchBackground(names, options = {}) {
    const unique = [...new Set(names)];
    await Promise.all(
      unique.map((name) =>
        load(name, { priority: 'low' })
          .then((result) => {
            options.onEach?.(result);
          })
          .catch((err) => {
            options.onError?.(name, err);
          })
      )
    );
  }

  return {
    load,
    loadSceneClone,
    preloadTier,
    prefetchBackground,
    isLoaded(name) {
      return loadedNames.has(name);
    },
    getLoadedCount() {
      return loadedNames.size;
    },
  };
}
