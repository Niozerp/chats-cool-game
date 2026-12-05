// Logic layer: resolves logical asset names to loadable paths from the
// generated manifest (public/assets/asset-index.json). Pure and headless.

/**
 * @typedef {{ name: string, path: string }} AssetEntry
 * @typedef {Record<string, AssetEntry[]>} AssetManifest
 */

/**
 * Build a resolver from a raw manifest object.
 * @param {AssetManifest} manifest
 */
export function createAssetIndex(manifest) {
  /** @type {Map<string, string>} */
  const byName = new Map();
  for (const entries of Object.values(manifest)) {
    for (const entry of entries) {
      byName.set(entry.name, entry.path);
    }
  }
  return {
    /**
     * Resolve a logical asset name to a loadable path.
     * @param {string} name logical name, e.g. 'building-type-a'
     * @returns {string} the path from the public root
     * @throws if the name is not in the manifest
     */
    resolve(name) {
      const path = byName.get(name);
      if (path === undefined) {
        throw new Error(`Unknown asset: '${name}'`);
      }
      return path;
    },
    /** @returns {AssetEntry[]} all entries, sorted by kit then name */
    entries() {
      return Object.keys(manifest)
        .sort()
        .flatMap((kit) => manifest[kit]);
    },
  };
}

/**
 * Fetch + parse the generated manifest from the public root.
 * @returns {Promise<ReturnType<typeof createAssetIndex>>}
 */
export async function loadAssetIndex() {
  const res = await fetch('assets/asset-index.json');
  if (!res.ok) {
    throw new Error(`asset-index.json not found (${res.status}); run 'npm run generate:asset-index'`);
  }
  return createAssetIndex(await res.json());
}
