# Vite 8 multi-asset build, GitHub Actions Pages deploy, PWA caching, and versioned saves

Shipping the game as a committed 11 MB single-file root `index.html` (`scripts/build-standalone.mjs`) inflates assets by ~33% via base64 inlining, stalls first paint on mobile, blocks HTTP/2 multiplexing and Service Worker caching, and bloats pull requests with multi-megabyte diffs. We decided to cut over to a standard **Vite 8** multi-asset production build (`base: '/chats-cool-game/'`, dedicated `three` vendor chunk via `build.rolldownOptions`) deployed to GitHub Pages via GitHub Actions (`configure-pages`, `upload-pages-artifact`, `deploy-pages`), packaged as an installable PWA via `vite-plugin-pwa` (`strategies: 'generateSW'`, `registerType: 'prompt'`), pruning distributed assets at build time to the content-hashed referenced subset with 3-tier loading, and keeping `< 5 KB` saves in synchronous versioned `localStorage` (`orbit_eats_*`, `schemaVersion: 2`, migrating from `blink_*`) paired with JSON Export/Import.

## Considered Options

- Keep the committed single-file `index.html` so players can double-click from `file://`: rejected. Browsers block ES modules and `fetch()` over `file://`, base64 inlining prevents lazy loading and PWA offline caching, and committing 11 MB generated bundles slows development and mobile cold loads.
- Copy the full 36 MB Kenney kit directory wholesale from `public/` into `dist/`: rejected. Ships ~4.5x unused asset bloat and skips Vite content hashing, risking stale Service Worker caches.
- Use `vite-plugin-pwa` `registerType: 'autoUpdate'`: rejected. `skipWaiting` + `clientsClaim` reloads open tabs on activation and aborts active roguelite Runs.
- Migrate saves from `localStorage` to `IndexedDB`: rejected. Safari's 7-day ITP proactive eviction wipes all script-writable origin storage atomically, so IndexedDB does not protect against eviction while introducing async startup races for a `< 5 KB` payload.

## Consequences

- Retires `file://` double-click launches. Local production testing moves to `npm run preview`, and offline play is served by the PWA Service Worker (`CacheFirst` for content-hashed GLBs/textures/audio bypassing GitHub Pages' 600 s `max-age`; `NetworkFirst` for `asset-index.json`).
- All 12 full Kenney CC0 kits remain available locally in a non-public source directory; the build copies only referenced assets (~7.88 MB + Skyboxes Space + optional `<= 1 MB` audio) with content-hashed entries, loaded in 3 tiers (Tier 0 precached shell, Tier 1 Run-critical GLBs with cold-visit progress bar, Tier 2 lazy background prefetch with in-flight `Promise` deduplication).
- `registerType: 'prompt'` surfaces a non-intrusive reload button only on Title, Pause, and Run Over screens, never interrupting active play.
- CI replaces `git diff --exit-code index.html` with a build-artifact integrity verifier (required shell/PWA files, every referenced asset present, no unreferenced kit bloat, `/chats-cool-game/` base path, `< 250 KB` gzipped app JS, `< 15 MB` raw `dist/`) plus a headless Playwright boot smoke test against the Vite preview server.
- Synchronous versioned `localStorage` (`orbit_eats_*`, `schemaVersion: 2`, one-time `blink_*` migration), Settings JSON Export/Import, and opportunistic `navigator.storage.persist()` (deferred on Firefox to avoid cold-start prompts) protect player saves without backend infrastructure.
