// Logic layer: resolves logical asset names to loadable path + scale from
// the generated manifest (assets-src/asset-index.json in dev, content-hashed
// dist/assets/asset-index.json in production). Pure and headless.

/**
 * @typedef {{ name: string, path: string, scale: number, hash?: string, referenceSizeMeters?: number }} AssetEntry
 * @typedef {Record<string, AssetEntry[]>} AssetManifest
 */

/**
 * Join a Vite BASE_URL with a relative asset path without producing double
 * slashes. Leaves absolute http(s) and data URLs unchanged.
 * @param {string} path
 * @param {string} [baseUrl]
 * @returns {string}
 */
export function resolveAssetUrl(path, baseUrl = import.meta.env?.BASE_URL ?? '/') {
  if (/^(?:https?:|data:)/i.test(path)) return path;
  const cleanPath = path.replace(/^\/+/, '');
  if (!baseUrl) return cleanPath;
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${cleanBase}${cleanPath}`;
}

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
    has(name) {
      return byName.has(name);
    },
    /**
     * Resolve a logical asset name to its loadable path and scale.
     * Callers never re-derive scale; the manifest's per-kit factor is the
     * single source of truth for size (1 GLB unit = 1 meter intent).
     * Reference entries also carry referenceSizeMeters - the generator's
     * target size the kit was scaled to (e.g. the 12m road tile), so
     * layout code can key dimensions off the manifest instead of
     * duplicating the generator's constants.
     * @param {string} name logical name, e.g. 'building-type-a'
     * @returns {{ path: string, scale: number, hash?: string, referenceSizeMeters?: number }}
     * @throws if the name is not in the manifest
     */
    resolve(name) {
      const entry = byName.get(name);
      if (entry === undefined) {
        throw new Error(`Unknown asset: '${name}'`);
      }
      return {
        path: entry.path,
        scale: entry.scale ?? 1,
        ...(entry.hash !== undefined ? { hash: entry.hash } : {}),
        ...(entry.referenceSizeMeters !== undefined
          ? { referenceSizeMeters: entry.referenceSizeMeters }
          : {}),
      };
    },
  };
}

/**
 * Fetch + parse the generated manifest from the configured Vite base URL.
 * @param {{ baseUrl?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<ReturnType<typeof createAssetIndex>>}
 */
export async function loadAssetIndex(options = {}) {
  const baseUrl = options.baseUrl ?? import.meta.env?.BASE_URL ?? '/';
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const url = resolveAssetUrl('assets/asset-index.json', baseUrl);
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`asset-index.json not found (${res.status}); run 'npm run generate:asset-index'`);
  }
  return createAssetIndex(await res.json());
}
