# Coding Standards

Judgement-call rules enforced during `code-review` (alongside `GLOSSARY.md`, `IDENTITY.md`, and `docs/adr/`). Mechanical checks (unused imports/variables, `const`, build-artifact integrity, asset completeness) are enforced by `npm run lint`, `npm test`, and CI.

## Terminology and copy

- Follow `GLOSSARY.md` for all capitalized domain terms.
- `IDENTITY.md` ("Blasters, not realistic guns") governs flavor copy and descriptions. When a spec explicitly mandates a user-facing Gun name (such as `Burst Rifle`, `Rapid SMG`, `Sniper`, or `Chaingun`), keep the spec's name and keep descriptions blaster-themed.

## Source layout, logic seam, and thin entry shell

- Organize source code under `src/` into six focused module domains:
  - `src/render/` — Three.js scene setup, stylized PBR material repair, Fresnel rim hook, skyboxes and 5-phase lighting cycle, 4-tier quality presets and frame-time governor, VFX/decal pools, and camera feel.
  - `src/game/` — Pure gameplay rules, sphere math, Car physics and Drift Boost, Guns, Deliveries and modifiers, Zombies/Bosses/Dinner Rush, Perks/Synergies, meta-progression and Milestones, planet/chunk generation, and versioned save/checkpoint schemas.
  - `src/ui/` — HUD rendering/formatting, modals (Shop, Level Up, Pause, Shift Receipt Run Over, 2-tab Spend Stars, 4-tab Settings), first-Run contextual hints, and the opt-in local Performance HUD.
  - `src/audio/` — Web Audio bus graph and limiter, priority-capped SFX engine, persistent procedural vehicle synth, optional CC0 clip loader, 0 KB adaptive music sequencer, and iOS/visibility lifecycle manager.
  - `src/input/` — Three isolated Input backends (Touch, Desktop with `KeyboardEvent.code` rebinding, Gamepad with `0.25` hot-swap gate), backend selector, and menu/visibility reset coordinators.
  - `src/assets/` — Asset manifest/index resolution against `import.meta.env.BASE_URL`, 3-tier GLB/texture loading with in-flight `Promise` deduplication, and model/geometry normalization helpers.
- Keep `src/main.js` as a thin bootstrapper and loop orchestrator (**under ~400 lines**) that wires the six domains together without embedding gameplay rules, UI builders, or shader/audio logic inline.
- Keep game rules, spawning, collision, clearance, quality-tier decisions, audio priority/state logic, input mapping, save migration, and HUD text formatting in pure modules with headless Vitest coverage in `tests/`.
- Share geometric and input helpers across modules (`sphere` math for tangent/great-circle operations, `input` backend/visibility reset coordinators) rather than duplicating them per feature.

## Cross-feature invariants to verify on every PR

1. **Transient state resets:** Changing the equipped Gun (Shop purchase or Found Gun swap), switching among Input backends (Touch, Desktop, Gamepad), active Gamepad disconnect, `blur`/`visibilitychange`, and calling `applyPlanet()` must clear pending transient state (burst queues, held keys, active touch pointers, gamepad axes/buttons, accumulated sim substeps). Opening a modal suspends Desktop driving outputs and clears Touch/Gamepad transient inputs while preserving physically held Desktop keys so holding `W` across modal close resumes immediately.
2. **Idempotent per-tick damage and kills:** Any handler that applies damage or kill rewards (direct hits, Splash AoE, Bomber or barrel chain blasts, Drift Shockwave, Chain Pop) must skip already-dead entities (`health <= 0`) so one target cannot be killed or rewarded twice.
3. **Complete placement clearances:** Any new world placement pass (Towns, countryside clusters, breakables, explosive barrels, Cash crates, Found Guns, Boss spawns) must check clearance against all existing sibling prop lists (including breakables, Roads, and Yard gates), not only solid colliders.
4. **Cheap shadows, draw calls, and tier parity:** Keep shadows disabled on Zombies and small/breakable instanced props, preserve all materials when merging multi-material GLBs for `InstancedMesh`, and uphold the strict gameplay-parity invariant across all 4 graphics quality tiers (ADR-0008).
5. **Cross-module wiring audit:** When a change introduces a state field, invulnerability timer, or surface/audio helper consumed by another domain, verify both producer and consumer use the exact property name and that the consumer invokes it in the live simulation, renderer, or audio loop.
