# Build and deploy

`index.html` at the repo root is a GENERATED file: the single-file production
build (all JS/CSS inlined, the used GLB assets embedded as data URIs). The
vite dev template is `dev.html` - run `npm run dev` and open
http://localhost:5173/dev.html.

## Rule for every ticket commit and push

**Run `npm run build` and commit the regenerated `index.html` as part of the
change.** GitHub Pages serves `main` directly
(https://niozerp.github.io/chats-cool-game/), so a push without a fresh
`index.html` deploys stale gameplay.

- Never hand-edit the root `index.html`. Change `dev.html` / `src/`, then
  rebuild; `scripts/build-standalone.mjs` regenerates it.
- The built file must keep working from a plain `file://` double-click
  (no server). Browsers block module scripts and `fetch()` on `file://`
  pages, which is why the build inlines everything.
- `npm run build` = prebuild regenerates `public/assets/asset-index.json`,
  then `vite build` (entry: `dev.html`, see `vite.config.js`), then inlining.
- Smoke-test after building: open `index.html` via `file://` and drive with
  synthetic keys (see the chats-cool-game-slices skill for the pitfalls).
