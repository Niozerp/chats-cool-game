# Procedural Level Rules

The rule set the Generator follows to build Levels for Blink and It's Over. Companion to docs/level-design.md (which covers what makes a Level *good*); this doc covers what makes a generated Level *valid*. Terminology: GLOSSARY.md (Generator, Seed, Spine, Side Area, Difficulty Score, Ceiling, Gate, Car).

Design history: ADR-0002 (why seeded infinite generation, soft failure, and validator-shaped rules).

## Model

- The Generator emits whole Levels from a rule set plus a Seed. Deterministic: the same Seed always produces the same world.
- A world is stored as its Seed plus player progress (owned Cars, solved Gates) and survives between sessions.
- Infinite mode: the world grows ahead of the player. Finishing a Level's last Spine Gate generates the next. One "Play" button continues the chain; Level Select replays any previously generated Level.
- Level 1 is hand-authored (the tutorial Slice). Generation starts at Level 2.
- Levels use the existing AreaConfig data schema (`src/puzzle.js`); the Generator is a pure function Seed + LevelIndex + OwnedCars -> LevelConfig, no three.js.
- Each Area declares its movement requirement (`requirementType`: standing-shot, timing or drift-precision) and its target count (`targetCount`, default 1) - the two inputs of the Difficulty Score. Both are optional: an Area that declares neither is the standing shot at one target the game has always had.

## Constants

Tunable, named, changed by playtesting - never hardcoded at call sites.

```
SCORE_STANDING_SHOT   = 1   // difficulty weight per standing-shot requirement
SCORE_TIMING          = 2   // per timing-window requirement
SCORE_DRIFT_PRECISION = 3   // per mid-drift angle requirement
SCORE_PER_TARGET      = 0.5 // per additional target beyond the first

START_DIFFICULTY      = 2   // total Spine score of the first generated Level (Level 2)
LEVEL_RAMP            = 1.5 // each next Level demands this much more Spine score than the last

CEILING_ON_FOOT       = 3   // max Spine score completable with no Car
CEILING_ONE_CAR       = 6   // with one Car archetype owned
CEILING_TWO_CARS      = 9   // with two
// with all three archetypes owned there is no ceiling; difficulty ramps freely

MAX_TARGETS_PER_PUZZLE = 5  // hits-padding guard; hitsNeeded above this is invalid

AREA_SCALE_TOLERANCE      = 1.5 // an Area axis may be this times the street's (BOUNDS, 20 x 40 m) before it is off-scale
PROP_BUDGET               = 20  // props per Area; road tiles are structural and not counted
PROP_NAME_BUDGET          = 6   // distinct GLB names among an Area's props (static props merge per name, so draw calls follow names)
NOMINAL_PROP_FOOTPRINT_M  = 2   // sightline footprint for props the asset manifest has no reference size for
```

## Guarantees (validator checks)

Every generated Level must pass all four. Each is a named check returning named errors, in the style of `validateAreaConfig`. A Level that fails any check is never emitted; the Generator re-rolls that Level's seed-derived sub-seed until all checks pass (bounded retries, then generation failure is surfaced loudly - silent fallbacks are forbidden).

The checks are pure functions `check(config, context) -> string[]` in `src/guarantees.js` (`validateLevelGuarantees` runs all four in the order below). `context` carries what the Level alone cannot know: the owned Car archetypes (`ownedArchetypes`) and which Spine Gates grant one (`carRewards`, aligned to the Spine), the previous Level's Spine total (`previousTotal`, null for Level 1), the tier of usable requirement types (`tier`, derived from the owned Cars when absent), prop footprints, the kit vocabulary, and constant overrides for adversarial tests.

### CHECK_SOLVABLE_WITH_OWNED_CARS

The Spine, and only the Spine, is checked. Walk the Spine Areas in order; each Area's required score must be <= the score completable with the Cars owned *at that point* (ownership grows as Spine Gates are solved). Side Areas are ignored: they never gate progression and never hold a required Gate or progression-critical Car.

The score is read cumulatively - the demand through Area N against the Ceiling of the Cars owned at that point - and an Area's requirement type must be one those Cars can produce (timing needs the fast Car, drift-precision the drifty one; the score alone would pass a timing puzzle to a player on foot).

Named errors: `spine area N: requires score S, owned cars reach C`, `spine area N: requires T, owned cars reach T1/T2`.

### CHECK_GATE_VISIBLE_FROM_SPAWN

