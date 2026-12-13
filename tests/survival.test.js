import { describe, it, expect } from 'vitest';
import { createPlayerOnSphere, HEARTS_MAX } from '../src/game/player.js';
import {
  CAR_BASE_HEALTH,
  CAR_VARIANTS,
  createCarOnSphere,
  createFoundCarOnSphere,
  stepCarOnSphere,
  findNearestEnterableCar,
  tryEnterCarOnSphere,
} from '../src/game/carModel.js';
import { createZombieSwarm, spawnZombie } from '../src/game/zombies.js';
import { createPlanet } from '../src/game/planet.js';
import { greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import {
  PLAYER_HIT_GRACE_SECONDS,
  HEART_REFILL_SECONDS,
  CAR_DAMAGE_SPEED_THRESHOLD,
  BUILDING_COLLISION_RADIUS,
  TREE_COLLISION_RADIUS,
  stepPlayerHearts,
  stepCarDamage,
  resolveCarObstacleCollision,
  formatHealthHud,
} from '../src/game/survival.js';

const DT = 1 / 60;
const ORIGIN = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('Player Hearts On foot and in a Car (ticket #50)', () => {
  it('starts with five Hearts On foot, loses one on Zombie touch, and enforces a short grace window', () => {
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    expect(HEARTS_MAX).toBe(5);
    expect(player.hearts).toBe(5);
    expect(player.maxHearts).toBe(5);
    expect(player.dead).toBe(false);

    const swarm = createZombieSwarm(1);
    spawnZombie(swarm, 'walker', ORIGIN);

    // First contact costs 1 Heart and starts the grace window.
    const first = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
    expect(first.hit).toBe(true);
    expect(first.died).toBe(false);
    expect(player.hearts).toBe(4);
    expect(player.hitGraceTimer).toBeCloseTo(PLAYER_HIT_GRACE_SECONDS, 5);

    // Subsequent ticks during the grace window do not remove another Heart.
    const ticksInsideGrace = Math.floor((PLAYER_HIT_GRACE_SECONDS - 0.1) / DT);
    for (let i = 0; i < ticksInsideGrace; i++) {
      const res = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
      expect(res.hit).toBe(false);
    }
    expect(player.hearts).toBe(4);

    // Once the grace window expires, another touch removes a second Heart.
    let secondHit = false;
    for (let i = 0; i < 30; i++) {
      const res = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
      if (res.hit) {
        secondHit = true;
        break;
      }
    }
    expect(secondHit).toBe(true);
    expect(player.hearts).toBe(3);
  });

  it('refills Hearts over a few seconds while riding in a Car and never harms the player inside one', () => {
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    player.hearts = 2;

    const swarm = createZombieSwarm(2);
    // Surround the player with all three Zombie types while inside the Car.
    spawnZombie(swarm, 'walker', ORIGIN);
    spawnZombie(swarm, 'runner', ORIGIN);
    spawnZombie(swarm, 'brute', ORIGIN);

    // Riding for less than one Heart refill interval does not refill yet and deals no harm.
    const halfTicks = Math.floor((HEART_REFILL_SECONDS * 0.5) / DT);
    for (let i = 0; i < halfTicks; i++) {
      const res = stepPlayerHearts(player, swarm.zombies, DT, { driving: true });
      expect(res.hit).toBe(false);
      expect(res.died).toBe(false);
    }
    expect(player.hearts).toBe(2);

    // Riding long enough refills all missing Hearts back to 5, capped at maxHearts.
    const fullTicks = Math.ceil((HEART_REFILL_SECONDS * 4) / DT);
    for (let i = 0; i < fullTicks; i++) {
      const res = stepPlayerHearts(player, swarm.zombies, DT, { driving: true });
      expect(res.hit).toBe(false);
    }
    expect(player.hearts).toBe(5);
    expect(player.dead).toBe(false);
  });

  it('marks the player dead when the last Heart is lost On foot', () => {
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    player.hearts = 1;
    const swarm = createZombieSwarm(3);
    spawnZombie(swarm, 'runner', ORIGIN);

    const res = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
    expect(res.hit).toBe(true);
    expect(res.died).toBe(true);
    expect(player.hearts).toBe(0);
    expect(player.dead).toBe(true);
  });
});

describe('Car health and Wrecks (ticket #50)', () => {
  it('gives each Car its own health and only applies Walker/Runner contact damage below 5 m/s', () => {
    expect(CAR_DAMAGE_SPEED_THRESHOLD).toBe(5);
    const starter = createCarOnSphere(ORIGIN, FORWARD);
    const heavy = createFoundCarOnSphere({ id: 'found-heavy', archetype: 'heavy', pos: ORIGIN, forward: FORWARD });
    expect(starter.health).toBe(CAR_BASE_HEALTH);
    expect(starter.maxHealth).toBe(CAR_BASE_HEALTH);
    expect(starter.wrecked).toBe(false);
    expect(heavy.maxHealth).toBe(CAR_VARIANTS.heavy.maxHealth);
    expect(heavy.maxHealth).toBeGreaterThan(starter.maxHealth);

    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const swarm = createZombieSwarm(10);
    spawnZombie(swarm, 'walker', ORIGIN);
    spawnZombie(swarm, 'runner', ORIGIN);

    // Moving at or above 5 m/s: ordinary Zombies do not damage the Car.
    starter.vf = 5.5;
    const fastRes = stepCarDamage(starter, player, swarm.zombies, 1, { driving: true });
    expect(fastRes.damage).toBe(0);
    expect(starter.health).toBe(CAR_BASE_HEALTH);

    // Moving below 5 m/s: Walkers and Runners in contact damage the Car.
    starter.vf = 2.0;
    const slowRes = stepCarDamage(starter, player, swarm.zombies, 1, { driving: true });
    expect(slowRes.damage).toBeGreaterThan(0);
    expect(starter.health).toBeLessThan(CAR_BASE_HEALTH);

    // Cars never heal themselves, even with no Zombies around.
    const damagedHealth = starter.health;
    for (let i = 0; i < 600; i++) {
      stepCarDamage(starter, player, [], DT, { driving: true });
    }
    expect(starter.health).toBe(damagedHealth);
  });

  it('applies Brute contact damage to the Car at any speed', () => {
    const car = createCarOnSphere(ORIGIN, FORWARD);
    car.vf = 16; // well above 5 m/s
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const swarm = createZombieSwarm(11);
    spawnZombie(swarm, 'brute', ORIGIN);

    const res = stepCarDamage(car, player, swarm.zombies, 0.5, { driving: true });
    expect(res.damage).toBeGreaterThan(0);
    expect(car.health).toBeLessThan(CAR_BASE_HEALTH);
  });

  it('turns the Car into an undrivable Wreck at zero health, keeps it in place, and ejects the player unharmed', () => {
    const car = createCarOnSphere(ORIGIN, FORWARD);
    car.health = 5;
    car.vf = 2;
    const wreckPos = { ...car.pos };
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const swarm = createZombieSwarm(12);
    spawnZombie(swarm, 'walker', ORIGIN);

    const res = stepCarDamage(car, player, swarm.zombies, 1, { driving: true });
    expect(res.wrecked).toBe(true);
    expect(res.ejected).toBe(true);
    expect(car.health).toBe(0);
    expect(car.wrecked).toBe(true);
    expect(car.vf).toBe(0);
    expect(car.vl).toBe(0);
    expect(car.pos).toEqual(wreckPos);

    // Player is thrown out On foot unharmed and protected on the ejection tick.
    expect(player.hearts).toBe(HEARTS_MAX);
    expect(player.dead).toBe(false);
    const nextHeartTick = stepPlayerHearts(player, swarm.zombies, DT, { driving: false });
    expect(nextHeartTick.hit).toBe(false);
    expect(player.hearts).toBe(HEARTS_MAX);

    // The Wreck stays where it stopped and cannot be entered or driven.
    stepCarOnSphere(car, { throttle: 1, steer: 0 }, 1);
    expect(car.pos).toEqual(wreckPos);
    expect(car.vf).toBe(0);
    expect(tryEnterCarOnSphere(player, car)).toBe(false);
    expect(findNearestEnterableCar(player, [car])).toBe(null);
  });
});

describe('Buildings, trees, and Health HUD (ticket #50)', () => {
  it('stops the Car against buildings and trees without damaging Car health', () => {
    const planet = createPlanet({ seed: 42 });
    const hqTown = planet.layout.towns[0];
    const building = hqTown.shops[0];
    const tree = hqTown.trees[0];

    // HQ start spawn is clear of obstacles.
    const spawnCar = createCarOnSphere(planet.carSpawn.pos, planet.carSpawn.forward);
    expect(resolveCarObstacleCollision(spawnCar, planet.layout, planet.radius).collided).toBe(false);

    // Driving into a Town building pushes the Car out and stops inward motion with zero health loss.
    const bCar = createCarOnSphere(building.pos, building.forward);
    bCar.pos = moveOnSphere(building.pos, { x: building.forward.x * 1.5, y: building.forward.y * 1.5, z: building.forward.z * 1.5 }, planet.radius);
    bCar.vf = -12;
    const bHit = resolveCarObstacleCollision(bCar, planet.layout, planet.radius);
    expect(bHit.collided).toBe(true);
    expect(bHit.kind).toBe('building');
    expect(greatCircleDistance(bCar.pos, building.pos, planet.radius)).toBeGreaterThanOrEqual(BUILDING_COLLISION_RADIUS);
    expect(bCar.health).toBe(CAR_BASE_HEALTH);
    expect(bCar.vf).toBeGreaterThanOrEqual(0);

    // Driving into a tree stops inward motion with zero health loss.
    const tCar = createCarOnSphere(tree.pos, tree.forward);
    tCar.pos = moveOnSphere(tree.pos, { x: tree.forward.x * 0.8, y: tree.forward.y * 0.8, z: tree.forward.z * 0.8 }, planet.radius);
    tCar.vf = -10;
    const tHit = resolveCarObstacleCollision(tCar, planet.layout, planet.radius);
    expect(tHit.collided).toBe(true);
    expect(tHit.kind).toBe('tree');
    expect(greatCircleDistance(tCar.pos, tree.pos, planet.radius)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS);
    expect(tCar.health).toBe(CAR_BASE_HEALTH);
  });

  it('formats HUD health as Hearts On foot and Car health while driving', () => {
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    player.hearts = 3;
    const car = createCarOnSphere(ORIGIN, FORWARD);
    car.health = 64.2;

    const onFootHud = formatHealthHud({ driving: false, player, car });
    expect(onFootHud.mode).toBe('hearts');
    expect(onFootHud.current).toBe(3);
    expect(onFootHud.max).toBe(5);
    expect(onFootHud.fraction).toBeCloseTo(0.6, 5);

    const drivingHud = formatHealthHud({ driving: true, player, car });
    expect(drivingHud.mode).toBe('car');
    expect(drivingHud.current).toBe(65);
    expect(drivingHud.max).toBe(CAR_BASE_HEALTH);
    expect(drivingHud.fraction).toBeCloseTo(0.642, 3);
  });
});
