// Logic layer: resolves logical asset names to loadable path + scale from
// the generated manifest (public/assets/asset-index.json). Pure and headless.

/**
 * @typedef {{ name: string, path: string, scale: number }} AssetEntry
 * @typedef {Record<string, AssetEntry[]>} AssetManifest
 */

/**
 * Build a resolver from a raw manifest object.
 * @param {AssetManifest} manifest
 */
export function createAssetIndex(manifest) {
  /** @type {Map<string, AssetEntry>} */
  const byName = new Map();
  for (const entries of Object.values(manifest)) {
    for (const entry of entries) {
      byName.set(entry.name, entry);
    }
  }
  return {
    /**
     * Resolve a logical asset name to its loadable path and scale.
     * Callers never re-derive scale; the manifest's per-kit factor is the
     * single source of truth for size (1 GLB unit = 1 meter intent).
     * @param {string} name logical name, e.g. 'building-type-a'
     * @returns {{ path: string, scale: number }} path from the public root
     *   and the manifest's per-kit scale factor
     * @throws if the name is not in the manifest
     */
    resolve(name) {
      const entry = byName.get(name);
      if (entry === undefined) {
        throw new Error(`Unknown asset: '${name}'`);
      }
      return { path: entry.path, scale: entry.scale ?? 1 };
    },
  };
}

/**
 * Fetch + parse the generated manifest from the public root. In the
 * standalone single-file build the manifest is pre-inlined as data URIs on
 * globalThis (scales alongside on __STANDALONE_SCALES__), so no fetch
 * happens (file:// pages cannot fetch).
 * @returns {Promise<ReturnType<typeof createAssetIndex>>}
 */
export async function loadAssetIndex() {
  if (globalThis.__STANDALONE_ASSETS__) {
    const flat = globalThis.__STANDALONE_ASSETS__; // { name: dataUri }
    const scales = globalThis.__STANDALONE_SCALES__ ?? {}; // { name: scale }
    const entries = Object.entries(flat).map(([name, path]) => ({
      name,
      path,
      scale: scales[name] ?? 1,
    }));
    return createAssetIndex({ standalone: entries });
  }
  const res = await fetch('assets/asset-index.json');
  if (!res.ok) {
    throw new Error(`asset-index.json not found (${res.status}); run 'npm run generate:asset-index'`);
  }
  return createAssetIndex(await res.json());
}
