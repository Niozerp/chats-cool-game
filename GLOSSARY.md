# Glossary

Terms as used in this repo. Keep implementation details out; this is vocabulary only.

## Car

A drivable, shootable vehicle the player acquires. Each Car type has its own handling (speed, grip, drift) and gun behavior. Cars gate puzzles and are also the puzzle reward.

## On foot

The player character moving without a Car. Trades mobility for precision and access to tight spots. The gun is live on foot.

## Drift

A controlled slide of the Car. Drifting is part of aiming: the car's angle during a Drift shapes where shots go, not a separate driving skill.

## Puzzle

A shootable setup (targets, switches, structures, barriers) that must be solved to open a path. Any Puzzle can be attempted On foot or from a Car, but some are tuned so a Car's movement (angle, momentum, Drift) is required.

## Level

A self-contained playable chunk of the game, loaded from data and selected from the Level Select. Solving a Level's Gates leads within it; finishing the Level returns to the menu. Level 1 is the Slice's street.

## Gate

A locked barrier that opens when its Puzzle is solved. Gates lead to new Areas or new Cars.

## Area

A bounded region of the neighborhood containing props, Cars, Puzzles, and Gates. Solving a Gate leads to the next Area.

## Slice

The current build target: one street, one Car, one Gate Puzzle, playable on foot and by Car.

## Mobile-first

Every feature ships working on phone touch controls; desktop keyboard/mouse is one input backend alongside touch, never the primary target.

## Generator

The system that produces Levels from a rule set plus a Seed. Every generated Level satisfies the generation guarantees (solvable with owned Cars, readable, budget-compliant, escalating movement requirements).

## Seed

A number the whole world is generated from. The same Seed always produces the same world; a world is stored and reloaded as its Seed plus player progress.

## Spine

The required path through a Level: a linear chain of Areas joined by Gates. The Spine alone is always completable with the Cars already owned; the Generator checks it and ignores Side Areas.

## Side Area

An optional branch off the Spine holding only bonus content (extra pickups, optional targets). Never contains a required Gate or a progression-critical Car.

## Difficulty Score

A per-Area number the Generator uses to escalate challenge. It is driven by the movement requirement type (standing shot, timing, drift-precision) and target count. Each Level demands a higher total than the last, and the reachable score with owned Cars hits a Ceiling that only a new Car raises.

## Ceiling

The maximum Difficulty Score completable with the Cars currently owned. When the Spine's required score reaches the Ceiling, the reward for that Gate is the Ceiling-raising Car.

