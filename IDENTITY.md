# Blink and It's Over - Identity Doc

## One-liner

A toy-box suburban shooter where the world is a puzzle, on foot or behind the wheel.

## Genre

Shooter + Car Drifter + Puzzler.

## Core gameplay loop

1. **Run around** on foot through the suburban neighborhood.
2. **Find cars** scattered around the map. Each car type handles and shoots differently.
3. **Drift and shoot.** Shooting works both on foot and from the car. From the car it's the skill expression: the drift becomes part of the aim, and the car is movement, cover, and gun platform at once. On foot you trade mobility for precision and access to tight spots.
4. **Solve puzzles.** Targets, switches, structures, and barriers are shootable from foot or car, but the right approach matters: some shots need a moving car's angle or momentum, some need a standing precise shot. The solved puzzle opens a path to the next area or next car.

Loop repeats: explore -> shoot/puzzle on foot or by car -> acquire new car -> new area unlocks.

## Pillars

1. **Shoot anywhere.** On foot or in a car, the gun is always live. Cars change how you shoot (angle, speed, drift), not whether you can.
2. **Drifting is aiming.** Controls should make the drift feel like part of the shot, not a separate driving skill.
3. **Toy-box readability.** Everything is chunky, colorful, and legible at a glance. A puzzle's solution should be visible before it is understood.

## World and look

- Suburban neighborhood: houses, fences, driveways, trees, streets. Cozy daytime palette.
- Toy scale: cars feel like toys, buildings like a playset. Slightly exaggerated proportions welcome.
- Blocky characters for the player and NPCs.

## Asset kits (all Kenney, all CC0 - no attribution required)

| Kit | Use |
| --- | --- |
| [Blaster Kit](https://kenney.nl/assets/blaster-kit) (40 assets, v2.1, some animated) | The guns. All blasters (on foot and car-mounted), foam darts/bullets, clips, scopes, silencers, grenades, breakable targets, crates. |
| [Toy Car Kit](https://kenney.nl/assets/toy-car-kit) (100 assets, v1.2) | Player cars, ramps, loops, track pieces, gates, item pickups. The shooter/drifter vehicles and stunt geometry. |
| [City Kit (Suburban)](https://kenney.nl/assets/city-kit-suburban) (40 assets, v2.0) | The world: buildings A-U, fences, driveways, paths, trees, planters. Puzzle props get built from these. |
| [Blocky Characters](https://kenney.nl/assets/blocky-characters) | Player character (on foot), NPCs, and any animated characters. |
| [Racing Kit](https://kenney.nl/assets/racing-kit) (110 assets, v1.0) | Track tiles, racing vehicles, stunt/track props. Extra car types and driving-focused puzzle geometry. |
| [Food Kit](https://kenney.nl/assets/food-kit) (200 assets, v2.0) | Food and kitchen props. Chunky pickup items, puzzle props, scene dressing. |
| [Holiday Kit](https://kenney.nl/assets/holiday-kit) (100 assets, v2.0, some animated) | Seasonal dressing and props: cabins, trees, lights, candy canes, train. Holiday-themed areas and decorations. |
| [3D Road Tiles](https://kenney.nl/assets/3d-road-tiles) | Modular road tiles. Street and road layouts connecting the neighborhood and track pieces. |

Formats: GLB preferred for three.js (load with GLTFLoader). FBX/OBJ fallbacks exist but GLB is the pipeline.

Download all kits and store their GLB assets in the repo under `public/assets/<kit-name>/` (CC0, no attribution required). Every ticket can assume the kits are already present locally.

## Platform

- three.js, playable in the browser (desktop + phone).
- Mobile-first constraints:
  - Easy-to-read text, large touch targets, big menu buttons.
  - Touch controls: virtual stick or drag steering + fire button; keep minimum hit area ~48px.
  - Landscape orientation recommended; handle portrait with a rotate prompt.
  - Low draw-call budget: merge static geometry (buildings/fences), share materials, keep shadows cheap or optional.

## UI / UX

- Big, readable type. High contrast. One idea per screen.
- Menu options as large tiles, not small links.
- In-game HUD kept minimal: car health, ammo/cooldown, objective text.
- Objective text always visible and short ("Hit the red switch", "Find a car").

## Puzzle design language

- Puzzles can be solved from foot or car; some puzzles are tuned so the car's movement (angle, momentum, drift) is what makes the shot possible.
- Puzzle elements must be visually distinct: color-coded targets, glowing switches, breakable structures.
- Cars gate puzzles: some targets need a fast car (timing), some need a heavy car (breakable), some need a drifty car (precision while sliding).
- Locked doors/gates open paths to new cars - cars are both the tool and the reward.

## Out of scope (for now)

- Multiplayer, character customization.

Procedural levels moved into scope (see docs/procedural-rules.md and ADR-0002): Levels are generated from a Seed as the player plays, with validator guarantees.
