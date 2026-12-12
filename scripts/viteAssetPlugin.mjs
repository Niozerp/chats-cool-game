import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { collectUsedAssetNames } from './standaloneAssets.mjs';

const MIME_TYPES = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ktx2': 'image/ktx2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/**
 * Insert an 8-char content hash before the extension of a manifest path.
 * @param {string} relPath e.g. 'assets/toy-car-kit/vehicle-suv.glb'
 * @param {string} hash e.g. 'a1b2c3d4'
 * @returns {string}
 */
export function hashedAssetFilename(relPath, hash) {
  const ext = extname(relPath);
  if (!ext) return `${relPath}.${hash}`;
  return `${relPath.slice(0, -ext.length)}.${hash}${ext}`;
}

/**
 * Build a pruned, content-hashed manifest and copy list containing only the
 * winning entry (last-kit-wins, matching createAssetIndex) for each referenced
 * logical asset name.
 * @param {Record<string, Array<{ name: string, path: string, hash?: string, scale: number, referenceSizeMeters?: number }>>} fullManifest
 * @param {Set<string>} usedNames
 */
export function buildPrunedManifest(fullManifest, usedNames) {
  // Mirror createAssetIndex's last-kit-wins resolution order so duplicate bare
  // names (grass, smoke, tree) always resolve to the exact same kit.
  const winningByName = new Map();
  for (const [kit, entries] of Object.entries(fullManifest)) {
    for (const entry of entries) {
      winningByName.set(entry.name, { kit, entry });
    }
  }

  /** @type {Record<string, Array<object>>} */
  const prunedManifest = {};
  /** @type {Array<{ kit: string, name: string, srcRelPath: string, destRelPath: string, hash: string }>} */
  const filesToCopy = [];

  for (const [kit, entries] of Object.entries(fullManifest)) {
    const kept = [];
    for (const entry of entries) {
      if (!usedNames.has(entry.name)) continue;
      const winner = winningByName.get(entry.name);
      if (!winner || winner.kit !== kit || winner.entry !== entry) continue;
      const hash = entry.hash ?? '00000000';
      const hashedPath = hashedAssetFilename(entry.path, hash);
      kept.push({
        name: entry.name,
        path: hashedPath,
        hash,
        scale: entry.scale,
        ...(entry.referenceSizeMeters !== undefined
          ? { referenceSizeMeters: entry.referenceSizeMeters }
          : {}),
      });
      filesToCopy.push({
        kit,
        name: entry.name,
        srcRelPath: entry.path.replace(/^assets\//, ''),
        destRelPath: hashedPath,
        hash,
      });
    }
    if (kept.length > 0) {
      prunedManifest[kit] = kept;
    }
  }

  return { prunedManifest, filesToCopy };
}

/**
 * Prune full Kenney kits from assetsSrcDir to the referenced subset found
 * recursively under srcDir, copy content-hashed files into outDir/assets/,
 * and emit outDir/assets/asset-index.json.
 * @param {{ assetsSrcDir: string, srcDir: string, outDir: string }} options
 */
export function pruneAndEmitAssets({ assetsSrcDir, srcDir, outDir }) {
  const fullManifestPath = join(assetsSrcDir, 'asset-index.json');
  const fullManifest = JSON.parse(readFileSync(fullManifestPath, 'utf8'));
  const usedNames = collectUsedAssetNames(srcDir, fullManifest);
  const { prunedManifest, filesToCopy } = buildPrunedManifest(fullManifest, usedNames);

  let copiedBytes = 0;
  for (const item of filesToCopy) {
    const srcFile = join(assetsSrcDir, item.srcRelPath);
    if (!existsSync(srcFile)) {
      throw new Error(`Referenced asset missing on disk: ${srcFile}`);
    }
    // Backfill hash if manifest entry omitted it.
    if (!item.hash || item.hash === '00000000') {
      item.hash = createHash('sha256').update(readFileSync(srcFile)).digest('hex').slice(0, 8);
    }
    const destFile = join(outDir, item.destRelPath);
    mkdirSync(dirname(destFile), { recursive: true });
    copyFileSync(srcFile, destFile);
    copiedBytes += statSync(srcFile).size;
  }

  const outManifestPath = join(outDir, 'assets', 'asset-index.json');
  mkdirSync(dirname(outManifestPath), { recursive: true });
  writeFileSync(outManifestPath, `${JSON.stringify(prunedManifest, null, 2)}\n`);

  return {
    usedCount: filesToCopy.length,
    copiedBytes,
    prunedManifest,
  };
}

/**
 * Vite plugin that serves assets-src/ during dev and prunes + hashes referenced
 * assets into dist/assets/ during production builds.
 * @param {{ assetsSrcDir?: string, srcDir?: string }} [options]
 */
export function assetPipelinePlugin(options = {}) {
  let rootDir = process.cwd();
  let outDir = 'dist';
  let baseUrl = '/';

  const getDirs = () => ({
    assetsSrcDir: options.assetsSrcDir ?? resolve(rootDir, 'assets-src'),
    srcDir: options.srcDir ?? resolve(rootDir, 'src'),
    outDir: resolve(rootDir, outDir),
  });

  return {
    name: 'orbit-eats-asset-pipeline',
    configResolved(config) {
      rootDir = config.root;
      outDir = config.build.outDir;
      baseUrl = config.base || '/';
    },
    configureServer(server) {
      const { assetsSrcDir } = getDirs();
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
      const prefixes = [...new Set([`${normalizedBase}assets/`, '/assets/'])];

      server.middlewares.use((req, res, next) => {
        if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        const cleanUrl = req.url.split('?')[0];
        const matchedPrefix = prefixes.find((p) => cleanUrl.startsWith(p));
        if (!matchedPrefix) return next();

        const rel = decodeURIComponent(cleanUrl.slice(matchedPrefix.length));
        const candidate = resolve(assetsSrcDir, rel);
        const resolvedRoot = resolve(assetsSrcDir);
        if (!candidate.startsWith(`${resolvedRoot}/`) && candidate !== resolvedRoot) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        if (!existsSync(candidate) || !statSync(candidate).isFile()) {
          return next();
        }
        const contentType = MIME_TYPES[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-cache');
        if (req.method === 'HEAD') {
          res.statusCode = 200;
          res.end();
          return;
        }
        createReadStream(candidate).pipe(res);
      });
    },
    writeBundle() {
      const { assetsSrcDir, srcDir, outDir: resolvedOutDir } = getDirs();
      const { usedCount, copiedBytes } = pruneAndEmitAssets({
        assetsSrcDir,
        srcDir,
        outDir: resolvedOutDir,
      });
      console.log(
        `[asset-pipeline] emitted ${usedCount} content-hashed assets (${(copiedBytes / 1e6).toFixed(2)} MB raw) + dist/assets/asset-index.json`
      );
    },
  };
}
