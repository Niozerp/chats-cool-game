import { describe, expect, it } from 'vitest';
import { createAssetIndex } from '../src/assets/assetIndex.js';
import { TIER_1_ASSETS, createAssetLoader } from '../src/assets/assetLoader.js';

function makeFakeScene(id) {
  return {
    id,
    clone(deep) {
      return { id, cloned: true, deep: Boolean(deep) };
    },
  };
}

function makeManifest(names) {
  return {
    kit: names.map((name) => ({
      name,
      path: `assets/kit/${name}.a1b2c3d4.glb`,
      hash: 'a1b2c3d4',
      scale: 2,
    })),
  };
}

describe('createAssetLoader', () => {
  it('deduplicates concurrent and repeat requests for the same asset name', async () => {
    const calls = [];
    const resolvers = new Map();
    const loadUrl = (url) => {
      calls.push(url);
      return new Promise((resolve) => {
        resolvers.set(url, resolve);
      });
    };

    const assetIndex = createAssetIndex(makeManifest(['blaster-a']));
    const loader = createAssetLoader({ assetIndex, loadUrl, baseUrl: '/chats-cool-game/' });

    const p1 = loader.load('blaster-a');
    const p2 = loader.load('blaster-a');
    expect(calls).toEqual(['/chats-cool-game/assets/kit/blaster-a.a1b2c3d4.glb']);

    const fakeGltf = { scene: makeFakeScene('blaster-a') };
    resolvers.get(calls[0])(fakeGltf);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.gltf).toBe(fakeGltf);
    expect(r2.gltf).toBe(fakeGltf);
    expect(r1.scale).toBe(2);

    // Subsequent load reuses cache without issuing another network fetch.
    const r3 = await loader.load('blaster-a');
    expect(r3.gltf).toBe(fakeGltf);
    expect(calls).toHaveLength(1);
    expect(loader.isLoaded('blaster-a')).toBe(true);
  });

  it('returns independent cloned scenes from loadSceneClone so callers never reparent a shared gltf.scene', async () => {
    const sharedScene = makeFakeScene('blaster-l');
    const assetIndex = createAssetIndex(makeManifest(['blaster-l']));
    const loader = createAssetLoader({
      assetIndex,
      loadUrl: async () => ({ scene: sharedScene }),
      baseUrl: '/',
    });

    const [a, b] = await Promise.all([
      loader.loadSceneClone('blaster-l'),
      loader.loadSceneClone('blaster-l'),
    ]);
    expect(a.scene).not.toBe(sharedScene);
    expect(b.scene).not.toBe(sharedScene);
    expect(a.scene).not.toBe(b.scene);
    expect(a.scene.deep).toBe(true);
    expect(b.scale).toBe(2);
  });

  it('enforces bounded concurrency and reports Tier 1 preload progress from 0 to 100%', async () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    let active = 0;
    let peakActive = 0;
    const pending = [];

    const loadUrl = (url) => {
      active++;
      peakActive = Math.max(peakActive, active);
      return new Promise((resolve) => {
        pending.push(() => {
          active--;
          resolve({ scene: makeFakeScene(url) });
        });
      });
    };

    const assetIndex = createAssetIndex(makeManifest(names));
    const loader = createAssetLoader({ assetIndex, loadUrl, baseUrl: '/', maxConcurrency: 2 });

    const progressEvents = [];
    const tierPromise = loader.preloadTier(['a', 'b', 'c', 'd', 'e', 'a'], {
      onProgress: (ev) => progressEvents.push(ev),
    });

    // Only 2 loads should be active concurrently.
    expect(peakActive).toBe(2);
    expect(pending).toHaveLength(2);

    while (pending.length > 0) {
      const finish = pending.shift();
      finish();
      await Promise.resolve();
      await Promise.resolve();
    }

    const summary = await tierPromise;
    expect(peakActive).toBe(2);
    expect(summary).toEqual({ loaded: 5, failed: 0, total: 5 });
    expect(progressEvents[0]).toMatchObject({ loaded: 0, total: 5, percent: 0 });
    expect(progressEvents.at(-1)).toMatchObject({ loaded: 5, total: 5, percent: 100 });
  });

  it('prioritizes high-priority loads ahead of queued background prefetch items and allows retry after failure', async () => {
    const order = [];
    const gates = [];
    let failOnce = true;

    const loadUrl = (url) => {
      order.push(url);
      if (url.includes('/flaky.') && failOnce) {
        failOnce = false;
        return Promise.reject(new Error('network blip'));
      }
      return new Promise((resolve) => {
        gates.push(() => resolve({ scene: makeFakeScene(url) }));
      });
    };

    const assetIndex = createAssetIndex(makeManifest(['bg1', 'bg2', 'bg3', 'urgent', 'flaky']));
    const loader = createAssetLoader({
      assetIndex,
      loadUrl,
      baseUrl: '/',
      maxConcurrency: 2,
      backgroundConcurrency: 1,
    });

    const bgPromise = loader.prefetchBackground(['bg1', 'bg2', 'bg3']);
    // Only 1 background item runs immediately due to backgroundConcurrency: 1.
    expect(order).toHaveLength(1);

    // High-priority load runs immediately in the second slot and promotes ahead of bg2/bg3.
    const urgentPromise = loader.load('urgent', { priority: 'high' });
    expect(order[1]).toContain('/urgent.');

    while (gates.length > 0) {
      gates.shift()();
      await Promise.resolve();
      await Promise.resolve();
    }
    await urgentPromise;
    await bgPromise;

    // Failed load does not stay poisoned in the cache.
    await expect(loader.load('flaky')).rejects.toThrow(/network blip/);
    const retryPromise = loader.load('flaky');
    gates.shift()();
    const retried = await retryPromise;
    expect(retried.name).toBe('flaky');
  });

  it('exports the Tier 1 Run-critical asset list including player, starter car, blasters, zombie, coin, and core town', () => {
    expect(TIER_1_ASSETS).toContain('character-a');
    expect(TIER_1_ASSETS).toContain('vehicle-suv');
    expect(TIER_1_ASSETS).toContain('blaster-a');
    expect(TIER_1_ASSETS).toContain('blaster-l');
    expect(TIER_1_ASSETS).toContain('zombie-a');
    expect(TIER_1_ASSETS).toContain('item-coin-gold');
  });
});
