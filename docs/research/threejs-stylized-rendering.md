# Three.js v0.187 Stylized Rendering, Post-Processing, and Mobile GPU Budgets

**Ticket:** #96  
**As of:** 2026-12-11 (verified against installed `three@0.187.0`, Arm Mali / Qualcomm Adreno official guides, MDN / Khronos WebGL2 specs, and `chats-cool-game` `main` at `e7792b0`)

## Executive Summary & Verdict

To achieve a crisp, colorful **AAA toy-box look** on desktop while holding a steady frame rate on a **2021 mid-range mobile GPU** (Adreno 619/620/642L, Mali-G57/G68, Apple A13/A14):

1. **Keep Low and Medium on direct forward `WebGLRenderer` (no `EffectComposer`).** On tile-based mobile GPUs (TBDR), default-framebuffer 4x MSAA resolves inline in on-chip tile memory (~500 MB/s at 1080p60), whereas offscreen MSAA render targets (`WebGLRenderTarget({ samples: 4 })`) force a `glBlitFramebuffer()` resolve to external RAM (~3.9 GB/s at 1080p60 — nearly 8× the bandwidth).
2. **Unlock `EffectComposer` only on High and Ultra** (desktop and high-end GPUs) for subtle thresholded `UnrealBloomPass` (emissive blaster bolts, beacons, pickups), optional color grading/vignette, and `GTAOPass` (Ultra desktop only).
3. **Fix the r186+ shadow deprecation immediately:** `THREE.PCFSoftShadowMap` was removed in Three.js r186 (`src/main.js:598` currently triggers a runtime warning and falls back to `PCFShadowMap`). In r187, `PCFShadowMap` uses hardware `sampler2DShadow` + 5-sample Vogel disk + Interleaved Gradient Noise (20 effective taps). Use `BasicShadowMap` or shadow-off + blob shadow on Low, and `PCFShadowMap` on Medium–Ultra.
4. **Keep a single texel-snapped directional shadow map; do NOT adopt `three/addons/csm/CSM.js`.** `CSM.js` hardcodes `_up = (0, 1, 0)` in its light orientation matrix (`CSM.js:371`), causing pole gimbal-flips on our spherical planet; it also multiplies shadow draw calls by 2–3× and conflicts with custom `onBeforeCompile` hooks. Our horizon fog (~110–155 m) already bounds the playable shadow read zone to a single tight frustum.
5. **Upgrade materials with stylized PBR + zero-pass Fresnel rim lighting, not `MeshToonMaterial` or `OutlineEffect`.**
   - `MeshToonMaterial` ignores `scene.environment` PMREM IBL (`meshtoon.glsl.js`), flattening shaded toy faces.
   - `OutlineEffect` is **broken on `InstancedMesh`** (`OutlineEffect.js:85` omits `instanceMatrix` in `calculateOutline`) and doubles scene draw calls.
   - `OutlinePass` allocates 7 render targets, re-renders the scene twice, and merges an entire `InstancedMesh` into one silhouette.
   - Instead: differentiate roughness per material class (`0.35–0.50` satin toy-plastic on Cars/Blasters/Pickups vs `0.85–0.95` matte terrain/wood/stone), switch tone mapping from `ACESFilmicToneMapping` to **`NeutralToneMapping`** (or `AgXToneMapping` when bloom is active) to preserve saturated toy hues, and inject a cheap view-space Fresnel rim (~5 ALU ops, 0 extra passes, 100% `InstancedMesh`-safe) on Zombies, Cars, and Pickups.
6. **Use a 3-stage hybrid auto-detector** (cold-start device/capability heuristic → rolling frame-time hysteresis governor → persisted `Auto / Low / Medium / High / Ultra` override) rather than trusting `WEBGL_debug_renderer_info` or `EXT_disjoint_timer_query_webgl2`.

---

## 1. Current Codebase Audit (`chats-cool-game` on `three@0.187.0`)

Verified from `package.json`, `IDENTITY.md`, `src/main.js`, `src/mobile.js`, `src/zombies.js`, `src/chunkProps.js`, and `src/terrain.js`:

