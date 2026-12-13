# Orbit Eats - Identity Doc

**Hot food. Small planet. Too many zombies.**

Orbit Eats replaces the working title "Blink and It's Over" (ADR-0003). Capitalized terms are defined in `GLOSSARY.md`. Decisions and their reasons live in `docs/adr/`.

## One-liner

A Saturday-morning arcade delivery roguelite: drive hot food across a small zombie-infested **Planet**, get out **On foot** to hand it over, and come back stronger next **Run**.

## Genre

Driving + Twin-stick Shooter + Roguelite.

## Core gameplay loop

1. **Take a Delivery.** Assigned at random: a **Restaurant** pickup and a **Customer** drop-off. Deliveries 1 and 2 are plain single-stop jobs; Deliveries 3+ roll at most one modifier (**Hot Order**, **Crowded Yard**, or **Double Order**). Consecutive hot drop-offs build a **Hot Streak** Cash multiplier.
2. **Drive and drift.** Follow the compass and the **Beacon**. **Roads** are fast, **Off-road** is slower, active **Drifts** charge a 2-tier **Drift Boost**, and the swarm thickens over time with periodic **Dinner Rush** surges and optional **Boss** encounters.
3. **Get out.** The **Car** cannot enter the **Customer**'s fenced **Yard**. Leave it at the gate, cross **On foot** to the **Drop-off zone**, and get back to the Car. This is where **Runs** are lost.
4. **Get paid and build.** **Deliveries** pay **Cash** and **Stars**. Cash buys **Guns**, 5-slot **Gear** (including **Bumper**), 6 playable **Cars** with signature passives, and doubling level-up rerolls inside the Run. Stars buy refundable **Passive Upgrades** between Runs alongside automatic career **Milestones**.
5. **Level up and push into Overtime.** Deliveries and kills raise the **Driver Level** for core and Behavior **Perks** that unlock automatic **Synergies**. Reaching **Shift Complete** (10 Deliveries or 12 minutes) awards bonus Stars and flows seamlessly into escalating **Overtime**.

The loop repeats until the player dies. Every Run generates a new Planet.

## Pillars

1. **Shoot anywhere.** On foot or in a Car, the Gun is always live. The player carries it between Cars.
2. **Drifting is positioning (and speed).** A Drift decides where the Car goes, how it dodges, and charges a 2-tier **Drift Boost**. Where shots go does not depend on the Car's angle.
3. **The walk to the door is the risk.** The Car is armor and the place Hearts come back. Every Delivery makes the player leave it.
4. **Saturday-morning toy-box readability.** Everything is chunky, colorful, silhouette-clean, and legible at a glance from the driver's seat. Blasters, toy-piece pops, zero blood, and zero floating damage numbers.

## Brand, world, and look (ADR-0008)

