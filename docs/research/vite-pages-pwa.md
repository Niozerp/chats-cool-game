# Research: Vite 8 Multi-Asset GitHub Pages Deployment and PWA Packaging

**Issue:** [#98](https://github.com/Niozerp/chats-cool-game/issues/98)  
**Date:** 2026-12-11  
**Repo:** `Niozerp/chats-cool-game` (`https://niozerp.github.io/chats-cool-game/`)

## Executive Summary

Replace the 11 MB committed single-file `index.html` with a standard **Vite 8 multi-asset build** deployed via **GitHub Actions Pages** (`actions/deploy-pages`) and packaged as an installable PWA with **`vite-plugin-pwa@2.0.0`** (`strategies: 'generateSW'`, `registerType: 'prompt'`).

Key takeaways:
1. **Vite 8 + GitHub Pages:** Promote `dev.html` to root `index.html`, set `base: '/chats-cool-game/'`, switch GitHub Pages source from branch (`legacy`) to **GitHub Actions**, and deploy `./dist` on pushes to `main`.
2. **Prune `public/assets/` at build time:** Only **180 assets (7.88 MB raw)** are referenced in `src/`, whereas `public/assets/` holds **36 MB** across 11 kits. Copying `public/` wholesale would bloat deployments by ~4.5×. Copy only used assets (reusing `collectUsedAssetNames()`) or move unused kit files out of `public/`.
3. **Fast mobile loads over HTTP/2:** GitHub Pages serves `HTTP/2` with a fixed `cache-control: max-age=600` (10 min). Shipping hashed JS/CSS chunks + on-demand GLBs lets the Title screen render immediately instead of parsing an 11 MB base64 HTML file, while a Service Worker `CacheFirst` cache eliminates repeat 10-minute revalidations.
4. **PWA packaging:** `vite-plugin-pwa@2.0.0` officially supports `vite@^8.0.0`. Precache only the small app shell (`html/js/css/icons`), runtime-cache GLBs/audio with `CacheFirst` + `ExpirationPlugin` (versioned via `asset-index.json` content hashes), and use `registerType: 'prompt'` so updates never reload mid-Run.
5. **CI replacement:** Replace `git diff --exit-code index.html` with build-artifact integrity checks (required `dist/` files, every referenced asset present in `dist/`, and bundle-size budgets).

---

## 1. Current Baseline (Verified Locally)

Measured on `origin/main` (`e7792b0`) and live GitHub Pages on 2026-12-11:

| Metric / Setting | Current State |
| --- | --- |
| Build toolchain | `vite@^8.4.1`, `vitest@^5.1.2`, `three@^0.187.0`, `@biomejs/biome@^2.6.10`, Node 22 in CI |
| Production artifact | Root `index.html` = **11 MB** committed to `main` (`scripts/build-standalone.mjs`) |
| Used GLB assets | **180 files = 7.88 MB raw** (~10.5 MB base64 inlined into `window.__STANDALONE_ASSETS__`) |
| `public/assets/` on disk | **36 MB** across 11 Kenney kits + `asset-index.json` (162 KB) |
| Audio | `src/audio.js` is procedural Web Audio (0 external audio files; `IDENTITY.md` marks audio files out of scope for now) |
| GitHub Pages config | `build_type: "legacy"`, `source: { branch: "main", path: "/" }`, `https_enforced: true` |
| Live HTTP headers | `HTTP/2 200`, `cache-control: max-age=600`, `etag` present (verified via `curl -sI https://niozerp.github.io/chats-cool-game/`) |

> **Intentional trade-off:** Moving to a multi-asset build retires the legacy `file://` double-click requirement (`docs/agents/build-and-deploy.md`), because browsers block ES module scripts and `fetch()` over `file://`. Local testing moves to `npm run preview`, and offline play is served by the PWA Service Worker instead. Record this in an ADR when implementing.

---

## 2. Vite 8 Multi-Asset Build & Base-Path Handling

### 2.1 Entry point and Vite 8 config

- Rename `dev.html` → `index.html` (source entry) and remove the generated 11 MB `index.html` + `scripts/build-standalone.mjs`. Add `dist/` to `.gitignore`.
- Set `base: '/chats-cool-game/'` in `vite.config.js` (per [Vite Static Deploy — GitHub Pages](https://vite.dev/guide/static-deploy), project pages at `https://<USER>.github.io/<REPO>/` require `base: '/<REPO>/'`). Allowing an env override (`base: process.env.VITE_BASE ?? '/chats-cool-game/'`) keeps custom-domain or local root previews effortless.
- **Vite 8 specifics** ([Vite Build Options](https://vite.dev/config/build-options)):
  - Vite 8 bundles with **Rolldown** (`build.rolldownOptions` replaces the deprecated `build.rollupOptions`), minifies JS with **Oxc** (`build.minify: 'oxc'`), minifies CSS with **Lightning CSS** (`build.cssMinify: 'lightningcss'`), and defaults `build.target` to `'baseline-widely-available'` (`['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']`).
  - Split `three` into a dedicated vendor chunk (`build.rolldownOptions.output.manualChunks`) so gameplay code changes do not invalidate the ~600 KB Three.js bundle hash.

### 2.2 Asset hashing and `public/` pruning

- Vite automatically content-hashes imported JS/CSS/assets under `dist/assets/` (`[name]-[hash].[ext]`), **but files in `public/` are copied verbatim without hashing** ([Vite Static Asset Handling](https://vite.dev/guide/assets)).
- Because `public/assets/` is **36 MB** while only **7.88 MB (180 files)** are used:
  - **Recommended:** Move unused Kenney kit files out of `public/assets/` (e.g., into `assets-raw/` or keep only used files in `public/assets/`), **or** set `build.copyPublicDir: false` and copy only the `collectUsedAssetNames()` subset + PWA icons/manifest into `dist/` in a small Vite plugin / postbuild step.
  - **Cache-busting for GLBs:** Have `scripts/generate-asset-index.mjs` compute a short SHA-256 content hash per GLB and emit either `assets/<kit>/<name>.<hash>.glb` (copied to `dist/`) or `path: "assets/<kit>/<name>.glb?v=<hash>"`. That gives `public/` GLBs immutable-style cache invalidation under Service Worker `CacheFirst` without requiring manual cache-name bumps.
- **Base-safe runtime URLs:** Update `src/assetIndex.js` to resolve paths against `import.meta.env.BASE_URL` (e.g. `` `${import.meta.env.BASE_URL}assets/asset-index.json` `` and `` `${import.meta.env.BASE_URL}${entry.path}` ``) so fetches work regardless of trailing slash or subpath.

---

## 3. GitHub Actions Pages Workflow & CI Checks

### 3.1 One-time repository setting change

In **Settings → Pages → Build and deployment → Source**, switch from **Deploy from a branch** to **GitHub Actions** (or via API: `gh api -X PUT repos/Niozerp/chats-cool-game/pages -f build_type=workflow`). GitHub auto-creates the `github-pages` environment; restrict its deployment branch rule to `main` ([GitHub Docs — Configuring a publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)).

### 3.2 Workflow structure

Per [GitHub Docs — Using custom workflows with GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) and [Vite Static Deploy](https://vite.dev/guide/static-deploy), split `build` (runs on PRs + `main`) and `deploy` (runs only on `main` / `workflow_dispatch`):

```yaml
name: CI & Deploy Pages

on:
  pull_request:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run build
      - run: node scripts/verify-dist.mjs
      - if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
        uses: actions/configure-pages@v5
      - if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
        uses: actions/upload-pages-artifact@v4
        with:
          path: ./dist

  deploy:
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

*Notes:*
- `cancel-in-progress: false` avoids aborting an in-flight Pages deployment (preferable to `true` for production deploys).
- Action majors (`configure-pages@v5`, `upload-pages-artifact@v4`, `deploy-pages@v4`) match current GitHub Docs; Vite's docs also list newer SHA-pinned majors (`v6`/`v5`) — pin to exact SHAs or current majors when implementing.
- **GitHub Pages limits** ([GitHub Docs — Limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [Custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)): uploaded tar artifact < 10 GB, soft bandwidth 100 GB/month, no 10-builds/hour soft cap when deploying via custom Actions workflows, no symlinks/hardlinks in the artifact, and fixed `Cache-Control: max-age=600` (custom HTTP headers are not supported on GitHub Pages).

### 3.3 Replacing the stale-`index.html` CI gate

Remove `- run: git diff --exit-code index.html` from `.github/workflows/ci.yml` and replace it with a `scripts/verify-dist.mjs` CI gate:
1. **Required outputs exist:** `dist/index.html`, `dist/manifest.webmanifest`, `dist/sw.js`, and `dist/assets/asset-index.json`.
2. **Asset completeness:** Every logical asset name returned by `collectUsedAssetNames('src', manifest)` exists on disk under `dist/` (preserves the guarantee currently tested by `tests/standaloneAssets.test.js`).
3. **No accidental bloat:** Assert total `dist/` size stays under a budget (e.g. `< 15 MB` while 180 used assets = 7.88 MB), preventing the 36 MB `public/assets/` directory from leaking into deployments.
4. **Base-path sanity:** Assert `dist/index.html` references `/chats-cool-game/assets/` (catches accidental `base: '/'` regressions).

---

## 4. Progressive / Lazy Loading & Caching for GLBs, Textures, and Audio

### 4.1 Loading tiers for mobile connections

Currently `src/main.js` loads `assetIndex` and invokes `GLTFLoader.load()` per asset, which previously decoded from in-memory base64 strings inside an 11 MB HTML file. Over GitHub Pages (`HTTP/2`), many small GLBs (~40 KB average across 180 used assets) multiplex efficiently over a single connection, enabling tiered loading:

| Tier | Contents | When Loaded |
| --- | --- | --- |
| **0 — App Shell** | `index.html`, hashed app JS/CSS, `vendor-three` chunk, `asset-index.json` | Immediate; Title screen renders before any GLB downloads |
| **1 — Run-Critical** | Player character, Starter Car, Starter Gun (Dart), 3 Zombie archetypes, core Town/Road tiles | Parallel `Promise.all` (capped concurrency ~6–8) during Title idle or Play-click loading bar |
| **2 — Lazy / On-Demand** | Found/Garage Cars, Shop Guns, Food models, Biome/Countryside/Industrial props | Loaded lazily on first spawn or low-priority background prefetch after Run start |

Implementation notes:
- **In-flight deduplication:** Wrap `loader.loadAsync(url)` in a `Map<string, Promise<GLTF>>` cache so concurrent requests for the same model share one network fetch and one parse.
- **Chunk-load error recovery:** Add `window.addEventListener('vite:preloadError', () => window.location.reload())` ([Vite Building for Production](https://vite.dev/guide/build#load-error-handling)) so stale tabs recover cleanly if a lazy JS chunk is requested after a new deploy.
- **Optional future compression:** If GLB volume grows past ~10 MB, compress kits offline with `gltf-transform` (Meshopt `EXT_meshopt_compression` or Draco `KHR_draco_mesh_compression` + KTX2 textures). Not needed for the initial migration since individual Kenney GLBs are already small.

### 4.2 Future external audio files

`src/audio.js` currently synthesizes all SFX with Web Audio (zero files). If external audio files (`.ogg` / `.mp3` / `.wav`) are added later:
- **Short SFX via Web Audio (`fetch` + `AudioContext.decodeAudioData`):** Standard full-file `200 OK` fetches; works directly with Workbox `CacheFirst`.
- **Streaming music via `<audio>` elements:** Browsers send HTTP `Range` headers and receive `206 Partial Content`, which the Cache API does not cache automatically. Per [Workbox — Serving cached audio and video](https://developer.chrome.com/docs/workbox/serving-cached-audio-and-video), `<audio>` elements must set `crossorigin="anonymous"`, the asset must be explicitly warmed (`cache.add()` or precached), and the Workbox route must include `CacheableResponsePlugin({ statuses: [200] })` + `RangeRequestsPlugin` (`workbox-range-requests`).

---

## 5. PWA Manifest & Service Worker Packaging

### 5.1 `vite-plugin-pwa` vs. minimal custom service worker

| Criterion | `vite-plugin-pwa@2.0.0` (`generateSW`) | Minimal custom `sw.js` |
| --- | --- | --- |
| Vite 8 compatibility | **Verified:** `peerDependencies.vite` includes `^8.0.0` (added in v1.3.0 / PR #924; latest `2.0.0` uses `workbox-build@^7.4.1`, `workbox-window@^7.4.1`) | N/A |
| Precache manifest + revisions | Auto-generated from Vite build graph with MD5 content revisions & `cleanupOutdatedCaches: true` | Must hand-build a Vite plugin to inject hashed filenames |
| Subpath `/chats-cool-game/` scoping | Automatically derives manifest `scope`, `start_url`, and SW registration path from Vite `base` | Easy to misconfigure on subpath deploys |
| Runtime caching & eviction | Built-in `CacheFirst` / `NetworkFirst` + `ExpirationPlugin` (`maxEntries`, `maxAgeSeconds`) | Must hand-write LRU/age eviction & quota error handling |
| Update UX | `virtual:pwa-register` provides `onNeedRefresh` / `onOfflineReady` + `updateSW()` | Must hand-write `updatefound` / `controllerchange` state machine |
| Extra devDependencies | `vite-plugin-pwa` (+ Workbox peer deps) | Zero |

**Verdict:** Use **`vite-plugin-pwa@2.0.0`** with `strategies: 'generateSW'`. The maintenance savings around revisioned precaching, subpath scoping, cache expiration, and safe update prompts far outweigh one devDependency.

### 5.2 Update invalidation strategy (`prompt` vs. `autoUpdate`)

- **Use `registerType: 'prompt'` (default)**, **not** `autoUpdate` ([Vite PWA — Prompt for update](https://vite-pwa-org.netlify.app/guide/prompt-for-update), [Automatic reload](https://vite-pwa-org.netlify.app/guide/auto-update)).
- `autoUpdate` enables `skipWaiting: true` and `clientsClaim: true` and reloads open tabs when a new SW activates, which would **abort an active roguelite Run**.
- With `prompt`:
  - `onNeedRefresh()` sets a flag and shows a subtle **"New version ready — Reload"** button on the Title, Pause, and Run Over screens (never interrupting active driving).
  - Clicking Reload calls `updateSW(true)`, which activates the waiting SW and reloads cleanly.
  - `workbox.cleanupOutdatedCaches` stays `true` (default) so old precached JS/CSS revisions are deleted on activation.

### 5.3 Recommended cache split

```js
VitePWA({
  registerType: 'prompt',
  includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
  manifest: {
    name: "Blink and It's Over",
    short_name: 'Blink',
    description: 'Toy-box delivery roguelite on a small zombie-infested planet.',
    theme_color: '#1e3a5f',
    background_color: '#0a121e',
    display: 'standalone',
    orientation: 'landscape',
    icons: [
      { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    // Precache ONLY the app shell, NOT the 7.88 MB+ of GLB models.
    globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      {
        // Always check for updated asset hashes when online; fall back offline.
        urlPattern: ({ url }) => url.pathname.endsWith('/assets/asset-index.json'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'asset-index',
          networkTimeoutSeconds: 3,
        },
      },
      {
        // Cache GLB/GLTF/textures/audio on first use; bypasses GitHub Pages' 10-min max-age.
        urlPattern: ({ url }) => /\.(?:glb|gltf|png|webp|ktx2|ogg|mp3|wav)$/i.test(url.pathname),
        handler: 'CacheFirst',
        options: {
          cacheName: 'game-assets-v1',
          expiration: {
            maxEntries: 300,
            maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
          },
          cacheableResponse: { statuses: [0, 200] },
        },
      },
    ],
  },
})
```

### 5.4 Minimal installability checklist

Per [Vite PWA — Minimal Requirements](https://vite-pwa-org.netlify.app/guide/pwa-minimal-requirements):
- `index.html` `<head>`: `<meta name="viewport">`, `<title>`, `<meta name="description">`, `<meta name="theme-color" content="#1e3a5f">` (matching manifest `theme_color`), `<link rel="icon">`, `<link rel="apple-touch-icon" sizes="180x180">`.
- Icons in `public/`: `pwa-192x192.png`, `pwa-512x512.png` (separate `any` and `maskable` entries), `apple-touch-icon.png` (180×180), `favicon.ico`.
- HTTPS + `application/manifest+json` MIME type: already handled by GitHub Pages (`https_enforced: true`).
- Test offline & installability locally with `npm run build && npm run preview` (localhost is treated as a secure context by browsers for Service Workers).

---

## 6. Sources & Verification

| Claim | Primary Source | As Of / Version |
| --- | --- | --- |
| Vite GitHub Pages `base: '/<REPO>/'` & workflow template | https://vite.dev/guide/static-deploy | Vite 8 docs (checked 2026-12-11) |
| Vite `public/` verbatim copy (no hashing) vs imported hashed assets | https://vite.dev/guide/assets | Vite 8 docs (checked 2026-12-11) |
| Vite 8 Rolldown (`build.rolldownOptions`), Oxc minifier, `baseline-widely-available` target | https://vite.dev/config/build-options | Vite 8 docs (checked 2026-12-11) |
| Vite `vite:preloadError` chunk-load recovery | https://vite.dev/guide/build | Vite 8 docs (checked 2026-12-11) |
| GitHub Pages source switch to Actions & `github-pages` environment | https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site | GitHub Docs (checked 2026-12-11) |
| `configure-pages`, `upload-pages-artifact` (<10 GB tar, no symlinks), `deploy-pages` permissions | https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages | GitHub Docs (checked 2026-12-11) |
| GitHub Pages 100 GB/mo soft bandwidth & no 10-builds/hr cap for custom Actions | https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits | GitHub Docs (checked 2026-12-11) |
| `vite-plugin-pwa@2.0.0` `peerDependencies.vite` includes `^8.0.0` | `npm view vite-plugin-pwa` & https://github.com/vite-pwa/vite-plugin-pwa/releases | `vite-plugin-pwa@2.0.0` (2026-12-11) |
| `registerType: 'prompt'` vs `'autoUpdate'` & `cleanupOutdatedCaches` | https://vite-pwa-org.netlify.app/guide/prompt-for-update & https://vite-pwa-org.netlify.app/guide/auto-update | Vite PWA docs (checked 2026-12-11) |
| PWA manifest & `<head>` minimal installability requirements | https://vite-pwa-org.netlify.app/guide/pwa-minimal-requirements | Vite PWA docs (checked 2026-12-11) |
| Workbox `CacheFirst`, `ExpirationPlugin`, and `RangeRequestsPlugin` for audio | https://developer.chrome.com/docs/workbox/caching-resources-during-runtime & https://developer.chrome.com/docs/workbox/serving-cached-audio-and-video | Workbox 7 docs (checked 2026-12-11) |
| Live repo Pages config (`legacy`, `https_enforced`, `HTTP/2`, `max-age=600`) | `gh api repos/Niozerp/chats-cool-game/pages` & `curl -sI https://niozerp.github.io/chats-cool-game/` | Verified live 2026-12-11 |
| Local asset sizes (180 used = 7.88 MB; `public/assets` = 36 MB; `index.html` = 11 MB) | Local measurement on `origin/main` (`e7792b0`) | Verified live 2026-12-11 |
