# Level Design Guide

How to build good Levels for Blink and It's Over. Read IDENTITY.md first; this guide applies its pillars to Level content. Terminology follows GLOSSARY.md (Level, Area, Gate, Puzzle, Car, Slice).

Hand-authored Levels follow this guide directly. Generated Levels follow docs/procedural-rules.md, which encodes the same rules as validator checks; this guide explains the intent behind those checks.

## What a Level is

A Level is a self-contained chunk loaded from data and picked from Level Select. Inside it, the player loops: explore on foot -> find a Car -> shoot/drift -> solve the Puzzle -> the Gate opens -> next Area or next Car. Your job as a level designer is to pace that loop and make it readable from the first frame.

## Ground rules

1. Data only. A Level is a config - a Spine of Area configs joined by Gates, plus at most one optional Side Area (`LevelConfig` in `src/levels.js`; Areas as in `src/streetLayout.js`) - never shell code. The render shell interprets the config; the logic layer (`src/puzzle.js`, `src/levels.js`) validates it and fails loudly with named errors on bad data.
2. Mobile-first. The whole Level must be playable and readable on a phone in landscape. If a sightline, gate, or puzzle only works on a desktop monitor, it is wrong.
3. Pillar check. Every Area should exercise at least one pillar: shoot anywhere, drifting is aiming, toy-box readability. An Area that exercises none of them is filler.
4. Cars gate puzzles. A new Car is both the tool and the reward. A well-placed Gate hands the player a Car that makes the previous Area's "impossible" target trivial.

## Readability: the solution is visible before it is understood

- The player should see the Gate, the Puzzle target, and the next Car's location within seconds of spawning. Long sightlines down the street, color-coded targets (red = shoot), and glowing switches do this for free.
- Every Puzzle element is visually distinct: red targets, glowing switches, obviously breakable structures. Never hide the interactive element in the dressing.
- One idea per Area. If an Area needs two sentences of objective text, it is two Areas.
- Objective text stays short and always visible ("Hit the red target 2/3", "Reach the gate"). The HUD text comes from the logic layer; if you need different text, the puzzle type needs a new objective string, not a paragraph.

## Pacing the loop

- Spawn with something to shoot. The playerSpawn should put at least one optional target in view. Shooting is the toy; let them play with it before asking anything of them.
- The Car should be findable in under 30 seconds in the first Area of a Level. Later Areas can hide Cars behind sub-puzzles, but the find must always be legible (a visible driveway, a fence gap, a ramp leading to it).
- Escalate the movement requirement, not the raw number of hits. Going from hitsNeeded 3 to 10 is padding. Going from "3 standing shots" to "3 shots that require a drifting angle" is design. hitsNeeded above 5 is almost always wrong.
- End every Area at a Gate. Gates are the level's punctuation: solve, gate opens, reward visible through the opening (next Car, next street). Never end an Area on a dead end.

## Designing Car-gated puzzles

Each Car type has its own handling (speed, grip, drift) and gun. Match the Puzzle to what the Car actually does:

- Speed Car: timing puzzles. Targets that are only exposed in a window, or a gate that opens while moving.
- Heavy Car: breakables. Barriers and structures that must be rammed or shot from a stable heavy platform.
- Drifty Car: precision while sliding. Targets placed so the shot angle only exists mid-drift. This is pillar 2 made physical; make the drift REQUIRED, not optional flavor.

Rules of thumb:

- A car-required Puzzle must be impossible-ish on foot (the shot does not exist while standing) but still *attemptable* on foot so the player learns why they need the Car.
- Show the requirement before granting the tool. The player sees the impossible target first, gets the Car second, returns and clears it. That return trip is the satisfaction.
- Never gate a Puzzle behind a Car the player cannot see or cannot reach. If the Car is behind another Gate, that Gate's Puzzle must be solvable with what they already have.

## Geometry and layout

- Streets run along z (the convention in streetLayout.js). Keep the main path readable as a line; Areas branch off it.
- Bounds are hard walls. Place dressing (fences, houses, trees) to make bounds feel like the neighborhood, not invisible walls. The player should never see a bare bound edge.
- Use the Kenney kits as the complete prop vocabulary: City Kit (Suburban) for the world, Toy Car Kit for ramps/loops/gates/pickups, Racing Kit for track and stunt geometry, 3D Road Tiles for streets, Blaster Kit for targets and breakables, Food and Holiday kits for dressing and themed Areas. Do not invent props outside the kits.
- Ramps and track pieces are puzzle geometry, not decoration: a ramp that shows the Puzzle target from above teaches the car-angle solution without a word of text.
- Keep draw calls low: reuse the same GLB names, keep prop counts modest, prefer many trees of one type over few trees of five types. Merged static geometry assumption applies.

## Numbers that matter (mobile-first budgets)

- One Area roughly fits the current street bounds scale (tens of meters per axis, like BOUNDS in streetLayout.js: 20 x 40 m). Bigger Areas need a reason and a landmark every ~20 m so phone players do not get lost.
- Touch hit targets are ~48px on screen; anything the player must shoot or touch on foot should stay large on screen at typical phone distance.
- Keep shadows cheap or optional; avoid prop layouts that force many overlapping alpha-tested textures.

## Process

1. Write each Area as data (bounds, spawns, road/props/targets, puzzleTarget with hitsNeeded, gate segment) and join the Areas into a Spine along z (Area N's `bounds.minZ` equals Area N-1's `maxZ`); hang the optional Side Area off the side.
2. Run it through validateLevelConfig and validateLevelGuarantees (every Level in `LEVELS` is checked against both at boot); fix every named error before opening a PR.
3. Play it on foot first, then with the Car, then on a phone-sized viewport (landscape). All three must work.
4. Ask for each Area: can a player see the solution before understanding it? Is the Car required here doing real work? Does the Gate reward show through the opening?
5. Add targets/dressing last; logic first, paint after.

## Anti-patterns

- Pixel-perfect shots required on a phone touchscreen.
- Puzzles solvable only by accident (invisible switches, targets behind houses).
- Hits-padding (hitsNeeded 8+) instead of movement/angle requirements.
- Backtracking mazes with no new Car or Gate at the end of the detour.
- Dressing that hides interactivity (a red target that looks like a planter).
- Shell code changes to make one Level work. If the config cannot express the Level, extend the config schema and logic layer instead.
