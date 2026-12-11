# Coding Standards

Judgement-call rules enforced during `code-review` (alongside `GLOSSARY.md`, `IDENTITY.md`, and `docs/adr/`). Mechanical checks (unused imports/variables, `const`, standalone asset bundling, `index.html` freshness) are enforced by `npm run lint`, `npm test`, and CI.

## Terminology and copy

- Follow `GLOSSARY.md` for all capitalized domain terms.
- `IDENTITY.md` ("Blasters, not realistic guns") governs flavor copy and descriptions. When a spec explicitly mandates a user-facing Gun name (such as `Burst Rifle`, `Rapid SMG`, `Sniper`, or `Chaingun`), keep the spec's name and keep descriptions blaster-themed.

## Logic seam and rendering shell

- Keep game rules, spawning, collision, clearance, and HUD text formatting in pure modules under `src/` with headless Vitest coverage in `tests/`. Keep `src/main.js` as a thin rendering and loop shell.
- Share geometric and input helpers across modules (`src/sphere.js` for sphere math, `src/input.js` for backend/visibility resets) rather than duplicating them per feature.

## Cross-feature invariants to verify on every PR

1. **Transient state resets:** Changing the equipped Gun (Shop purchase or Found Gun swap), switching Input backends, `blur`/`visibilitychange`, and calling `applyPlanet()` must clear pending transient state (burst queues, held keys, active touch pointers, accumulated sim substeps). Opening a modal suspends Desktop driving outputs and clears Touch pointers while preserving physically held Desktop keys so holding `W` across modal close resumes immediately.
2. **Idempotent per-tick damage and kills:** Any handler that applies damage or kill rewards (such as direct hits plus Splash AoE in the same tick) must skip already-dead entities (`health <= 0`) so one target cannot be killed or rewarded twice.
3. **Complete placement clearances:** Any new world placement pass (Towns, countryside clusters, breakables, Found Guns) must check clearance against all existing sibling prop lists (including breakables and Yard gates), not only solid colliders.
4. **Cheap shadows and draw calls:** Keep shadows disabled on Zombies and small/breakable instanced props, and preserve all materials when merging multi-material GLBs for `InstancedMesh`.