| Area | Current Implementation | Gap / Opportunity |
| --- | --- | --- |
| **Renderer** | `WebGLRenderer({ antialias: true })`, `pixelRatio = min(dpr, 2)` (`src/main.js:594-596`, `src/mobile.js:5`) | No quality tiers, no `powerPreference`, no dynamic DPR downscaling on Low. |
| **Shadows** | `PCFSoftShadowMap` (`src/main.js:598`), single `DirectionalLight` 1024×1024, `±45 m` ortho box, texel-snapped (`src/main.js:610-674`) | **`PCFSoftShadowMap` was removed in r186** (`WebGLShadowMap.js:99-102`) and warns/falls back to `PCFShadowMap`. 1024² over 90 m = ~8.8 cm/texel; High/Ultra desktop can afford 2048² (~4.4 cm/texel). |
| **Tone mapping** | `ACESFilmicToneMapping` (`src/main.js:599`) | ACES desaturates and hue-shifts bright toy reds/yellows toward orange/white. `NeutralToneMapping` preserves Kenney's toy-box palette. |
| **Environment / IBL** | 16×128 vertical sky-to-ground gradient canvas baked via `PMREMGenerator` into `scene.environment` (`src/main.js:680-699`), plus `HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0)` | Good foundation; `scene.environmentIntensity` is untouched (default `1.0`). |
| **Kenney GLB materials** | `repairMaterials()` converts `KHR_materials_unlit` / `MeshBasicMaterial` to `MeshStandardMaterial`, adds procedural 128×128 grain, and forces **`roughness = 1, metalness = 0`** on every mesh (`src/main.js:759-782`) | Pays full GGX PBR specular + PMREM radiance shader cost for purely matte output, while stripping toy-enamel sheen from Cars, Blasters, and Pickups. |
| **Terrain** | Streaming cube-sphere chunks (`CHUNK_SIZE = 130 m`, `CHUNK_LOAD_RADIUS = 360 m`, `CHUNK_DROP_RADIUS = 440 m`, `12×12` grid/chunk), single shared `MeshStandardMaterial` with triplanar `onBeforeCompile` + vertex biome colors (`src/main.js:825-850`, `src/terrain.js:10-18`) | Custom `onBeforeCompile` hook means any addon that overwrites `onBeforeCompile` (such as `CSM.js`) will clash unless chained. |
| **Instancing** | Zombies: 1 `InstancedMesh` (`ZOMBIE_CAP = 150`, `castShadow = false`, `receiveShadow = false`, per-instance `instanceColor` tint) (`src/main.js:2154-2209`). Coins: 1 `InstancedMesh`. Towns, Farmhouses, Roads, and Biome chunks (85–155 props/chunk): `InstancedMesh` grouped per `(assetName, materialPart)` (`src/main.js:1518-1565`, `src/chunkProps.js:25-27`). | Any visual technique (rim, outline, AO, shadows) **must** preserve `InstancedMesh` batching and `instanceColor`. |

---

## 2. Stylized Toy-Box Materials, Lighting & Tone Mapping

### 2.1 Material Choices (`three@0.187.0` Shader Comparison)

