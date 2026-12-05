# Chat's Cool Game - Identity Doc

## One-liner

A toy-box suburban shooter where the world is a puzzle and your car is a gun platform.

## Genre

Shooter + Car Drifter + Puzzler.

## Core gameplay loop

1. **Run around** on foot through the suburban neighborhood.
2. **Find cars** scattered around the map. Each car type handles and shoots differently.
3. **Drift and shoot** from the car. Shooting while drifting is the skill expression: the car is your aim platform, movement, and puzzle key all at once.
4. **Solve puzzles.** Targets, switches, structures, and barriers are only reachable or breakable from a moving car. Shoot out of the car to hit them; the puzzle opens a path to the next area or next car.

Loop repeats: explore -> acquire car -> drive/shoot -> puzzle solved -> new area unlocks.

## Pillars

1. **The car is the weapon.** Shooting only makes sense from (and out of) a car. On foot you explore; in a car you fight and solve.
2. **Drifting is aiming.** Controls should make the drift feel like part of the shot, not a separate driving skill.
3. **Toy-box readability.** Everything is chunky, colorful, and legible at a glance. A puzzle's solution should be visible before it is understood.

## World and look

- Suburban neighborhood: houses, fences, driveways, trees, streets. Cozy daytime palette.
- Toy scale: cars feel like toys, buildings like a playset. Slightly exaggerated proportions welcome.
- Blocky characters for the player and NPCs.

## Asset kits (all Kenney, all CC0 - no attribution required)

| Kit | Use |
| --- | --- |
| [Toy Car Kit](https://kenney.nl/assets/toy-car-kit) (100 assets, v1.2) | Player cars, ramps, loops, track pieces, gates, item pickups. The shooter/drifter vehicles and stunt geometry. |
| [City Kit (Suburban)](https://kenney.nl/assets/city-kit-suburban) (40 assets, v2.0) | The world: buildings A-U, fences, driveways, paths, trees, planters. Puzzle props get built from these. |
| [Blocky Characters](https://kenney.nl/assets/blocky-characters) | Player character (on foot), NPCs, and any animated characters. |

Formats: GLB preferred for three.js (load with GLTFLoader). FBX/OBJ fallbacks exist but GLB is the pipeline.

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

- Puzzles are solved by car-mounted shooting, never by on-foot shooting.
- Puzzle elements must be visually distinct: color-coded targets, glowing switches, breakable structures.
- Cars gate puzzles: some targets need a fast car (timing), some need a heavy car (breakable), some need a drifty car (precision while sliding).
- Locked doors/gates open paths to new cars - cars are both the tool and the reward.

## Out of scope (for now)

- Multiplayer, character customization, procedural levels, combat on foot.
