import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Recursively collect all `.js` files under `dir`.
 * @param {string} dir
 * @returns {string[]}
 */
export function collectJsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Scan every `.js` file recursively under `srcDir` for literal quoted strings matching
 * asset names in `manifest` (`assets-src/asset-index.json`).
 * @param {string} srcDir
 * @param {Record<string, Array<{name: string}>>} manifest
 * @returns {Set<string>}
 */
export function collectUsedAssetNames(srcDir, manifest) {
  const allNames = new Set(Object.values(manifest).flat().map((e) => e.name));
  const used = new Set();
  for (const file of collectJsFiles(srcDir)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)) {
      if (allNames.has(m[1])) used.add(m[1]);
    }
  }
  return used;
}
