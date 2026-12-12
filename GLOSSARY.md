# Glossary

Vocabulary for **Orbit Eats**: a toy-box delivery roguelite where the player drives a **Car** on delivery jobs across a small zombie-infested **Planet** and gets out **On foot** to hand over each order. It is a roguelite, not a roguelike, because **Passive Upgrades** and **Milestones** persist between **Runs**. This is language only; implementation details stay out.

## Language

### Runs and the world

**Run**:
A single playthrough on a freshly generated **Planet**. It ends only when the player dies, and everything earned inside it is lost except **Stars**, **Passive Upgrades**, and **Milestones**.
_Avoid_: round, game, session, life

**Grace period**:
The opening of a **Run**, before the first **Zombies** appear.
_Avoid_: warmup, intro

**Shift Complete**:
The marquee mid-**Run** goal reached at 10 **Deliveries** or 12 minutes of Run time. Reaching **Shift Complete** awards bonus **Stars**, celebrates the shift, and flows directly into **Overtime** without ending the **Run**.
_Avoid_: victory screen, run end, stage clear

**Overtime**:
The escalating endless phase of a **Run** that begins automatically after **Shift Complete**. **Zombie** toughness and **Boss** cadence ramp up alongside higher **Delivery** **Cash** and bonus **Stars**.
_Avoid_: endless mode, post-game, prestige

**Planet**:
The whole world of a **Run**: one sphere with no edges, so driving in any direction eventually brings the **Car** back to where it started.
_Avoid_: map, level

**Seed**:
A number drawn fresh for each **Run** that decides its entire **Planet**. The same **Seed** always produces the same **Planet**.

**Generator**:
The system that builds a **Planet** from its **Seed**.

**Town**:
A cluster of houses around a **Restaurant**, with **Shops** and **Found Cars**.
_Avoid_: city, settlement

**Biome**:
A seeded region on the **Planet** with its own ground palette, prop mix, signature landmarks, **Yard** fence flavor, obstacle density, and optional ambient particles or light weather. Biomes stay within the stylized toy-box look across the atmospheric lighting cycle and never change **Car** physics.
_Avoid_: zone, climate, terrain type

**HQ**:
The **Restaurant** where every **Run** starts.
_Avoid_: home base, spawn

**Road**:
A route between **Towns**. Driving on a Road gives the **Car** its full speed.
_Avoid_: path, highway

**Off-road**:
Anywhere on the **Planet** that is not a **Road**. The **Car** can drive Off-road at a lower top speed.
_Avoid_: cross-country, terrain

**Yard**:
The fenced area around a **Customer**'s house. The **Car** cannot enter a Yard, so the player crosses it **On foot**.
_Avoid_: garden, lawn, porch

**Beacon**:
The tall column of light standing at the active **Restaurant** or **Customer**. It shows over the horizon.
_Avoid_: light beam, marker, waypoint

**Shop**:
A place in a **Town** where **Cash** is spent. The three kinds are a gun shop, a garage, and a mechanic.
_Avoid_: store, vendor, market

**Starter Car**:
The **Car** that every **Run** begins in.
_Avoid_: starting car, default car

**Found Car**:
A **Car** left sitting on the **Planet** that the player may take for free.
_Avoid_: abandoned car, stolen car

### Driving, walking, and shooting

**Car**:
The player's vehicle and armor. The player drives a **Car** between jobs and leaves it to go **On foot**. Each Car type has its own handling (speed, grip, **Drift**), health, and signature passive.
_Avoid_: vehicle

**Wreck**:
A **Car** whose health has run out. A Wreck cannot be driven and stays where it stopped.
_Avoid_: destroyed car, dead car

**On foot**:
The player moving outside a **Car**. The player must be On foot to hand food to a **Customer**, and zombies can hurt the player only On foot.
_Avoid_: walking, dismounted

**Heart**:
One unit of the player's health. The player loses a Heart to a **Zombie** attack **On foot** and recovers Hearts while riding in a **Car**.
_Avoid_: HP, life, health point

**Gun**:
The player's weapon. The player carries one **Gun** at a time **On foot** and mounts it on whatever **Car** is being driven. **Guns** can be bought at a gun **Shop** or picked up as a **Found Gun**.
_Avoid_: weapon

**Found Gun**:
A **Gun** left sitting on the **Planet** that the player may pick up for free, swapping it for their current **Gun**.
_Avoid_: weapon pickup, loot drop

**Handbrake**:
The control that starts a **Drift** by cutting the **Car**'s grip while it is held.
_Avoid_: drift button, slide button

**Drift**:
A controlled slide of the **Car**. Drifting is positioning: it decides where the **Car** goes, how it dodges, and how it charges a **Drift Boost**, not where shots go.
_Avoid_: slide, powerslide

**Drift Boost**:
A two-tier speed burst charged by holding an active **Drift** above minimum speed and released when exiting the **Drift**. High-speed solid impacts cancel an active charge.
_Avoid_: mini-turbo, nitro, boost pad

### Deliveries

**Delivery**:
One job: collect food at a **Restaurant** and bring it to a **Customer** (or two Customers on a **Double Order**). Only one **Delivery** is active at a time, and the game assigns each one at random. A Delivery cannot be cancelled.
_Avoid_: order, job, run

**Restaurant**:
A place on the **Planet** where the food for a **Delivery** is picked up.

**Customer**:
The person a **Delivery** brings food to. The **Delivery** is complete when the player reaches the Customer's door **On foot**.

**Drop-off zone**:
The marked area at a **Customer**'s door. The player entering it **On foot** completes the **Delivery**.
_Avoid_: delivery zone, target circle

