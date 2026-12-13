import { describe, it, expect } from 'vitest';
import {
  GARAGE_CARS,
  getGarageOffers,
  buyGarageCar,
  REPAIR_COST_PER_HEALTH,
  getRepairCost,
  getMechanicOffers,
  repairCar,
  FOUND_CAR_PROMPT_RADIUS,
  formatNearbyCarPrompt,
} from '../src/game/garage.js';
import {
  BASE_CAR_STATS,
  CAR_VARIANTS,
  createCarOnSphere,
  createFoundCarOnSphere,
  stepCarOnSphere,
} from '../src/game/carModel.js';
import {
  createShopState,
  buyShopOffer,
  getEquippedGun,
  getGearModifiers,
  applyCarGear,
  findStoppedShop,
} from '../src/game/shop.js';
import { createPlanet } from '../src/game/planet.js';

describe('Garage stock and Car handling (ticket #53)', () => {
  it('lists all 5 Garage Cars at spec prices using glossary health wording', () => {
    expect(GARAGE_CARS.map((c) => c.archetype)).toEqual(['fast', 'heavy', 'drifty', 'ram', 'turbo']);
    expect(GARAGE_CARS.map((c) => c.price)).toEqual([800, 1500, 3000, 2200, 3500]);
    for (const car of GARAGE_CARS) {
      expect(car.description).toContain('health');
      expect(car.description).not.toContain('HP');
    }
  });

  it('marks garage offers affordable by Cash, marks the current Car as owned, and gates Milestone Cars', () => {
    const starter = { ...createCarOnSphere(), archetype: null, stats: BASE_CAR_STATS };
    const offersAt1000 = getGarageOffers(starter, 1000);
    expect(offersAt1000).toHaveLength(5);
    expect(offersAt1000.map((o) => o.affordable)).toEqual([true, false, false, false, false]);
    expect(offersAt1000.map((o) => o.locked)).toEqual([false, false, false, true, true]);
    expect(offersAt1000.every((o) => o.owned === false)).toBe(true);

    const fastCar = { ...createCarOnSphere(), archetype: 'fast', stats: CAR_VARIANTS.fast };
    const offersInFast = getGarageOffers(fastCar, 5000);
    expect(offersInFast[0].owned).toBe(true);
    expect(offersInFast[0].affordable).toBe(false);
    expect(offersInFast[1].affordable).toBe(true);
    expect(offersInFast[2].affordable).toBe(true);
    expect(offersInFast[3].locked).toBe(true);
    expect(offersInFast[4].locked).toBe(true);
  });

  it('gives each Car type distinct handling under stepCarOnSphere', () => {
    const dt = 1 / 60;
    // Accelerate each archetype straight for 4 seconds
    const topSpeeds = {};
    for (const [key, stats] of Object.entries({ starter: BASE_CAR_STATS, ...CAR_VARIANTS })) {
      const car = createCarOnSphere(undefined, undefined, stats);
      for (let i = 0; i < 240; i++) {
        stepCarOnSphere(car, { throttle: 1, steer: 0 }, dt, stats);
      }
      topSpeeds[key] = car.vf;
    }
    expect(topSpeeds.fast).toBeGreaterThan(topSpeeds.starter);
    expect(topSpeeds.starter).toBeGreaterThan(topSpeeds.heavy);

    // Heavy has higher maxHealth than starter, fast, and drifty
    expect(CAR_VARIANTS.heavy.maxHealth).toBeGreaterThan(BASE_CAR_STATS.maxHealth);
    expect(CAR_VARIANTS.heavy.maxHealth).toBeGreaterThan(CAR_VARIANTS.fast.maxHealth);
    expect(CAR_VARIANTS.heavy.maxHealth).toBeGreaterThan(CAR_VARIANTS.drifty.maxHealth);

    // Drifty holds more lateral slip during a handbrake turn than heavy
    const driftyCar = createCarOnSphere(undefined, undefined, CAR_VARIANTS.drifty);
    const heavyCar = createCarOnSphere(undefined, undefined, CAR_VARIANTS.heavy);
    driftyCar.vf = 14;
    heavyCar.vf = 14;
    for (let i = 0; i < 30; i++) {
      stepCarOnSphere(driftyCar, { throttle: 1, steer: 1, handbrake: true }, dt, CAR_VARIANTS.drifty);
      stepCarOnSphere(heavyCar, { throttle: 1, steer: 1, handbrake: true }, dt, CAR_VARIANTS.heavy);
    }
    expect(Math.abs(driftyCar.vl)).toBeGreaterThan(Math.abs(heavyCar.vl));
  });

  it('swaps the Car on the spot, leaves the old Car behind, and deducts Cash', () => {
    const starter = {
      ...createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, BASE_CAR_STATS),
      id: 'starter-car',
      archetype: null,
      stats: BASE_CAR_STATS,
    };
    const cars = [starter];
    const deliveryState = { cash: 2000 };

    const res = buyGarageCar('heavy', deliveryState, { activeCar: starter, cars });
    expect(res.bought).toBe(true);
    expect(res.price).toBe(1500);
    expect(deliveryState.cash).toBe(500);
    expect(res.car.archetype).toBe('heavy');
    expect(res.car.stats).toBe(CAR_VARIANTS.heavy);
    expect(res.car.health).toBe(CAR_VARIANTS.heavy.maxHealth);
    expect(res.car.pos).toEqual(starter.pos);
    // Old Car stays in cars array, parked right behind/beside
    expect(cars).toHaveLength(2);
    expect(cars[0]).toBe(starter);
    expect(cars[1]).toBe(res.car);
    expect(starter.vf).toBe(0);
    expect(starter.vl).toBe(0);
  });

  it('rejects garage purchase when Cash is insufficient, archetype is unknown, or already driving it', () => {
    const starter = {
      ...createCarOnSphere(),
      id: 'starter-car',
      archetype: null,
      stats: BASE_CAR_STATS,
    };
    const cars = [starter];
    expect(buyGarageCar('fast', { cash: 799 }, { activeCar: starter, cars })).toMatchObject({
      bought: false,
      reason: 'insufficient-cash',
    });
    expect(buyGarageCar('rocket', { cash: 9999 }, { activeCar: starter, cars })).toMatchObject({
      bought: false,
      reason: 'unavailable',
    });
    const fastCar = {
      ...createCarOnSphere(),
      id: 'fast-1',
      archetype: 'fast',
      stats: CAR_VARIANTS.fast,
    };
    expect(buyGarageCar('fast', { cash: 9999 }, { activeCar: fastCar, cars: [fastCar] })).toMatchObject({
      bought: false,
      reason: 'already-driving',
    });
  });

  it('carries Gun and Gear across both bought and Found Car swaps', () => {
    const shopState = createShopState();
    const wallet = { cash: 5000 };
    expect(buyShopOffer(shopState, wallet, 'gun:repeater').bought).toBe(true);
    expect(buyShopOffer(shopState, wallet, 'gear:engine').bought).toBe(true);
    expect(buyShopOffer(shopState, wallet, 'gear:armor').bought).toBe(true);

    const gearMods = getGearModifiers(shopState);
    const starter = {
      ...createCarOnSphere(),
      id: 'starter-car',
      archetype: null,
      stats: BASE_CAR_STATS,
    };
    const cars = [starter];

    // Swap via garage purchase
    const bought = buyGarageCar('fast', wallet, { activeCar: starter, cars }, {
      carHealthMultiplier: gearMods.carHealthMultiplier,
    });
    expect(bought.bought).toBe(true);
    expect(getEquippedGun(shopState).id).toBe('repeater');
    expect(bought.car.maxHealth).toBe(Math.round(CAR_VARIANTS.fast.maxHealth * gearMods.carHealthMultiplier));
    const boostedFast = applyCarGear(bought.car.stats, gearMods);
    expect(boostedFast.maxSpeed).toBeGreaterThan(CAR_VARIANTS.fast.maxSpeed);

    // Swap into a Found Car
    const found = createFoundCarOnSphere({
      id: 'found-1',
      archetype: 'drifty',
      pos: { x: 0, y: 1, z: 0 },
      forward: { x: 0, y: 0, z: 1 },
    });
    expect(getEquippedGun(shopState).id).toBe('repeater');
    const boostedDrifty = applyCarGear(found.stats, gearMods);
    expect(boostedDrifty.maxSpeed).toBeGreaterThan(CAR_VARIANTS.drifty.maxSpeed);
  });
});