| Material | Uses `scene.environment` (PMREM)? | `InstancedMesh` + `instanceColor` | Relative Fragment Cost | Recommendation |
| --- | --- | --- | --- | --- |
| **`MeshStandardMaterial`** (tuned roughness) | Yes (radiance + irradiance) | Full | 1.0× (baseline) | **Primary material for Medium / High / Ultra.** Differentiate `roughness` by asset class: `0.35–0.48` for Cars/Blasters/Coins (toy plastic/enamel specular pop), `0.78–0.92` for Buildings/Zombies, `0.95` for Terrain/Roads/Foliage. |
| **`MeshLambertMaterial`** | Optional `envMap` only (no PMREM roughness mip chain) | Full | ~0.40–0.55× | **Low-tier option** for terrain, roads, and distant static biome props to halve fragment ALU/register pressure on weak mobile GPUs. |
| **`MeshToonMaterial`** | **No** (`meshtoon.glsl.js` omits `<envmap_pars_fragment>`) | Full | ~0.45–0.60× | **Not recommended as global material.** Without PMREM IBL, shadowed faces lose sky/ground bounce separation and hard toon bands clash with Kenney's soft vertex/colormap gradients. |
| **`MeshPhysicalMaterial`** (clearcoat) | Yes | Full | ~1.35–1.60× | **Ultra desktop hero-only** (optional clearcoat `0.4–0.6` on the active Car's painted body only — 1–2 draw calls). Never use on instanced props/zombies. |

### 2.2 Tone Mapping: `NeutralToneMapping` vs `AgXToneMapping` vs `ACESFilmicToneMapping`

- **`NeutralToneMapping`** (Khronos PBR Neutral, built into `three@0.187.0`): Designed to preserve true base-color hue under bright daytime lighting with gentle highlight roll-off. Best fit for `IDENTITY.md`'s *"cozy daytime palette"* and Kenney's vibrant toy colors, keeping red cars red and yellow signs yellow instead of shifting them toward orange/salmon.
- **`AgXToneMapping`**: Desaturates intense HDR highlights smoothly toward white without hue skew; preferred if High/Ultra enables HDR emissives + `UnrealBloomPass` (blaster bolts, beacons, pickups).
- **`ACESFilmicToneMapping`** (current default in `src/main.js:599`): Higher contrast, but noticeably shifts saturated reds/yellows/blues under bright sun (`intensity = 2.2`).
- **Caveat:** Switching `renderer.toneMapping` at runtime recompiles materials (when rendering directly) or `OutputPass` defines (when using `EffectComposer`); keep one consistent curve per session (`NeutralToneMapping` is the cleanest universal default, with `toneMappingExposure` around `1.05–1.15`).

### 2.3 Stylized Rim Lighting (Zero Extra Passes, 100% `InstancedMesh`-Safe)

Injecting a view-space Fresnel rim into `MeshStandardMaterial` via `onBeforeCompile` (replacing `#include <dithering_fragment>` or `#include <opaque_fragment>`):

```glsl
// ~5 ALU ops in fragment shader, works identically on InstancedMesh & SkinnedMesh:
vec3 rimViewDir = normalize(vViewPosition);
float rim = 1.0 - max(dot(normalize(normal), rimViewDir), 0.0);
float rimFactor = smoothstep(0.55, 0.92, rim) * uRimStrength;
gl_FragColor.rgb += uRimColor * rimFactor;
```

- **Cost:** 0 extra draw calls, 0 extra render targets, ~5 fragment ALU ops.
- **Payoff for toy-box readability:**
  - Gives Zombies (`Walker`, `Runner`, `Brute`) crisp silhouette separation against dark foliage and shadows even with `castShadow = false`.
  - Gives Cars and Pickups a tactile toy-miniature edge highlight that reads from the follow-camera distance.
- **Note:** Gate `uRimStrength = 0` (or skip shader hook) on Low tier; enable on Medium–Ultra.

### 2.4 Mobile Shader Precision (`mediump` / FP16)

Both the Arm Mali GPU Best Practices Guide and Qualcomm Adreno Mobile Best Practices state that mobile scalar/unified ALUs deliver up to **2× fragment throughput and 2× power efficiency** with 16-bit floating point (`mediump` / FP16) vs 32-bit (`highp`), while warning that global world positions and `gl_Position` must remain `highp` (especially important on our 1,500 m radius planet!). Three.js `WebGLRenderer({ precision: 'highp' })` is the default; keep `highp` for vertex positions and world-space triplanar coordinates (`vPlanetWorldPos`), and avoid unnecessary `highp` temporaries in custom fragment hooks.

---

## 3. Lighting & Shadows on a Spherical Planet

### 3.1 Three.js v0.187 Shadow Map Types (`WebGLShadowMap.js` & `shadowmap_pars_fragment.glsl.js`)

| Shadow Type | `three@0.187.0` Behavior | Fragment Sampling Cost | Recommendation |
| --- | --- | --- | --- |
| `PCFSoftShadowMap` | **Removed in r186** (`WebGLShadowMap.js:99-102` logs a warning and falls back to `PCFShadowMap`). | N/A | **Remove from `src/main.js:598` immediately.** |
| `PCFShadowMap` | Hardware `sampler2DShadow` + 5-sample Vogel disk rotated per pixel with Interleaved Gradient Noise (`shadowmap_pars_fragment.glsl.js:171-185`) = **20 effective hardware PCF taps**. | Medium-High (5 hardware-PCF texture fetches/fragment) | **Medium (1024²), High (2048²), Ultra (2048²).** |
| `BasicShadowMap` | Single `texture2D` depth compare (`shadowmap_pars_fragment.glsl.js:260-299`). | Low (1 fetch/fragment) | **Optional Low fallback** (512²), though **shadows off + ground contact blob decal** under Car/Player is cleaner and cheaper on Low. |
| `VSMShadowMap` | 2-pass separable blur + variance test; forces all receivers to also cast shadows. | High + light-bleeding artifacts on boxy Kenney buildings | **Do not use.** |

### 3.2 Why `CSM.js` (Cascaded Shadow Maps) Should NOT Be Used Here

Direct inspection of `node_modules/three/examples/jsm/csm/CSM.js` reveals four concrete blockers for `chats-cool-game`:

1. **Spherical planet pole singularity:** `CSM.js:22, 371` hardcodes `_up = new Vector3(0, 1, 0)` in `_lightOrientationMatrix.lookAt(_origin, this.lightDirection, _up)`. Because our planet's local up and sun direction rotate continuously across the sphere (`src/main.js:652-674`), `lightDirection` aligns with `±Y` near the poles and causes `CSM` frustums to twist/flip.
2. **Draw-call multiplication:** `CSM` creates `cascades` separate `DirectionalLight`s (`CSM.js:200-215`), re-rendering every shadow-casting `InstancedMesh` 2–3× per frame — blowing mobile draw-call and vertex budgets.
3. **Shader hook collision:** `csm.setupMaterial(mat)` patches `onBeforeCompile`, conflicting with `groundMat.onBeforeCompile` (triplanar terrain) and any Fresnel rim hook unless manually composed.
4. **Unnecessary range:** Our follow camera sits at ~8 m altitude with geometric horizon fog ending at ~110–155 m (`src/main.js:588-591`). A single texel-snapped `DirectionalLight` with a `±45 m` box (Medium, 1024² = 8.8 cm/texel) or `±55 m` box (High/Ultra, 2048² = 5.4 cm/texel) covers the entire high-detail foreground cleanly.

---

## 4. Post-Processing, Outlines & AO: Cost & `InstancedMesh` Compatibility

### 4.1 Mobile TBDR Bandwidth Reality

Every 2021 mid-range mobile GPU (Arm Mali, Qualcomm Adreno, Apple GPU) is a **Tile-Based Deferred Renderer (TBDR)**. Per Arm's *Mali GPU Best Practices* and Qualcomm's *Adreno Mobile Best Practices*:

- **Default framebuffer 4x MSAA** stays in on-chip tile memory and resolves inline on tile writeback (**~500 MB/s** at 1080p60).
- **Offscreen `EffectComposer` with `WebGLRenderTarget({ samples: 4 })`** resolves via `gl.blitFramebuffer()` (`WebGLTextures.js:2403`, `WebGLRenderer.js:3528`), forcing the GPU to write and resolve 4× multisample buffers to external RAM (**~3.9 GB/s** at 1080p60 — **7.8× bandwidth**).
- Every additional post-processing pass flushes tiles to main RAM and reloads them in the next pass, causing thermal throttling on sustained mobile sessions.

### 4.2 Technique Cost & Compatibility Matrix (`three@0.187.0`)

| Technique | Extra Render Targets | Extra Passes / Scene Re-renders | `InstancedMesh` + Kenney GLB Compatibility | Mobile (2021 Mid-Range) | Desktop (High / Ultra) |
| --- | --- | --- | --- | --- | --- |
| **Direct `WebGLRenderer` (`antialias: true`)** | 0 | 0 | Full | **Recommended (Low/Med)** — inline 4x MSAA on TBDR | Baseline |
| **`EffectComposer` + `RenderPass` + `OutputPass`** | 2× `HalfFloatType` full-res (`EffectComposer.js:69-81`) | +1 fullscreen copy/tonemap; `glBlitFramebuffer` if `samples > 0` | Full | **Avoid** (bandwidth + MSAA resolve cost) | **Recommended (High/Ultra)** |
| **`UnrealBloomPass`** | **11× `HalfFloatType`** (1 bright + 5 H + 5 V mips, `UnrealBloomPass.js:99-129`) | **13 fullscreen/mip passes** (high-pass + 10 Gaussian blurs, kernels 6–22 + composite + copy) | Full (works best with `threshold ≥ 0.9` + emissive bolts/beacons/coins) | **Disable** (11 RTs thrash TBDR bandwidth) | **Enable (High/Ultra)** at half-res / subtle strength `0.25–0.45`, threshold `0.9–1.0` |
| **`OutlineEffect`** (`effects/OutlineEffect.js`) | 0 | **+1 full scene re-render** (2× draw calls & vertices) | **BROKEN on `InstancedMesh`** (`OutlineEffect.js:85` omits `instanceMatrix` in `calculateOutline`). Also splits hard-edged Kenney GLB vertices. | **Never use** | **Never use** |
| **`OutlinePass`** (`postprocessing/OutlinePass.js`) | **7 RTs** (mask, depth, downsample, 2 blur, 2 edge, `OutlinePass.js:156-188`) | **+2 scene re-renders** + 7 fullscreen passes | Supports `instanceMatrix` (`line 584`), but outlines an entire `InstancedMesh` as one merged group rather than per-instance silhouettes. | **Never use** | **Avoid** (wrong tool for whole-scene outlines; overkill for selection) |
| **Selective Hero Inverted-Hull Outline** (custom) | 0 | +2–4 draw calls (active Car, Player, Beacon only) | Not used on instanced props/zombies. Requires averaged/smoothed normals (Kenney GLBs use flat/hard edges that crack if extruded along face normals). | Optional (skip on Low) | Optional stylistic accent on hero Car/Player |
| **Fresnel Rim Lighting (`onBeforeCompile`)** | 0 | 0 | **Full** (`InstancedMesh`, `instanceColor`, all Kenney GLBs) | **Enable (Medium+)** | **Enable (Medium+)** |
| **`GTAOPass`** (`postprocessing/GTAOPass.js`) | 2–3 full-res RTs (normal, depth, AO + denoise) | **+1 full scene re-render** (`MeshNormalMaterial` override, `GTAOPass.js:513, 649`) + AO + Poisson denoise | Full (`MeshNormalMaterial` supports instancing), but re-renders every terrain chunk, town, zombie, and biome prop. | **Disable** (prohibitive fill-rate & scene re-render) | **Ultra desktop only** (half-res AO or 8–12 samples; adds crisp contact grounding around boxy toy buildings/cars) |
| **`FXAAPass` vs `SMAAPass` vs `samples: 4`** | FXAA: 0 extra; SMAA: 2 `HalfFloatType` RTs (`SMAAPass.js:36-46`); MSAA: multisample FBO | FXAA: +1 pass (after `OutputPass`, sRGB); SMAA: +3 passes (before `OutputPass`, linear); MSAA: `glBlitFramebuffer` | Full | Use **default FBO MSAA** (no composer) | **High/Ultra desktop:** `WebGLRenderTarget({ samples: 4, type: HalfFloatType })` on `EffectComposer` (crispest edges on thin fences/antennas); fallback to `SMAAPass` if `MAX_SAMPLES < 4`. |

---

## 5. Mobile vs Desktop GPU Budgets & Quality Tiers

### 5.1 Target Hardware Baselines

- **2021 Mid-Range Mobile Baseline:** Snapdragon 750G / 765G / 778G (Adreno 619 / 620 / 642L), MediaTek Dimensity 800U / 900 (Mali-G57 / G68), or Apple A13/A14. Shared unified memory, TBDR, tight thermal envelope (sustained load throttles clocks within 2–5 minutes if frame budget is exceeded).
- **Primary-source budgets (Arm Mali Guide v3.4 + mobile WebGL2 practice):**
  - **OpenGL ES / WebGL2 draw calls:** Arm recommends **< 500 draw calls/frame** ceiling; for sustained 60 FPS without thermal throttling in browser WebGL2 (JS + ANGLE overhead), target **≤ 120–180 draw calls/frame** on Mobile Medium (and ≤ 100 on Low).
  - **Visible triangles:** **100K–250K** on 2021 mid-range mobile (keep triangles ≥ 4–10 px² to avoid 2×2 quad over-shading); **500K–1.5M+** on desktop.
  - **Frame time:** **16.6 ms** (60 FPS) target; **33.3 ms** (30 FPS) floor on Low/throttled mobile.
  - **Decoded GPU texture memory:** **< 150–250 MB** on mobile (remember RGBA8 + mipmaps = `width × height × 4 × 1.33` bytes; Kenney kits are small colormaps, which is a huge advantage).

### 5.2 Recommended Quality Tier Feature Gates

| Setting / Feature | **Low** (Old / Throttled Mobile, Software/iGPU) | **Medium** (2021 Mid-Range Phone Default) | **High** (Desktop Default / Flagship Mobile) | **Ultra** (Discrete Desktop GPU) |
| --- | --- | --- | --- | --- |
| **Target FPS** | 30–60 FPS | 60 FPS (stable) | 60 FPS | 60–120 FPS |
| **Render Pipeline** | Direct `WebGLRenderer` (no `EffectComposer`) | Direct `WebGLRenderer` (no `EffectComposer`) | `EffectComposer` (`HalfFloatType`, `samples: 4`) | `EffectComposer` (`HalfFloatType`, `samples: 4`) |
| **DPR Cap (`computePixelRatio`)** | `1.0` (or `min(dpr, 1.25)`) | `min(dpr, 1.5)` | `min(dpr, 2.0)` | `min(dpr, 2.0)` |
| **Anti-Aliasing** | Off (`antialias: false`) or default FBO if free | Default FBO 4x MSAA (`antialias: true`, inline TBDR) | Composer 4x MSAA (`samples: 4`; `SMAAPass` fallback) | Composer 4x MSAA (`samples: 4`) |
| **Shadows** | **Off** + simple dark contact blob decal under Car & Player | `PCFShadowMap`, **1024×1024**, `±42 m` frustum, texel-snapped | `PCFShadowMap`, **2048×2048**, `±55 m` frustum, texel-snapped | `PCFShadowMap`, **2048×2048**, `±65 m` frustum, texel-snapped |
| **Shadow Casters** | None | Active Car, Player, Town buildings & solid props (Zombies & clutter `false`) | Same + road-shoulder solids | Same (Zombies stay `false` per `IDENTITY.md`) |
| **Materials** | `MeshLambertMaterial` on terrain/props; matte `MeshStandardMaterial` on hero Car | Stylized `MeshStandardMaterial` (class-tuned roughness) + PMREM IBL | Stylized `MeshStandardMaterial` + PMREM IBL | Stylized `MeshStandardMaterial` + optional clearcoat on active Car |
| **Tone Mapping** | `NeutralToneMapping` | `NeutralToneMapping` | `NeutralToneMapping` (or `AgXToneMapping` with bloom) | `NeutralToneMapping` (or `AgXToneMapping` with bloom) |
| **Fresnel Rim Lighting** | Off | **On** (Zombies, Cars, Pickups) | **On** (Zombies, Cars, Pickups) | **On** (Zombies, Cars, Pickups) |
| **Bloom (`UnrealBloomPass`)** | Off | Off | **On** (half-res, subtle `strength: 0.3`, `threshold: 0.92`, `radius: 0.35`) | **On** (half-res, `strength: 0.35`, `threshold: 0.90`, `radius: 0.4`) |
| **Ambient Occlusion (`GTAOPass`)** | Off | Off | Off | **On** (half-res or 8–12 samples + Poisson denoise) |
| **Prop / Clutter Density** | 50% biome clutter (keep all solid obstacles for gameplay parity!) | 75–100% clutter | 100% clutter | 100% clutter |
| **Particle Budget (`effects.js`)** | 40% cap | 75% cap | 100% cap | 125% cap |
| **Draw Call Budget** | ≤ 100 | ≤ 160 | ≤ 300 | ≤ 450 |

> **Gameplay parity invariant:** Quality tiers must **never** alter solid obstacle placement, Zombie cap (`ZOMBIE_CAP = 150`), physics, or collision radii — only non-colliding visual clutter, particles, shaders, shadows, and post-processing.

---

## 6. Reliable Runtime GPU & Frame-Time Auto-Detection

### 6.1 What NOT to Rely On

- **`WEBGL_debug_renderer_info` alone:** MDN documents that browsers mask or disable this extension for privacy (e.g., Firefox `privacy.resistFingerprinting`, Safari/iOS returning generic `"Apple GPU"`). It is useful only as a **soft negative signal** (e.g., detecting software renderers like `SwiftShader`, `llvmpipe`, `Microsoft Basic Render Driver` → force **Low**).
- **`EXT_disjoint_timer_query_webgl2`:** MDN marks it *Limited availability* (not Baseline; unavailable on Safari/iOS and restricted in several browsers to mitigate timing side-channels). Do not depend on GPU timer queries for shipping quality selection.

### 6.2 Recommended 3-Stage Hybrid Strategy

1. **Stage 1 — Cold-Start Tier Selection (before first Run, zero-stall):**
   - Check `gl.getParameter(gl.MAX_TEXTURE_SIZE)`, `gl.getParameter(gl.MAX_SAMPLES)` (WebGL2), `gl.getExtension('EXT_color_buffer_half_float')` (required for `HalfFloatType` `EffectComposer` targets).
   - If software renderer detected via unmasked renderer string (`SwiftShader|llvmpipe|Software|Basic Render`) or `MAX_TEXTURE_SIZE < 4096` → start at **Low**.
   - If touch-primary / mobile viewport (`matchMedia('(pointer: coarse)')` or `navigator.maxTouchPoints > 0` with small screen):
     - Low RAM / cores (`navigator.deviceMemory <= 3` or `navigator.hardwareConcurrency <= 4`) → **Low**.
     - Otherwise → **Medium** (never cold-start mobile into `EffectComposer` High/Ultra).
   - If desktop (`pointer: fine`):
     - If `EXT_color_buffer_half_float` supported and `MAX_SAMPLES >= 4` → start at **High** (reserve **Ultra** for explicit user opt-in or strong sustained headroom).
     - Otherwise → **Medium**.

2. **Stage 2 — Rolling Frame-Time Governor (in `Auto` mode only):**
   - Measure `requestAnimationFrame` deltas (`dtMs`) during active `playing` state (ignore frames immediately after menu transitions, chunk builds, or tab un-hiding where `dtMs > 100 ms`).
   - Maintain a sliding window of the last 120 frames (~2 s) and compute the 90th-percentile frame time (`p90Ms`).
   - **Step-down rule:** If `p90Ms > 22 ms` (sustained < 45 FPS) for 3 consecutive windows (6 s), step down 1 tier (`Ultra → High → Medium → Low`) and start a 20 s cooldown.
   - **DPR micro-scaling before tier drop:** On Medium/High, dropping `pixelRatio` by `0.25` (down to `1.0`) can recover fill-rate headroom without a jarring shader/shadow toggle.
   - **No aggressive step-up mid-Run:** Avoid oscillating upward during gameplay (stepping up can trigger shader recompilation / FBO reallocation stutters). Only step up on a fresh Run or if user selects a preset.

3. **Stage 3 — Explicit User Override:**
   - Expose a **Graphics Quality** setting (`Auto`, `Low`, `Medium`, `High`, `Ultra`) in `src/settings.js` (mirroring the existing `Controls: Auto / Touch / Desktop` pattern in `IDENTITY.md`). When set to a manual tier, disable the Stage 2 governor.

---

## 7. Concrete Next Steps for Implementation Tickets

1. **Immediate bugfix:** Replace `THREE.PCFSoftShadowMap` with `THREE.PCFShadowMap` in `src/main.js:598` to eliminate the r186+ deprecation warning.
2. **Renderer & Quality Tier module (`src/graphicsQuality.js` — pure logic, unit-tested):** Define the 4 tier configs, cold-start heuristic, and rolling `p90Ms` hysteresis governor, wired to `src/settings.js`.
3. **Stylized PBR + Rim + Tone Mapping pass:** Switch to `NeutralToneMapping`, assign class-based roughness in `repairMaterials()` (keeping matte terrain/foliage and giving Cars/Blasters/Pickups satin-gloss sheen), and add the zero-pass Fresnel rim hook for Zombies, Cars, and Pickups.
4. **High/Ultra `EffectComposer` path:** Gate `EffectComposer` (`HalfFloatType`, `samples: 4`) + `UnrealBloomPass` (High/Ultra) + `GTAOPass` (Ultra) behind quality tier flags, keeping Low/Medium on direct `WebGLRenderer`.

---

## Primary Sources

- **Three.js v0.187.0 local source (`node_modules/three`, `three@0.187.0`):**
  - `src/constants.js:65-75` & `src/renderers/webgl/WebGLShadowMap.js:89-103` (`PCFSoftShadowMap` removed in r186; `PCFShadowMap` default).
  - `src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js:148-299` (5-sample Vogel disk + IGN hardware PCF = 20 effective taps vs 1-tap `BasicShadowMap`).
  - `src/renderers/shaders/ShaderLib/meshtoon.glsl.js` (no `<envmap_pars_fragment>` — ignores PMREM `scene.environment`).
  - `src/renderers/webgl/WebGLTextures.js:2403` & `src/renderers/WebGLRenderer.js:3485, 3528` (`gl.blitFramebuffer()` used for MSAA render-target resolve).
  - `examples/jsm/postprocessing/EffectComposer.js:69-81` (`HalfFloatType` ping-pong targets).
  - `examples/jsm/postprocessing/UnrealBloomPass.js:99-150` (11 `HalfFloatType` RTs, 5 mip levels, Gaussian kernels 6/10/14/18/22).
  - `examples/jsm/effects/OutlineEffect.js:82-114` (`calculateOutline` omits `instanceMatrix` — incompatible with `InstancedMesh`).
  - `examples/jsm/postprocessing/OutlinePass.js:156-188, 307-440, 584` (7 RTs, 2 scene re-renders, 7 fullscreen passes).
  - `examples/jsm/postprocessing/GTAOPass.js:143, 161, 322, 513, 649` (normal override scene re-render + AO + denoise).
  - `examples/jsm/csm/CSM.js:22, 200-215, 371` (hardcoded `_up = (0, 1, 0)` in `lookAt`, `cascades` directional lights).
- **Three.js Official Docs:**
  - Global constants (`AgXToneMapping`, `NeutralToneMapping`, `PCFShadowMap`, `PCFSoftShadowMap` deprecation): https://threejs.org/docs/pages/global.html
  - `MeshToonMaterial`: https://threejs.org/docs/pages/MeshToonMaterial.html
  - `EffectComposer`: https://threejs.org/docs/pages/EffectComposer.html
- **Arm Mali GPU Best Practices Developer Guide:**
  - Multisampling for OpenGL ES (inline 4x MSAA 500 MB/s vs `glBlitFramebuffer` 3.9 GB/s at 1080p60): https://cms.developer.arm.com/docs/101897/0201/fragment-shading/multisampling-for-opengl-es
  - Efficient render passes with OpenGL ES (TBDR tile memory, avoiding FBO switches): https://cms.developer.arm.com/docs/101897/0200/fragment-shading/efficient-render-passes-with-opengl-es
  - Draw call batching best practices (< 500 OpenGL ES ceiling): https://developer.arm.com/documentation/101897/0304/Optimizing-application-logic/Draw-call-batching-best-practices
  - Minimize precision (`mediump` / FP16 up to 2× speed/power): https://developer.arm.com/documentation/101897/0304/Shader-code/Minimize-precision
  - Triangle density (2×2 fragment quads, ≥ 10 fragments/primitive): https://support.arm.com/documentation/101897/0400/Primitives/Triangle-density
- **Qualcomm Adreno GPU Best Practices:**
  - Adreno Mobile Best Practices (screen-space triangle size ≥ 4 px, `mediump` 2× fragment throughput/power, GPR register pressure): https://docs.qualcomm.com/bundle/publicresource/topics/80-78185-2/mobile_best_practices.html
- **MDN / Khronos WebGL2 Specifications:**
  - `WEBGL_debug_renderer_info` (privacy masking / unreliability): https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info
  - `EXT_disjoint_timer_query` (limited availability, not Baseline): https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query
