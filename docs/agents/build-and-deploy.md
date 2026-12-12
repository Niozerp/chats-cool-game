# Build and deploy

Orbit Eats ships as a standard **Vite 8 multi-asset + PWA** production bundle deployed to GitHub Pages via GitHub Actions (ADR-0010). The legacy committed 11 MB single-file `index.html` and `file://` double-click workflow are retired.

## Local development and preview

- **Source entry:** `index.html` at the repo root (do not create a separate `dev.html`).
- **Dev server:** `npm run dev` serves the app at `http://localhost:5173/chats-cool-game/` with Vite dev middleware serving `assets-src/` directly under `/chats-cool-game/assets/`.
- **Production build:** `npm run build` runs `prebuild` (`scripts/generate-asset-index.mjs` -> `assets-src/asset-index.json`), then `vite build` (`base: '/chats-cool-game/'`, Three.js split into `vendor-three-*.js`, `vite-plugin-pwa` `generateSW` with `registerType: 'prompt'`, and `scripts/viteAssetPlugin.mjs` copying only referenced assets into `dist/assets/<kit>/<name>.<hash>.<ext>` + pruned `dist/assets/asset-index.json`).
- **Local production preview:** `npm run preview` serves `./dist` at `http://localhost:4173/chats-cool-game/`.
- **Never commit `dist/`.** `dist/` is gitignored and built cleanly in CI.

## Asset directory layout and discovery rule

- **Full Kenney CC0 kits (`assets-src/`):** All source kits live in non-public `assets-src/<kit-name>/` alongside the full generated dev/test manifest `assets-src/asset-index.json`. Keeping full kits outside `public/` prevents ~36 MB of unused kit files from leaking into `dist/`.
- **Static root (`public/`):** Contains only PWA icons and favicon (`favicon.ico`, `apple-touch-icon.png`, `pwa-192x192.png`, `pwa-512x512.png`).
- **Static asset discovery rule:** `scripts/viteAssetPlugin.mjs` (via `scripts/standaloneAssets.mjs` `collectUsedAssetNames()`) recursively scans `src/**/*.js` for literal quoted strings matching `assets-src/asset-index.json` keys and copies only those referenced files into `dist/assets/`. Never construct asset keys dynamically without keeping literal keys in `src/`.
- **Multi-material instancing:** `extractMergedTemplate` in `src/main.js` groups sub-meshes by material (`parts`) so multi-material GLBs retain every material when rendered with `InstancedMesh`.
- **3-tier asset loading:** `src/assetLoader.js` deduplicates in-flight GLB fetches, clones static scenes for multi-consumer assets, preloads Tier 1 Run-critical GLBs with a cold-visit progress bar before gameplay starts, and streams Tier 2 assets in low-priority background prefetch.

## CI verification and GitHub Pages deploy

`.github/workflows/ci.yml` runs on every PR and `main` push:

1. `npm run lint` (Biome)
2. `npm test` (Vitest unit/simulation suites)
3. `npm run build` (Vite 8 production + PWA bundle)
4. `npm run verify:dist` (`scripts/verify-dist.mjs`: required shell/PWA files, Three.js vendor split, `/chats-cool-game/` base paths, all referenced assets present & content-hashed, zero unreferenced kit bloat, SW precache hygiene, app JS `< 250 KB` gzipped, total `dist/` `< 15 MB` raw)
5. `npm run test:smoke` (`scripts/smoke-test.mjs`: headless Playwright boot smoke test against `vite preview` verifying Orbit Eats title, WebGL initialization, zero console/page/network errors, and entering live HUD)
6. On `main` / `workflow_dispatch`: `actions/configure-pages`, `actions/upload-pages-artifact` (`./dist`), and `actions/deploy-pages`.

### One-time repository Pages source cutover

When merging the multi-asset build to `main`, switch GitHub Pages source from branch (`legacy`) to **GitHub Actions**:

```bash
gh api -X PUT repos/Niozerp/chats-cool-game/pages -f build_type=workflow
```