- **Brand identity:** Orbit Eats palette of deep navy (`#0e1626`), warm amber (`#ffcc22` / `#fbbf24`), punchy coral (`#ff5757`), and fresh mint (`#38e07b`), self-hosted **Fredoka** display type and **Plus Jakarta Sans** (`tabular-nums`) UI type, an orbiting-Planet vector emblem, and a live orbiting 3D Planet diorama on the title screen.
- **Spherical Planet:** One real sphere per Run (ADR-0004) with no map edges. Driving in any direction returns to the start.
- **Populated toy-box world:** Towns around Restaurants, Roads and multi-story vertical landmarks (ground streets, Story 2 elevated expressways with merge ramps, Story 3 rooftop pads), giant Food Kit Restaurant signs, Orbit Eats HQ flagship sign, distinct Shop fronts, Biome-flavored fenced Yards, signature Biome landmarks, player-triggered explosive barrels, smashable Cash crates, and seeded Biomes filled with instanced props (ADR-0006).
- **Stylized PBR rendering:** `THREE.NeutralToneMapping`, class-tuned roughness (`0.35–0.48` satin toy-plastic on Cars, Blasters, and pickups vs `0.85–0.95` matte on terrain, buildings, wood, and stone), zero-pass view-space Fresnel rim lighting on Medium–Ultra (100% `InstancedMesh`-compatible), a single texel-snapped `THREE.PCFShadowMap` directional shadow map, and pooled multi-shape VFX plus ground decals and skid ribbons. No `CSM.js`, `OutlineEffect`, `OutlinePass`, `MeshToonMaterial`, chromatic aberration, film grain, or motion blur.
- **Atmospheric lighting cycle:** A continuous 10 to 12 minute 5-phase lighting cycle (**Morning**, **Golden Hour**, **Coral Sunset**, **Twilight Dusk**, **Dawn**) backed by Kenney CC0 Skyboxes Space equirectangular textures and lazy PMREM IBL, with glowing Dusk headlights, streetlights, Restaurant awnings, and active Customer porch lights. Lighting and optional Biome ambient particles never reduce visibility or change Car physics.
- **Adaptive 4-tier quality (`Auto`, `Low`, `Medium`, `High`, `Ultra`):**
  - **Low** (`<= 100` draw calls, DPR `1.0`, direct forward, `MeshLambertMaterial` on terrain/static, shadows off + contact blob decal, Fresnel off).
  - **Medium** (2021 mid-range mobile default: `<= 160` draw calls, DPR `<= 1.5`, direct forward with inline 4x MSAA, 1024x1024 `PCFShadowMap`, stylized PBR + Fresnel rim).
  - **High** (desktop default: `<= 300` draw calls, DPR `<= 2.0`, `EffectComposer` with `HalfFloatType` 4x MSAA, 2048x2048 `PCFShadowMap`, subtle half-res `UnrealBloomPass`).
  - **Ultra** (discrete desktop: `<= 450` draw calls, DPR `<= 2.0`, `EffectComposer` + `UnrealBloomPass` + `GTAOPass`, optional hero Car `MeshPhysicalMaterial` clearcoat).
  - Cold-start `Auto` detection + rolling p90 frame-time hysteresis governor steps down one tier if sustained p90 exceeds `22 ms` and never steps up mid-Run. **Strict gameplay-parity invariant:** quality tiers never change solid obstacles, collision radii, the 150-Zombie cap, or gameplay-critical cues.

## Asset kits (all 12 Kenney kits, all CC0 - no attribution required)