**Freshness**:
The share of a **Delivery**'s pay that can still be earned. It is full at pickup and decays with time. A cold **Delivery** pays little but never fails.
_Avoid_: timer, countdown

**Hot Order**:
A single-modifier **Delivery** whose **Freshness** decays faster in exchange for higher **Cash** pay and a bonus **Star** when dropped off hot.
_Avoid_: rush order, urgent delivery

**Crowded Yard**:
A single-modifier **Delivery** whose **Customer** **Yard** starts with a denser **Zombie** crowd in exchange for higher **Cash** pay and extra **Driver Level** XP.
_Avoid_: infested yard, ambush delivery

**Double Order**:
A single-modifier **Delivery** with one **Restaurant** pickup and two sequential **Customer** drop-offs on a shared **Freshness** gauge, restoring partial **Freshness** at the first stop and paying higher combined **Cash** plus a bonus **Star** on the second stop.
_Avoid_: multi-order, chain delivery, stacked order

**Hot Streak**:
A chain of consecutive hot drop-offs (above the hot **Freshness** threshold) that multiplies **Delivery** **Cash** pay and resets on a lukewarm drop-off. Each hot stop on a **Double Order** advances the streak.
_Avoid_: combo, win streak, delivery chain

### Money and upgrades

**Cash**:
Money that exists only inside a **Run**. **Deliveries** pay **Cash**, which buys **Guns**, **Gear**, **Cars**, and **Perk** rerolls during the **Run** and is lost when the **Run** ends.
_Avoid_: coins, money, credits

**Stars**:
Money that is kept forever. **Deliveries**, **Boss** defeats, **Shift Complete**, and **Milestones** pay **Stars**, which buy **Passive Upgrades** between **Runs**.
_Avoid_: meta-currency, reputation, points

**Gear**:
Equipment installed on the **Car** and bought with **Cash**. The player's **Gear** moves to whatever **Car** they drive. The five Gear slots are engine, tires, armor, catering bag, and bumper.
_Avoid_: equipment, item

**Passive Upgrade**:
A permanent improvement bought with **Stars** between **Runs**. It applies to every later **Run** and can be refunded freely in full.
_Avoid_: meta upgrade, permanent upgrade

**Milestone**:
A permanent career goal tracked across **Runs** that automatically awards one-time **Stars** and unlocks specialty garage **Cars** or Behavior **Perks**.
_Avoid_: achievement, trophy, quest

**Driver Level**:
The player's level inside a **Run**. XP from **Deliveries** and **Zombie** kills raises it, and each new level offers a choice of **Perks**.
_Avoid_: player level, XP level

**Perk**:
One of three random in-**Run** improvements offered when the **Driver Level** rises, spanning core stat boosts and Behavior Perks that can activate **Synergies**.
_Avoid_: upgrade when a **Passive Upgrade** is what is meant

**Synergy**:
An automatic bonus effect that activates mid-**Run** when a matching Behavior **Perk** and **Gear** or **Gun** threshold are both met, announced by a brief banner with no separate management UI.
_Avoid_: combo, set bonus, evolution

### Enemies

**Zombie**:
The game's only enemy. Zombies are endless pressure rather than a fixed population: they spawn without limit around the player and grow stronger as the **Run** goes on.
_Avoid_: infected, monster

**Walker**:
The common **Zombie**: slow and weak, and arriving in crowds.
_Avoid_: shambler, normal zombie

**Runner**:
A fast, fragile **Zombie** that can catch the player **On foot**.
_Avoid_: sprinter, fast zombie

**Spitter**:
A ranged **Zombie** that stops at mid-range, telegraphs its attack, and lobs a goo arc onto a visible landing ring. It can still be rammed by a **Car**.
_Avoid_: shooter, acid zombie, sniper zombie

**Bomber**:
A volatile, unrammable **Zombie** that damages the **Car** on ramming, detonates in a chain-reacting blast against nearby **Zombies** when shot, and lights a short telegraphed fuse near an **On foot** player.
_Avoid_: exploder, boomer, kamikaze

**Brute**:
A slow, tough **Zombie** that cannot be rammed and damages the **Car** on contact.
_Avoid_: tank, heavy

**Dinner Rush**:
A periodic timed swarm surge during a **Run** that raises **Zombie** pressure within the active cap and multiplies **Cash** from kills and **Deliveries** without cancelling the current **Delivery**.
_Avoid_: horde wave, swarm event, blood moon

**Boss**:
A massive, optional **Zombie** that spawns periodically near the forward horizon with telegraphed heavy attacks, never blocking **Yard** gates or locking **Deliveries**, and drops large **Cash** and bonus **Stars** when defeated.
_Avoid_: mini-boss, elite, titan

### Platforms and screens

**Mobile-first**:
Every feature ships working on phone touch controls and mobile viewports, and a 2021 mid-range phone sets the baseline performance and readability budgets. Adaptive quality tiers scale visuals up on stronger hardware without ever changing gameplay parity.
_Avoid_: desktop-first

**Input backend**:
One self-contained control scheme for one kind of device. Touch, Desktop, and Gamepad are three separate **Input backends**: each is designed, tuned, and tested on its own, and none borrows behavior from another.
_Avoid_: control scheme, input layer

**Radar**:
The ring on the HUD that shows **Zombies** near the player, coded by shape and color per type (including **Boss** icons).
_Avoid_: minimap, threat indicator

**Slice**:
The current build target. The first Slice of the delivery game is the sphere slice: a bare, hilly **Planet**, the **Starter Car**, and the **Input backends**.
_Avoid_: demo, phase
