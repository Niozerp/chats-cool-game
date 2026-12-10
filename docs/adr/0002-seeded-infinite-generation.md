---
status: superseded by ADR-0003
---

# Seeded infinite generation with validator guarantees

Levels are generated procedurally as the player plays (infinite mode), but not freely: the Generator emits whole Levels from a Seed and every Level must pass four named, validator-style checks before it is shown (docs/procedural-rules.md). We decided on seeded deterministic generation over a slot-machine generator, and soft failure over roguelite runs.

## Considered Options

- Per-run roguelite worlds (fail = world dies, new Seed): rejected; permadeath fights the cozy toy-box identity and the persistent "return with the new Car" progression.
- Free-form improvisational generation (no hard guarantees, hope it's playable): rejected; untestable prose rules can't fail loudly, and an unsolvable generated Level is a dead end the player can never escape.
- Hand-authored content only (the original IDENTITY.md stance): rejected for replay/longevity, but Level 1 stays hand-authored as the tutorial.

## Consequences

- Generation is a pure function (Seed + LevelIndex + OwnedCars -> LevelConfig) in the logic layer, testable like puzzle.js; no Math.random outside seeded sources.
- Every guarantee is a named check with named errors (validateAreaConfig pattern); a Level that fails any check is re-rolled with bounded retries, and generation failure surfaces loudly.
- Difficulty is numeric (Difficulty Score, Ceiling per owned-Car set), which is what makes solvability decidable with the closed three-archetype Car set.
- Moving procedural levels out of IDENTITY.md's "out of scope" list is part of this decision.
