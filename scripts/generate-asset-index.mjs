// Scans public/assets/<kit-name>/ for GLB/gLTF files and writes
// public/assets/asset-index.json: a manifest of kit -> asset entries with
// logical names and loadable paths. World code resolves assets through
// AssetIndex (see src/assetIndex.js), never by hardcoded path.
import { readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';

const ASSETS_DIR = join(process.cwd(), 'public', 'assets');
const OUT_FILE = join(ASSETS_DIR, 'asset-index.json');

function logicalName(file) {
  return basename(file).replace(/\.(glb|gltf)$/i, '');
}

function scan() {
  const manifest = {};
  for (const kit of readdirSync(ASSETS_DIR, { withFileTypes: true })) {
    if (!kit.isDirectory()) continue;
    const entries = readdirSync(join(ASSETS_DIR, kit.name))
      .filter((f) => /\.(glb|gltf)$/i.test(f))
      .sort()
      .map((f) => ({
        name: logicalName(f),
        path: `assets/${kit.name}/${f}`,
      }));
    if (entries.length > 0) manifest[kit.name] = entries;
  }
  return manifest;
}

const manifest = scan();
writeFileSync(OUT_FILE, JSON.stringify(manifest, null, 2) + '\n');
const kits = Object.keys(manifest).length;
const total = Object.values(manifest).reduce((n, e) => n + e.length, 0);
console.log(`asset-index.json written: ${kits} kits, ${total} assets`);
