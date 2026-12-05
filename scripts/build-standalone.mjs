// Single-file standalone build (user-set requirement 2026-12-05: opening
// index.html directly from disk must work). Browsers block module scripts
// and fetch() on file:// pages, so this script:
//   1. runs `vite build` normally,
//   2. inlines the built JS + CSS into dist/index.html,
//   3. embeds every asset the game actually references as a base64 data URI
//      on window.__STANDALONE_ASSETS__ (src/assetIndex.js prefers it).
// The result is one self-contained dist/index.html, double-clickable.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const DIST = join(root, 'dist');

// 1. Vite build (prebuild regenerates the asset index)
execSync('npx vite build', { stdio: 'inherit', cwd: root });

// 2. Collect the asset names the game actually references from src/**.js
const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'asset-index.json'), 'utf8'));
const allNames = new Set(Object.values(manifest).flat().map((e) => e.name));
const used = new Set();
for (const f of readdirSync(join(root, 'src'))) {
  if (!f.endsWith('.js')) continue;
  const src = readFileSync(join(root, 'src', f), 'utf8');
  for (const m of src.matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)) {
    if (allNames.has(m[1])) used.add(m[1]);
  }
}

// 3. Base64 the used assets into a name -> data URI map
const byName = new Map();
for (const entries of Object.values(manifest)) {
  for (const e of entries) byName.set(e.name, e.path);
}
const embedded = {};
let bytes = 0;
for (const name of used) {
  const file = join(root, 'public', byName.get(name));
  const buf = readFileSync(file);
  bytes += buf.length;
  embedded[name] = `data:application/octet-stream;base64,${buf.toString('base64')}`;
}

// 4. Inline JS + CSS into dist/index.html
let html = readFileSync(join(DIST, 'index.html'), 'utf8');
const cssMatch = html.match(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/);
if (cssMatch) {
  const cssPath = join(DIST, cssMatch[1].replace(/^\/?/, '').replace(/\//g, sep()));
  const css = readFileSync(cssPath, 'utf8');
  // Function replacement: $-sequences in css/js must be inserted literally.
  html = html.replace(cssMatch[0], () => `<style>${css}</style>`);
}
const jsMatch = html.match(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/);
if (!jsMatch) throw new Error('built module script tag not found in dist/index.html');
const jsPath = join(DIST, jsMatch[1].replace(/^\/?/, '').replace(/\//g, sep()));
let js = readFileSync(jsPath, 'utf8');
// A literal </script> inside the bundle would end the inline tag early.
js = js.replace(/<\/script/g, '<\\/script');
const assetScript = `<script>window.__STANDALONE_ASSETS__=${JSON.stringify(embedded)};</script>`;
const moduleScript = `<script type="module">${js}</script>`;
html = html.replace(jsMatch[0], () => `${assetScript}\n${moduleScript}`);
// Drop modulepreload hints - everything is inline now.
html = html.replace(/<link rel="modulepreload"[^>]*>\s*/g, '');

writeFileSync(join(DIST, 'index.html'), html);
console.log(`standalone dist/index.html written: ${used.size} assets embedded (${(bytes / 1e6).toFixed(1)} MB raw), html ${(html.length / 1e6).toFixed(1)} MB`);

function sep() {
  return process.platform === 'win32' ? '\\' : '/';
}
