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

## Gate

A locked barrier that opens when its Puzzle is solved. Gates lead to new Areas or new Cars.

## Area

A bounded region of the neighborhood containing props, Cars, Puzzles, and Gates. Solving a Gate leads to the next Area.

## Slice

The current build target: one street, one Car, one Gate Puzzle, playable on foot and by Car.

## Mobile-first

Every feature ships working on phone touch controls; desktop keyboard/mouse is one input backend alongside touch, never the primary target.