describe('Mechanic repair (ticket #53)', () => {
  it('prices repairs at 1 Cash per missing health point', () => {
    expect(REPAIR_COST_PER_HEALTH).toBe(1);
    const car = createCarOnSphere(undefined, undefined, BASE_CAR_STATS);
    expect(getRepairCost(car)).toBe(0);

    car.health = 63;
    expect(getRepairCost(car)).toBe(37);

    // Fractional damage rounds up to the next whole Cash
    car.health = 99.2;
    expect(getRepairCost(car)).toBe(1);

    // Wrecked Cars cannot be repaired
    car.health = 0;
    car.wrecked = true;
    expect(getRepairCost(car)).toBe(0);
  });

  it('performs a full repair, deducts Cash, and rejects when full or short on Cash', () => {
    const car = createCarOnSphere(undefined, undefined, CAR_VARIANTS.heavy);
    car.health = 90; // 60 missing HP

    expect(getMechanicOffers(car, 59)).toEqual([
      expect.objectContaining({
        key: 'repair:full',
        price: 60,
        affordable: false,
        tierLabel: 'Restore 60 health',
        description: 'Repair Car to full health (1 Cash / health)',
      }),
    ]);
    expect(repairCar(car, { cash: 59 })).toMatchObject({
      repaired: false,
      reason: 'insufficient-cash',
      cost: 60,
    });
    expect(car.health).toBe(90);

    const wallet = { cash: 100 };
    expect(getMechanicOffers(car, wallet.cash)[0].affordable).toBe(true);
    const res = repairCar(car, wallet);
    expect(res).toMatchObject({
      repaired: true,
      cost: 60,
      health: 150,
      maxHealth: 150,
      remainingCash: 40,
    });
    expect(car.health).toBe(150);
    expect(wallet.cash).toBe(40);

    // Already at full health
    expect(getMechanicOffers(car, 100)).toEqual([]);
    expect(repairCar(car, wallet)).toMatchObject({ repaired: false, reason: 'full-health' });
  });
});