From each Area's playerSpawn, the Area's Gate and Puzzle target must be within a clear sightline (no occluding prop between spawn and target, inside bounds). The solution is visible before it is understood.

Named errors: `area N: gate not visible from spawn`, `area N: puzzle target not visible from spawn`.

Pure top-down geometry: the sightline is the segment from playerSpawn to the Gate's midpoint or to the Puzzle target, both ends inside the Area bounds; a prop or optional target whose footprint (the asset manifest's reference size, else NOMINAL_PROP_FOOTPRINT_M) crosses it hides it. Road tiles lie flat and never occlude.

### CHECK_BUDGET_COMPLIANT

Props come only from the Kenney kit vocabulary (see IDENTITY.md); each Area stays at roughly the street bounds scale (tens of meters per axis, ~20 x 40 m like the Slice); draw-call budget respected (prefer reusing few GLB names over many); touch targets ~48px on screen at phone distance.

Named errors: `area N: prop P not in kit vocabulary`, `area N: bounds exceed scale`, `area N: prop budget exceeded`.

The vocabulary is the generated asset manifest's names (`src/kitVocabulary.js`, never a hand-copied list); every placement name - road, props, optional targets - must be in it. Scale is the street's (BOUNDS, 20 x 40 m) times AREA_SCALE_TOLERANCE per axis; the prop budget is PROP_BUDGET props and PROP_NAME_BUDGET distinct names per Area. The Side Area is held to the same scale and budgets under a `side area` prefix.

### CHECK_ESCALATING_MOVEMENT

Spine total score must exceed the previous Level's Spine total by LEVEL_RAMP. No requirement type repeats until every type in the player's current tier has been used. No puzzle exceeds MAX_TARGETS_PER_PUZZLE hits; escalation comes from movement requirements, never hits-padding.

Named errors: `level: spine total T below required R`, `level: requirement type repeats within tier`, `area N: hitsNeeded H exceeds max M`, `area N: targetCount H exceeds max M`.

The no-repeat rule is cyclic: a type may recur once every type in the tier has had its turn since its last use, so an on-foot tier (standing shots only) never trips it - the Ceiling is what bounds an on-foot Spine. A Level with no predecessor (Level 1) is held to no ramp.

## Progression rules

- **Gate-driven unlocks.** When the next Level's required Spine score exceeds the current Ceiling, that Spine's final Gate's reward is the Ceiling-raising Car (a stat variant of an archetype not yet owned, or an upgrade of the weakest owned one).
- **Closed Car set.** Three archetypes: fast/timing, heavy/breakable, drifty/precision. Unlocks are stat variants within these archetypes; no new archetypes are invented by the Generator.
- **Score ceilings per archetype** (see constants) close the math: with a finite set, each unlock raises the Ceiling by a known amount, so CHECK_SOLVABLE_WITH_OWNED_CARS is decidable.
- **Match requirement to archetype.** Timing puzzles require the fast Car, breakables the heavy Car, drift-angle puzzles the drifty Car. A puzzle may never demand an archetype the player cannot own yet.

## Layout rules

- The world is a strip of street chunks extending along z; each Spine Area is one chunk at the street bounds scale. Side Areas branch perpendicular on x.
- Spine chain is linear; at most one Side Area per Level. The Spine alone is always completable.
- Streets run along z (existing convention, `src/streetLayout.js`). Bounds are dressed with fences/houses/trees so the player never sees a bare bound edge.
- Every Area ends at a Gate; the reward (next chunk, next Car) is visible through the opening.
- Landmark at least every ~20 m so phone players never get lost in the strip.

## Failure and backtracking

- Failure is soft: no permadeath, no run-ending state. A failed player respawns at the current Area spawn with all owned Cars. The world never blocks progress.
- Solved Gates stay open forever. Backtracking to any earlier Area is always allowed and always safe - the "impossible target, return with the new Car" pattern depends on it.
- The hand-authored Level 1 obeys the same four checks; it just isn't generated. The shell runs the four checks over every shipped Level at boot, on foot and chained on the previous Level's total, and throws on a named error.

## What the Generator must never do

- Emit a Level that fails any check (no silent fallbacks).
- Put required content in a Side Area.
- Invent props, Cars, or puzzle mechanics outside the defined vocabulary.
- Pad difficulty with hitsNeeded instead of movement requirements.
- Nondeterminism from anything but the Seed (no Math.random without a seeded source).
