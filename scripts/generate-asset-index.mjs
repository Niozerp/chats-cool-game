// Scans public/assets/<kit-name>/ for GLB/gLTF files and writes
// public/assets/asset-index.json: a manifest of kit -> asset entries with
// logical names, loadable paths, and the kit's scale factor. World code
// resolves assets through AssetIndex (see src/assetIndex.js), never by
// hardcoded path, and never multiplies scale by hand.
//
// Scale convention (spec #7): 1 GLB unit = 1 meter. Each kit gets one
// factor, derived from a reference asset measured to a target size in
// meters - the 1.8m blocky character is the human reference. Fixing a
// kit's size is a change to KIT_SCALE_TARGETS here, not a code hunt.
//
// Measurement walks the glTF node hierarchy (node translation/rotation/
// scale/matrix applied to POSITION accessor bounds), matching what three.js
// computes at runtime - raw accessor bounds alone are wrong for kits whose
// attributes are stored normalized or under non-identity node transforms.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';

const ASSETS_DIR = join(process.cwd(), 'public', 'assets');
const OUT_FILE = join(ASSETS_DIR, 'asset-index.json');

// Per-kit scale derivation: measure the reference asset's extent along the
// given axis ('x'/'y'/'z', or 'max' for the largest axis span) and scale
// the kit so that extent reaches targetMeters. Kits without an entry stay
// at 1. Targets: blocky character = 1.8m human reference; suburban house
// 7m tall; toy SUV 4m long; racing road tile 12m across. NOTE:
// character-a is a skinned mesh - joint transforms make it render taller
// than its node-graph bounds, so its target (1.47) is calibrated to land
// the RENDERED height at the 1.8m human reference.
const KIT_SCALE_TARGETS = {
  'blocky-characters': { reference: 'character-a', targetMeters: 1.47, axis: 'y' },
  'city-kit-suburban': { reference: 'building-type-a', targetMeters: 7, axis: 'y' },
  'toy-car-kit': { reference: 'vehicle-suv', targetMeters: 4, axis: 'z' },
  'racing-kit': { reference: 'roadStraight', targetMeters: 12, axis: 'max' },
};

function logicalName(file) {
  return basename(file).replace(/\.(glb|gltf)$/i, '');
}

function readGltfJson(file) {
  const data = readFileSync(file);
  if (/\.glb$/i.test(file)) {
    const jsonLen = data.readUInt32LE(12);
    return JSON.parse(data.slice(20, 20 + jsonLen).toString('utf8'));
  }
  return JSON.parse(data.toString('utf8'));
}

// 4x4 matrix helpers (column-major arrays, glTF convention).
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

function nodeLocalMatrix(node) {
  if (node.matrix) return node.matrix;
  const t = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  // Column-major TRS.
  return [
    (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * w)) * s[0], (2 * (x * z - y * w)) * s[0], 0,
    (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1], (2 * (y * z + x * w)) * s[1], 0,
    (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function localToWorldMap(gltf) {
  const nodes = gltf.nodes ?? [];
  const world = new Map();
  const isChild = new Set();
  for (const n of nodes) for (const c of n.children ?? []) isChild.add(c);
  const visit = (i, parent) => {
    const m = mul(parent, nodeLocalMatrix(nodes[i]));
    world.set(i, m);
    for (const c of nodes[i].children ?? []) visit(c, m);
  };
  nodes.forEach((n, i) => {
    if (!isChild.has(i)) visit(i, IDENT);
  });
  return world;
}

// Axis-aligned extent (in GLB units) of the asset's scene graph, computed
// the way three.js computes it: POSITION accessor bounds transformed by
// each mesh node's local-to-world matrix.
function sceneExtent(file, axis = 'max') {
  const gltf = readGltfJson(file);
  const accessors = gltf.accessors ?? [];
  const world = localToWorldMap(gltf);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  (gltf.nodes ?? []).forEach((node, i) => {
    if (node.mesh === undefined) return;
    const m = world.get(i);
    for (const prim of gltf.meshes[node.mesh].primitives ?? []) {
      const ai = (prim.attributes ?? {}).POSITION;
      if (ai === undefined) continue;
      const acc = accessors[ai];
      if (!acc || !acc.min || !acc.max) continue;
      for (const pt of [
        [acc.min[0], acc.min[1], acc.min[2]],
        [acc.max[0], acc.max[1], acc.max[2]],
        [acc.min[0], acc.max[1], acc.min[2]],
        [acc.max[0], acc.min[1], acc.max[2]],
      ]) {
        for (let c = 0; c < 3; c++) {
          const v = m[c * 4] * pt[0] + m[c * 4 + 1] * pt[1] + m[c * 4 + 2] * pt[2] + m[c * 4 + 3];
          lo[c] = Math.min(lo[c], v);
          hi[c] = Math.max(hi[c], v);
        }
      }
    }
  });
  if (hi[0] === -Infinity) return 1;
  const spans = hi.map((h, i) => h - lo[i]);
  return axis === 'max' ? Math.max(...spans) : spans[{ x: 0, y: 1, z: 2 }[axis] ?? 2];
}

function kitScale(kitDir) {
  const target = KIT_SCALE_TARGETS[kitDir];
  if (!target) return 1;
  const ext = sceneExtent(join(ASSETS_DIR, kitDir, `${target.reference}.glb`), target.axis);
  return Math.round((target.targetMeters / ext) * 1000) / 1000;
}

function scan() {
  const manifest = {};
  for (const kit of readdirSync(ASSETS_DIR, { withFileTypes: true })) {
    if (!kit.isDirectory()) continue;
    const files = readdirSync(join(ASSETS_DIR, kit.name))
      .filter((f) => /\.(glb|gltf)$/i.test(f))
      .sort();
    if (files.length === 0) continue;
    const scale = kitScale(kit.name);
    const target = KIT_SCALE_TARGETS[kit.name];
    manifest[kit.name] = files.map((f) => ({
      name: logicalName(f),
      path: `assets/${kit.name}/${f}`,
      scale,
      // The reference entry also carries the kit's target size in meters,
      // so consumers (e.g. the road-tile spacing in streetLayout) can key
      // layout dimensions off the same single source of truth as scale.
      ...(target && f === `${target.reference}.glb`
        ? { referenceSizeMeters: target.targetMeters }
        : {}),
    }));
  }
  return manifest;
}

const manifest = scan();
writeFileSync(OUT_FILE, JSON.stringify(manifest, null, 2) + '\n');
// Derived data module for the logic layer (ticket #21): the kit vocabulary
// and the reference-size footprints, as plain JSON under src/ so it bundles
// (vite refuses to import from public/). Same single source - this run -
// and tests/kitVocabulary.test.js pins it to the manifest above.
const entries = Object.values(manifest).flat();
writeFileSync(
  join(process.cwd(), 'src', 'kitVocabulary.json'),
  JSON.stringify(
    {
      names: [...new Set(entries.map((e) => e.name))].sort(),
      footprints: Object.fromEntries(
        entries.filter((e) => typeof e.referenceSizeMeters === 'number').map((e) => [e.name, e.referenceSizeMeters])
      ),
    },
    null,
    2
  ) + '\n'
);
const kits = Object.keys(manifest).length;
const total = Object.values(manifest).reduce((n, e) => n + e.length, 0);
const factors = Object.fromEntries(
  Object.entries(manifest).map(([k, e]) => [k, e[0].scale])
);
console.log(`asset-index.json written: ${kits} kits, ${total} assets`);
console.log('kit scale factors:', JSON.stringify(factors));