describe('Town garage/mechanic zones and Found Car prompt (ticket #53)', () => {
  it('opens garage and mechanic zones when the Car stops inside them', () => {
    const { layout } = createPlanet(42);
    const town = layout.towns[0];
    const garage = town.shops.find((s) => s.kind === 'garage');
    const mechanic = town.shops.find((s) => s.kind === 'mechanic');
    expect(garage).toBeTruthy();
    expect(mechanic).toBeTruthy();

    const shopState = createShopState();
    const carAtGarage = createCarOnSphere(garage.pos, { x: 0, y: 0, z: 1 });
    const foundGarage = findStoppedShop(carAtGarage, layout, shopState);
    expect(foundGarage).toMatchObject({ kind: 'garage' });

    const carAtMechanic = createCarOnSphere(mechanic.pos, { x: 0, y: 0, z: 1 });
    const foundMechanic = findStoppedShop(carAtMechanic, layout, shopState);
    expect(foundMechanic).toMatchObject({ kind: 'mechanic' });
  });

  it('spawns Found Cars with random damage and formats type + damage when player is near', () => {
    const { layout } = createPlanet(42);
    expect(layout.foundCars.length).toBeGreaterThan(0);
    for (const spec of layout.foundCars) {
      expect(spec.healthFraction).toBeGreaterThan(0);
      expect(spec.healthFraction).toBeLessThan(1);
      const fc = createFoundCarOnSphere(spec);
      expect(fc.health).toBeGreaterThan(0);
      expect(fc.health).toBeLessThan(fc.maxHealth);
    }

    const found = createFoundCarOnSphere({
      id: 'found-test',
      archetype: 'heavy',
      pos: { x: 0, y: 1, z: 0 },
      forward: { x: 0, y: 0, z: 1 },
      healthFraction: 0.6,
    });
    expect(found.health).toBe(90);

    const player = { pos: { x: 0, y: 1, z: 0 } };
    const prompt = formatNearbyCarPrompt(player, [found]);
    expect(FOUND_CAR_PROMPT_RADIUS).toBeGreaterThanOrEqual(2.5);
    expect(prompt).toMatchObject({
      car: found,
      type: 'Heavy Hauler',
      health: 90,
      maxHealth: 150,
      damagePct: 40,
      canEnter: true,
    });
    expect(prompt.text).toContain('Heavy Hauler');
    expect(prompt.text).toContain('40%');
    expect(prompt.text).toContain('(90/150 health)');
    expect(prompt.text).not.toContain('HP');

    // Far away -> null
    expect(formatNearbyCarPrompt({ pos: { x: 0, y: -1, z: 0 } }, [found])).toBeNull();
  });
});
