# Glossary

Vocabulary for the game in this repo: a toy-box roguelite where the player drives a **Car** on delivery jobs across a small zombie-infested **Planet** and gets out **On foot** to hand over each order. It is a roguelite, not a roguelike, because **Passive Upgrades** persist between **Runs**. This is language only; implementation details stay out.

## Language

### Runs and the world

**Run**:
A single playthrough on a freshly generated **Planet**. It ends only when the player dies, and everything earned inside it is lost except **Stars** and **Passive Upgrades**.
_Avoid_: round, game, session, life

**Grace period**:
The opening of a **Run**, before the first **Zombies** appear.
_Avoid_: warmup, intro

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
A seeded region on the **Planet** with its own ground palette, prop mix, and obstacle density. Biomes stay within the daytime toy-box look and do not change **Car** physics.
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
The player's vehicle and armor. The player drives a **Car** between jobs and leaves it to go **On foot**. Each Car type has its own handling (speed, grip, **Drift**) and its own health.
_Avoid_: vehicle

**Wreck**:
A **Car** whose health has run out. A Wreck cannot be driven and stays where it stopped.
_Avoid_: destroyed car, dead car

**On foot**:
The player moving outside a **Car**. The player must be On foot to hand food to a **Customer**, and zombies can hurt the player only On foot.
_Avoid_: walking, dismounted

**Heart**:
One unit of the player's health. The player loses a Heart to a **Zombie** touch **On foot** and recovers Hearts while riding in a **Car**.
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
A controlled slide of the **Car**. Drifting is positioning: it decides where the **Car** goes and how it dodges, not where shots go.
_Avoid_: slide, powerslide

### Deliveries

**Delivery**:
One job: collect food at a **Restaurant** and bring it to a **Customer**. Only one **Delivery** is active at a time, and the game assigns each one at random. A Delivery cannot be cancelled.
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

### Money and upgrades

**Cash**:
Money that exists only inside a **Run**. **Deliveries** pay **Cash**, which buys **Guns**, **Gear**, and **Cars** during the **Run** and is lost when the **Run** ends.
_Avoid_: coins, money, credits

**Stars**:
Money that is kept forever. **Deliveries** pay **Stars**, which buy **Passive Upgrades** between **Runs**.
_Avoid_: meta-currency, reputation, points

**Gear**:
Equipment installed on the **Car** and bought with **Cash**. The player's **Gear** moves to whatever **Car** they drive. The four Gear slots are engine, tires, armor, and catering bag.
_Avoid_: equipment, item

**Passive Upgrade**:
A permanent improvement bought with **Stars** between **Runs**. It applies to every later **Run**.
_Avoid_: meta upgrade, permanent upgrade

**Driver Level**:
The player's level inside a **Run**. XP from **Deliveries** and **Zombie** kills raises it, and each new level offers a choice of **Perks**.
_Avoid_: player level, XP level

**Perk**:
One of three random in-**Run** improvements offered when the **Driver Level** rises.
_Avoid_: upgrade when a **Passive Upgrade** is what is meant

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

**Brute**:
A slow, tough **Zombie** that cannot be rammed and damages the **Car** on contact.
_Avoid_: tank, heavy

### Platforms and screens

**Mobile-first**:
Every feature ships working on phone touch controls, and phones set the performance budgets.
_Avoid_: desktop-first

**Input backend**:
One self-contained control scheme for one kind of device. Touch and Desktop are two separate **Input backends**: each is designed, tuned, and tested on its own, and neither borrows behavior from the other.
_Avoid_: control scheme, input layer

**Radar**:
The ring on the HUD that shows **Zombies** near the player.
_Avoid_: minimap, threat indicator

**Slice**:
The current build target. The first Slice of the delivery game is the sphere slice: a bare, hilly **Planet**, the **Starter Car**, and both **Input backends**.
_Avoid_: milestone, demo
