# Delivery roguelite replaces the puzzle game

The game becomes a toy-box delivery roguelite: the player drives a Car, delivering food for money across a freshly generated planet while endless zombies close in. We decided to replace the puzzle game outright instead of keeping it as a second mode, and to give each Run its own world that ends when the player dies. This reverses ADR-0002, which rejected per-run worlds and permadeath.

## Considered Options

- Keep the puzzle game as a second mode: rejected. Two world systems in a codebase of under 6,000 source lines would make every change to levels, progression, and menus twice the work.
- Soft failure in a persistent world (ADR-0002's choice): rejected along with the puzzles it protected. Difficulty now rises until the player dies, and that death is the Run's ending.

## Consequences

- ADR-0002 is superseded. Its determinism rule is unaffected (a Seed still produces the same world). What changes is the world's lifetime (one Run) and the meaning of failure (death ends the Run).
- The puzzle chain (Puzzles, Gates, Levels, the level Generator, the story biomes) is deleted once the last puzzle build is tagged `puzzle-game-final`. That is about 40% of the source and half the tests.
- On foot stays. The player must leave the Car to hand food to the Customer, so every Input backend covers driving and walking, and a Run is lost when the player dies, not when a Car does.
- Permanent progression lives outside the core loop: Stars buy Passive Upgrades between Runs.