| Kit | Use |
| --- | --- |
| [Blaster Kit](https://kenney.nl/assets/blaster-kit) (40 assets, v2.1, some animated) | The 10 Guns and their blaster projectiles. |
| [Toy Car Kit](https://kenney.nl/assets/toy-car-kit) (100 assets, v1.2) | Cars: Starter Car, Found Cars, and garage Cars. Item pickups for coins and drops. |
| [City Kit (Suburban)](https://kenney.nl/assets/city-kit-suburban) (40 assets, v2.0) | Towns: buildings, fences for Yards, driveways, paths, trees, planters. |
| [Blocky Characters](https://kenney.nl/assets/blocky-characters) | The player character On foot and Customers. |
| [Racing Kit](https://kenney.nl/assets/racing-kit) (110 assets, v1.0) | Extra Cars and roadside props. |
| [Food Kit](https://kenney.nl/assets/food-kit) (200 assets, v2.0) | Food being delivered, giant Restaurant rooftop signs, and pickup dressing. |
| [Holiday Kit](https://kenney.nl/assets/holiday-kit) (100 assets, v2.0, some animated) | Countryside dressing: modular cabin parts, trees, rocks. |
| [3D Road Tiles](https://kenney.nl/assets/3d-road-tiles) | Modular road tiles for Town streets and elevated expressways. |
| [Animated Characters Survivors](https://kenney.nl/assets/animated-characters-survivors) (8 assets, animated) | The 5 Zombie archetypes (**Walker**, **Runner**, **Spitter**, **Bomber**, **Brute**) plus **Boss**, told apart by scale, silhouette, and tint. |
| [Nature Kit](https://kenney.nl/assets/nature-kit) (CC0) | Biome vegetation and terrain dressing: trees, pines, bushes, flowers, grass tufts, logs, stumps, rocks, and boulders. |
| [City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) (CC0) | Industrial Yard and Roadside structures: warehouses, silos, tanks, chimneys, explosive barrels, and yard props. |
| [Skyboxes Space](https://kenney.nl/assets/skyboxes-space) (5 equirectangular textures, v1.0, CC0) | Space skybox textures (`day`, `band`, `nebula`, `galaxy`, `dark`) backing the 5-phase atmospheric lighting cycle and PMREM IBL. |

Formats: GLB preferred for 3D models (`GLTFLoader`), PNG equirectangular textures for skyboxes.

Keep all 12 full Kenney CC0 kits in the repo's non-public source asset directory (`assets-src/`) so every ticket can assume them locally; the Vite production build copies and content-hashes only the referenced subset (ADR-0010).

## Audio and adaptive music (ADR-0009)

- **Bus graph:** `sfxBus`, `vehicleBus`, and `musicBus` routed through `masterGain` into a `DynamicsCompressorNode` limiter so 150-Zombie swarms never clip.
- **Priority-capped SFX & vehicle audio:** 12 concurrent one-shot SFX voices on Low/Medium and 16 on High/Ultra with 3 priority tiers, 45–60 ms swarm cooldowns, distinct procedural recipes for all 10 Guns, and one zero-allocation persistent vehicle synth with per-Car tonal presets, Drift tire screech, and 2-tier Drift Boost cues.
- **Optional CC0 hero clips:** Curated human-made CC0 audio only (mono LAME-tagged MP3, 44.1 kHz, 96–128 kbps, capped at `<= 1 MB` total with a per-file source/license manifest), falling back cleanly to procedural synthesis if missing or undecodable. Zero AI-generated audio.
- **0 KB adaptive soundtrack:** Lookahead-sequenced procedural music (25 ms tick / 100 ms lookahead) with quantized vertical stem remixing across 5 states (Menu, Cruising, On foot / Yard Danger, Dinner Rush / Boss / Overtime, and low-pass ducked Shop / Pause / Level-up) plus key-matched stingers.
- **Mobile & accessibility:** Reliable first-gesture unlock, iOS `'ambient'` session (respects hardware silent switch), `visibilitychange` suspend/resume, iOS `interrupted` recovery, 250 ms `currentTime`-freeze watchdog, Master/Music/SFX sliders plus Mute toggle, and visual pairing for every gameplay-critical audio cue.

## Platform, inputs, and delivery (ADR-0007 & ADR-0010)

- **Multi-asset Vite 8 + PWA delivery:** Built with Vite 8 (`base: '/chats-cool-game/'`, dedicated `three` vendor chunk), deployed to GitHub Pages via GitHub Actions, and packaged as an installable PWA via `vite-plugin-pwa` (`generateSW`, `registerType: 'prompt'`) with 3-tier asset loading and offline caching. Retires the legacy committed single-file `index.html` and `file://` workflow.
- **Mobile-first budgets:** Baseline target is steady performance on a 2021 mid-range phone (`Low`/`Medium` direct forward rendering with inline MSAA, 150 Zombies in one `InstancedMesh`, no Zombie shadows, streaming terrain ring).
- **Three isolated Input backends (ADR-0007):** Touch, Desktop, and Gamepad keep zero shared control state. `Controls` setting supports `Auto`, `Touch`, `Desktop`, and `Gamepad` (default `Auto`), hot-swapping cleanly with a `0.25` Gamepad activity gate, preserved Desktop palm-touch guard, and active-controller disconnect auto-pause.
  - **Touch:** Left stick drives or walks, right aim stick aims and auto-fires, DRIFT and ACTION buttons (`>= 48px` hit areas, Normal/Large sizing), optional Aim Assist and progressive haptics.
  - **Desktop:** 7 rebindable core actions (`throttle`, `brake`, `steerLeft`, `steerRight`, `handbrake`, `action`, `pause`) with primary and secondary slots matched via `KeyboardEvent.code`, captured `event.key` labels, conflict swap, and Reset to Defaults; mouse cursor aims at the ground with no pointer lock and no fire button.
  - **Gamepad:** Standard arcade twin-stick layout (Left Stick X steer, RT throttle, LT brake/reverse, LB or A Handbrake, Left Stick 360 walk, Right Stick 360 aim + auto-fire `>= 0.25`, X/Y Action, Start Pause, D-pad/stick menu nav), configurable deadzone (`10%–35%`), raw non-standard fallback, and progressive dual-rumble.
- **Mobile browser polish & saves:** `viewport-fit=cover` safe-area HUD/Touch padding, dismissible portrait rotate prompt, progressive Android fullscreen + landscape orientation lock, active-play Screen Wake Lock, zero-nag PWA Install App button gated on `beforeinstallprompt`, and versioned `localStorage` saves (`orbit_eats_*`, `schemaVersion: 2`, `< 5 KB`) with one-time `blink_*` migration and JSON Export/Import in Settings.

## UI, HUD, and onboarding

- **Legibility and accessibility:** Big, readable type (`>= 14px` HUD text), high contrast, one idea per screen, large tile actions, `:focus-visible` keyboard/Gamepad focus rings, `aria-live` announcements, Camera Shake toggle, Reduced Motion (auto-enabled from `prefers-reduced-motion: reduce`), and baked-in colorblind-safe shape + color redundancy.
- **Title and first-Run onboarding:** Clean vertical action stack (Resume Run when available, Play, Spend Stars, Settings, Install App only when supported) over the live 3D Planet diorama. On Run 1, brief non-blocking one-line hints tailored to the active Input backend appear during the Grace period and Deliveries 1–2 and auto-dismiss on action, with a Reset Hints button in Settings.
- **Live HUD:** Target-only Compass arrow and distance, Freshness bar during drop-off, Cash, Stars, Driver Level bar, Hearts On foot or Car health driving, Gun name, threat-only shape-and-color-coded Radar (5 Zombie types + Boss icon), backend-aware context prompts (`E`, `X`, or Touch `ACTION`), and conditional callouts (Delivery modifier badge, Hot Streak pill, slim Drift Boost bar, non-blocking arcade banners, Boss health bar in range). Local opt-in Performance HUD (`?debug=1` or Settings, off by default, zero telemetry).
- **Menus:** 1-tap stat-delta Shop cards, Behavior/Synergy tags and doubling Cash Reroll on Level Up, Current Build summary on Pause, Orbit Eats Shift Receipt on Run Over, 2-tab Spend Stars hub (Passive Upgrades with free Refund All + Career Milestones), and 4-tab Settings modal (`Audio`, `Graphics`, `Controls`, `Data`).

## Delivery design language

- Every Delivery has two legs: a drive-through pickup at a Restaurant, then a walk from the gate to a Customer's door (**Double Orders** chain two sequential stops).
- The Yard is always fenced. The player can clear it from the Car before getting out, and that choice is the heart of a Delivery.
- Freshness decays down to a 10% floor and never fails a Delivery. Time pressure costs Cash and **Hot Streak** momentum, not the order.
- The swarm is endless pressure with periodic **Dinner Rush** surges and optional **Boss** Zombies that never block Yard gates or lock Deliveries. Opening a Shop, leveling up, or opening Pause pauses the game; nothing else does.
- Cars are consumable. Car health, Wrecks, 6 playable Cars with signature passives, and Found Cars keep vehicle choice active throughout a Run.
- Kills pay a little and Deliveries pay a lot. Even during Dinner Rush and Overtime, circling to farm Zombies never beats driving.

## Out of scope

- Multiplayer, co-op, or backend-hosted leaderboards.
- Heavy story campaign, cutscenes, or NPC dialogue systems.
- Native app-store wrappers (Tauri, Electron, Capacitor).
- AI-generated art, textures, 3D models, or audio/music.
