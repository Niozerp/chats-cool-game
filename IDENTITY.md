# Blink and It's Over - Identity Doc

Working title, kept from the puzzle game this replaces (ADR-0003). Capitalized terms are defined in `GLOSSARY.md`. Decisions and their reasons live in `docs/adr/`.

## One-liner

A toy-box delivery roguelite: drive food across a small zombie-infested planet, get out to hand it over, and come back stronger next Run.

## Genre

Driving + Twin-stick Shooter + Roguelite.

## Core gameplay loop

1. **Take a Delivery.** The game assigns one at random: a Restaurant to pick up from and a Customer at a random distance.
2. **Drive.** Follow the compass and the Beacon. Roads are fast, Off-road is slower, and the swarm thickens the longer the Run lasts.
3. **Get out.** The Car cannot enter the Customer's Yard. Leave it at the gate, walk to the door On foot, and walk back. This is where Runs are lost.
4. **Get paid.** Deliveries pay Cash and Stars. Cash buys Guns, Gear, and Cars inside the Run. Stars buy Passive Upgrades between Runs.
5. **Level up.** Deliveries and kills raise the Driver Level, and each level offers a choice of Perks.

The loop repeats until the player dies. Every Run generates a new Planet.

## Pillars

1. **Shoot anywhere.** On foot or in a Car, the Gun is always live. The player carries it between Cars.
2. **Drifting is positioning.** A Drift decides where the Car goes and how it dodges. Where shots go does not depend on the Car's angle.
3. **The walk to the door is the risk.** The Car is armor and the place Hearts come back. Every Delivery makes the player leave it.
4. **Toy-box readability.** Everything is chunky, colorful, and legible at a glance. The target, the Yard, and the swarm should read from the driver's seat.

## World and look

- One spherical Planet per Run (ADR-0004), with no map edges. Driving in any direction returns to the start.
- Toy-box suburbs and populated countryside: Towns of houses around a Restaurant, Roads between Towns, fenced Yards, lone farmhouses, gentle hills, and seeded Biomes (forests, rocky areas, managed small fields, and industrial or roadside pockets) filled with instanced props so the Planet never feels bare.
- Toy scale: cars feel like toys, buildings like a playset. Slightly exaggerated proportions welcome.
- Cozy daytime palette with a toy-box infestation. Zombies are blocky toys that pop apart into pieces. Blasters, not realistic guns. No blood.

## Asset kits (all Kenney, all CC0 - no attribution required)

| Kit | Use |
| --- | --- |
| [Blaster Kit](https://kenney.nl/assets/blaster-kit) (40 assets, v2.1, some animated) | The Guns: Dart, Repeater, Scatter, Heavy, and their projectiles. |
| [Toy Car Kit](https://kenney.nl/assets/toy-car-kit) (100 assets, v1.2) | Cars: the Starter Car, Found Cars, and garage Cars. Item pickups for coins and drops. |
| [City Kit (Suburban)](https://kenney.nl/assets/city-kit-suburban) (40 assets, v2.0) | Towns: buildings, fences for Yards, driveways, paths, trees, planters. |
| [Blocky Characters](https://kenney.nl/assets/blocky-characters) | The player character On foot and Customers. |
| [Racing Kit](https://kenney.nl/assets/racing-kit) (110 assets, v1.0) | Extra Cars and roadside props. |
| [Food Kit](https://kenney.nl/assets/food-kit) (200 assets, v2.0) | The food being delivered. Pickup dressing. |
| [Holiday Kit](https://kenney.nl/assets/holiday-kit) (100 assets, v2.0, some animated) | Countryside dressing: cabins as farmhouses, trees, rocks. |
| [3D Road Tiles](https://kenney.nl/assets/3d-road-tiles) | Modular road tiles for Town streets. |
| [Animated Characters Survivors](https://kenney.nl/assets/animated-characters-survivors) (8 assets, animated) | The Zombies: Walker, Runner, Brute, told apart by scale and tint. |
| [Nature Kit](https://kenney.nl/assets/nature-kit) (CC0) | Biome vegetation and terrain dressing: trees, pines, bushes, flowers, grass tufts, logs, stumps, rocks, and boulders. |
| [City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) (CC0) | Industrial Yard and Roadside structures: warehouses, silos, tanks, chimneys, and yard props. |

Formats: GLB preferred for three.js (load with GLTFLoader). FBX/OBJ fallbacks exist but GLB is the pipeline.

Download all kits and store their GLB assets in the repo under `public/assets/<kit-name>/` (CC0, no attribution required). Every ticket can assume the kits are already present locally.

## Platform

- three.js, playable in the browser (desktop + phone), shipped as the single-file production build.
- Mobile-first (see `GLOSSARY.md`): every feature ships working on phone touch controls, and phones set the performance budgets. The budgets for this game are about 150 Zombies alive in one instanced mesh, no shadows from Zombies, terrain built in a ring around the player, and a steady frame rate on a 2021 mid-range phone.
- Touch and Desktop are separate Input backends (ADR-0005). Each is designed, tuned, and tested on its own. The game picks the active backend from the most recent input type, and a Controls setting (Auto, Touch, Desktop) overrides that.
- Touch: the left stick drives or walks, the right aim stick aims, a DRIFT button sits beside the left stick, and an ACTION button enters and exits the Car. Keep the minimum hit area around 48px.
- Desktop: W and Up throttle, S and Down brake and reverse, A, D and the arrows steer, Space is the Handbrake, E enters and exits the Car, and the mouse cursor aims at the ground. There is no pointer lock and no fire button.
- Landscape orientation recommended; handle portrait with a rotate prompt.
- Low draw-call budget: merge static geometry, share materials, instance the swarm, keep shadows cheap or optional.

## UI / UX

- Big, readable type. High contrast. One idea per screen. Menu options as large tiles, not small links.
- The HUD holds only these: the compass arrow and distance, the Freshness bar during the drop-off leg, Cash, Stars, the Driver Level bar, Hearts when On foot or Car health when driving, the Gun name, and the Radar.
- Short text where it matters, and nothing else. No story and no NPC dialogue in this version.

## Delivery design language

- Every Delivery has two legs: a drive-through pickup at a Restaurant, then a walk from the gate to a Customer's door.
- The Yard is always fenced. The player can clear it from the Car before getting out, and that choice is the heart of a Delivery.
- Freshness decays and never fails a Delivery. Time pressure costs money, not the order.
- The swarm is endless pressure. It scales with Run time, and no place on the Planet is safe. Opening a Shop, leveling up, or opening the Pause menu pauses the game; nothing else does.
- Cars are consumable. Car health, Wrecks, and Found Cars push the player from the Starter Car toward whatever runs next.
- Kills pay a little and Deliveries pay a lot. Circling to farm Zombies should never beat driving.

## Out of scope (for now)

- Multiplayer, character customization, gamepad support, key rebinding.
- Music, and audio files of any kind.
- Day/night cycle, weather, scripted horde events, bosses, and any Zombie type beyond Walker, Runner, and Brute.
- Shareable or daily-challenge Seeds.
- Story and NPC dialogue.
- Renaming the game.
