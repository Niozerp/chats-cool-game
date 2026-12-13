import { describe, it, expect } from 'vitest';
import {
  ARCHETYPE_ORDER,
  BASE_CAR_STATS,
  CAR_VARIANTS,
  createCarOnSphere,
  getCarPassiveModifiers,
  stepCarOnSphere,
} from '../src/game/carModel.js';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats } from '../src/assets/carModels.js';
import {
  COIN_BASE_PICKUP_RADIUS,
  collectCoins,
  createProgressionState,
  spawnCoin,
} from '../src/game/progression.js';
import { PLANET_RADIUS, moveOnSphere } from '../src/game/sphere.js';
import { ZOMBIE_CAR_DPS, stepCarDamage } from '../src/game/survival.js';
import {
  RAM_BASE_DAMAGE,
  RAM_SPEED_LOSS,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import {
  GARAGE_CARS,
  buyGarageCar,
  getGarageOffers,
  getMechanicOffers,
  getUnlockedCarArchetypes,
} from '../src/game/garage.js';
import { createMetaState } from '../src/game/metaProgression.js';
import { createPlanet } from '../src/game/planet.js';
import {
  DEFAULT_GUN_ID,
  GEAR_PRICES,
  GEAR_SLOTS,
  GUN_CATALOG,
  buyShopOffer,
  createShopState,
  getGearModifiers,
  getShopOffers,
  getTownGunStock,
} from '../src/game/shop.js';
import {
  CHECKPOINT_STORAGE_KEY,
  createCheckpointSnapshot,
  loadCheckpoint,
  saveCheckpoint,
} from '../src/game/checkpoint.js';
import { createRunState } from '../src/game/runState.js';
import { createSimulation } from '../src/game/simulation.js';
import { createModals } from '../src/ui/modals.js';
import { fakeWindow } from './helpers.js';

describe('6-Car roster, models, and signature passives (ticket #122)', () => {
  it('defines Starter Car plus 5 Garage Cars with exact spec stats and Kenney GLB mappings', () => {
    expect(ARCHETYPE_ORDER).toEqual(['fast', 'heavy', 'drifty', 'ram', 'turbo']);

    expect(BASE_CAR_STATS).toMatchObject({
      archetype: null,
      maxSpeed: 20,
      accel: 12,
      brake: 24,
      gripNormal: 5.0,
      gripDrift: 1.8,
      steerRate: 2.4,
      maxHealth: 100,
    });
    expect(CAR_VARIANTS.fast).toMatchObject({
      archetype: 'fast',
      label: 'Fast Runner',
      maxSpeed: 26,
      accel: 15,
      brake: 24,
      gripNormal: 5.0,
      gripDrift: 1.8,
      steerRate: 2.4,
      maxHealth: 80,
    });
    expect(CAR_VARIANTS.heavy).toMatchObject({
      archetype: 'heavy',
      label: 'Heavy Hauler',
      maxSpeed: 18,
      accel: 11,
      brake: 32,
      gripNormal: 6.5,
      gripDrift: 2.4,
      steerRate: 2.2,
      maxHealth: 150,
    });
    expect(CAR_VARIANTS.drifty).toMatchObject({
      archetype: 'drifty',
      label: 'Drift Specialist',
      maxSpeed: 20,
      accel: 12,
      brake: 24,
      gripNormal: 5.0,
      gripDrift: 1.1,
      steerRate: 3.0,
      maxHealth: 90,
    });
    expect(CAR_VARIANTS.ram).toMatchObject({
      archetype: 'ram',
      label: 'Ram Truck',
      maxSpeed: 19,
      accel: 11.5,
      brake: 28,
      gripNormal: 5.8,
      gripDrift: 2.0,
      steerRate: 2.2,
      maxHealth: 175,
    });
    expect(CAR_VARIANTS.turbo).toMatchObject({
      archetype: 'turbo',
      label: 'Turbo Coupe',
      maxSpeed: 25,
      accel: 16,
      brake: 26,
      gripNormal: 5.2,
      gripDrift: 1.4,
      steerRate: 2.8,
      maxHealth: 95,
    });

    expect(CAR_MODEL_BY_ARCHETYPE).toEqual({
      base: 'vehicle-suv',
      fast: 'vehicle-speedster',
      heavy: 'vehicle-monster-truck',
      drifty: 'vehicle-vintage-racer',
      ram: 'vehicle-truck',
      turbo: 'vehicle-racer',
    });
    expect(carModelAssetForStats(CAR_VARIANTS.ram)).toBe('vehicle-truck');
    expect(carModelAssetForStats(CAR_VARIANTS.turbo)).toBe('vehicle-racer');
  });

  it('returns signature passive modifiers for all 6 Cars via getCarPassiveModifiers', () => {
    const starter = getCarPassiveModifiers(null);
    expect(starter).toEqual({
      roadSpeedMultiplier: 1,
      drivingPickupRadiusMultiplier: 1,
      lightZombieDamageMultiplier: 1,
      bruteDamageMultiplier: 1,
      ramSpeedLossMultiplier: 1,
      driftBoostChargeWindowMultiplier: 1,
      driftAngleControlMultiplier: 1,
      driftBoostChargeRateMultiplier: 1,
      driftBoostDurationMultiplier: 1,
    });
    expect(getCarPassiveModifiers('base')).toEqual(starter);

    expect(getCarPassiveModifiers('fast')).toMatchObject({
      roadSpeedMultiplier: 1.1,
      drivingPickupRadiusMultiplier: 1.4,
    });
    expect(getCarPassiveModifiers('heavy')).toMatchObject({
      lightZombieDamageMultiplier: 0.65,
    });
    expect(getCarPassiveModifiers('drifty')).toMatchObject({
      driftBoostChargeWindowMultiplier: 1.2,
      driftAngleControlMultiplier: 1.2,
    });
    expect(getCarPassiveModifiers({ archetype: 'ram' })).toMatchObject({
      bruteDamageMultiplier: 0.55,
      ramSpeedLossMultiplier: 0.5,
    });
    expect(getCarPassiveModifiers({ stats: CAR_VARIANTS.turbo })).toMatchObject({
      driftBoostChargeRateMultiplier: 1.25,
      driftBoostDurationMultiplier: 1.3,
    });
  });

  it('applies Fast Runner +10% Road top speed (Road only) and +40% Cash pickup magnet while driving', () => {
    const dt = 1 / 60;
    const fastPassives = getCarPassiveModifiers('fast');

    const roadWithPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.fast);
    const roadNoPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.fast);
    const offRoadWithPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.fast);
    const offRoadNoPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.fast);
    for (let i = 0; i < 360; i++) {
      stepCarOnSphere(roadWithPassive, { throttle: 1, steer: 0 }, dt, CAR_VARIANTS.fast, PLANET_RADIUS, null, {
        onRoad: true,
        roadSpeedMultiplier: fastPassives.roadSpeedMultiplier,
      });
      stepCarOnSphere(roadNoPassive, { throttle: 1, steer: 0 }, dt, CAR_VARIANTS.fast, PLANET_RADIUS, null, {
        onRoad: true,
      });
      stepCarOnSphere(offRoadWithPassive, { throttle: 1, steer: 0 }, dt, CAR_VARIANTS.fast, PLANET_RADIUS, null, {
        onRoad: false,
        roadSpeedMultiplier: fastPassives.roadSpeedMultiplier,
      });
      stepCarOnSphere(offRoadNoPassive, { throttle: 1, steer: 0 }, dt, CAR_VARIANTS.fast, PLANET_RADIUS, null, {
        onRoad: false,
      });
    }
    expect(roadWithPassive.vf).toBeGreaterThan(CAR_VARIANTS.fast.maxSpeed * 1.05);
    expect(roadWithPassive.vf).toBeGreaterThan(roadNoPassive.vf);
    expect(offRoadWithPassive.vf).toBeCloseTo(offRoadNoPassive.vf, 4);

    // Cash pickup magnet: coin at 1.25x base radius is missed without passive, collected with Fast Runner passive.
    const origin = { x: 0, y: 1, z: 0 };
    const coinPos = moveOnSphere(origin, { x: COIN_BASE_PICKUP_RADIUS * 1.25, y: 0, z: 0 }, PLANET_RADIUS);
    const progA = createProgressionState(1);
    spawnCoin(progA, coinPos, 5);
    expect(collectCoins(progA, origin, PLANET_RADIUS).collected).toHaveLength(0);

    const progB = createProgressionState(1);
    spawnCoin(progB, coinPos, 5);
    const collected = collectCoins(progB, origin, PLANET_RADIUS, {
      pickupRadiusMultiplier: fastPassives.drivingPickupRadiusMultiplier,
    });
    expect(collected.collected).toHaveLength(1);
    expect(collected.cashEarned).toBe(5);
  });

  it('applies Heavy Hauler -35% Walker/Runner damage and Ram Truck -45% Brute damage & 50% less ram slow', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const forward = { x: 0, y: 0, z: 1 };
    const zPos = moveOnSphere(origin, { x: 0, y: 0, z: 1 }, PLANET_RADIUS);

    // Heavy Hauler vs Walker & Runner
    const heavyPassives = getCarPassiveModifiers('heavy');
    const heavyCar = createCarOnSphere(origin, forward, CAR_VARIANTS.heavy);
    const heavyDamage = stepCarDamage(
      heavyCar,
      null,
      [
        { type: 'walker', pos: zPos },
        { type: 'runner', pos: zPos },
      ],
      1.0,
      {
        driving: true,
        radius: PLANET_RADIUS,
        lightZombieDamageMultiplier: heavyPassives.lightZombieDamageMultiplier,
        bruteDamageMultiplier: heavyPassives.bruteDamageMultiplier,
      },
    );
    expect(heavyDamage.damage).toBeCloseTo((ZOMBIE_CAR_DPS.walker + ZOMBIE_CAR_DPS.runner) * 0.65, 5);

    // Ram Truck vs Brute
    const ramPassives = getCarPassiveModifiers('ram');
    const ramCar = createCarOnSphere(origin, forward, CAR_VARIANTS.ram);
    const bruteDamage = stepCarDamage(ramCar, null, [{ type: 'brute', pos: zPos }], 1.0, {
      driving: true,
      radius: PLANET_RADIUS,
      lightZombieDamageMultiplier: ramPassives.lightZombieDamageMultiplier,
      bruteDamageMultiplier: ramPassives.bruteDamageMultiplier,
    });
    expect(bruteDamage.damage).toBeCloseTo(ZOMBIE_CAR_DPS.brute * 0.55, 5);

    // Ram Truck 50% less speed loss when ramming crowds
    const baseSwarm = createZombieSwarm(7);
    spawnZombie(baseSwarm, 'walker', zPos);
    const baseCar = { pos: origin, forward, vf: 15, vl: 0 };
    stepZombies(baseSwarm, 1 / 60, {
      driving: true,
      car: baseCar,
      playerPos: origin,
      travelForward: forward,
    });
    expect(baseCar.vf).toBeCloseTo(15 * (1 - RAM_SPEED_LOSS), 5);

    const ramSwarm = createZombieSwarm(7);
    spawnZombie(ramSwarm, 'walker', zPos);
    const rammingCar = { pos: origin, forward, vf: 15, vl: 0 };
    stepZombies(ramSwarm, 1 / 60, {
      driving: true,
      car: rammingCar,
      playerPos: origin,
      travelForward: forward,
      ramSpeedLossMultiplier: ramPassives.ramSpeedLossMultiplier,
    });
    expect(rammingCar.vf).toBeCloseTo(15 * (1 - RAM_SPEED_LOSS * 0.5), 5);
  });

  it('gives Drift Specialist tighter Drift angle control while actively drifting', () => {
    const dt = 1 / 60;
    const driftyPassives = getCarPassiveModifiers('drifty');
    const withPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.drifty);
    const withoutPassive = createCarOnSphere(undefined, undefined, CAR_VARIANTS.drifty);
    withPassive.vf = 15;
    withPassive.vl = 2.5;
    withPassive.drifting = true;
    withoutPassive.vf = 15;
    withoutPassive.vl = 2.5;
    withoutPassive.drifting = true;

    stepCarOnSphere(withPassive, { throttle: 1, steer: 1, handbrake: true }, dt, CAR_VARIANTS.drifty, PLANET_RADIUS, null, {
      driftAngleControlMultiplier: driftyPassives.driftAngleControlMultiplier,
    });
    stepCarOnSphere(withoutPassive, { throttle: 1, steer: 1, handbrake: true }, dt, CAR_VARIANTS.drifty, PLANET_RADIUS, null, {});

    // Larger nose rotation away from initial +z forward direction while drifting
    expect(withPassive.forward.z).toBeLessThan(withoutPassive.forward.z);
  });
});

describe('Garage Milestone unlock gating and rare Found Car spawns (ticket #122)', () => {
  it('lists all 5 Garage Cars with exact prices, passive summaries, and glossary health wording', () => {
    expect(GARAGE_CARS.map((c) => c.archetype)).toEqual(['fast', 'heavy', 'drifty', 'ram', 'turbo']);
    expect(GARAGE_CARS.map((c) => c.price)).toEqual([800, 1500, 3000, 2200, 3500]);
    for (const car of GARAGE_CARS) {
      expect(car.description).toContain('health');
      expect(car.description).not.toContain('HP');
      expect(typeof car.passive).toBe('string');
      expect(car.passive.length).toBeGreaterThan(0);
    }
  });

  it('gates Ram Truck and Turbo Coupe behind Milestone unlocks in Garage offers and purchases', () => {
    const freshMeta = createMetaState();
    expect(getUnlockedCarArchetypes(freshMeta)).toEqual(['fast', 'heavy', 'drifty']);

    const starter = { ...createCarOnSphere(), id: 'starter-car', archetype: null, stats: BASE_CAR_STATS };
    const lockedOffers = getGarageOffers(starter, 10000, { metaState: freshMeta });
    expect(lockedOffers).toHaveLength(5);
    const ramLocked = lockedOffers.find((o) => o.archetype === 'ram');
    const turboLocked = lockedOffers.find((o) => o.archetype === 'turbo');
    expect(ramLocked).toMatchObject({ locked: true, affordable: false });
    expect(ramLocked.unlockHint).toMatch(/10 career Deliveries/i);
    expect(turboLocked).toMatchObject({ locked: true, affordable: false });
    expect(turboLocked.unlockHint).toMatch(/Shift Complete/i);

    const wallet = { cash: 10000 };
    expect(
      buyGarageCar('ram', wallet, { activeCar: starter, cars: [starter] }, { metaState: freshMeta }),
    ).toMatchObject({ bought: false, reason: 'locked' });
    expect(
      buyGarageCar('turbo', wallet, { activeCar: starter, cars: [starter] }, { metaState: freshMeta }),
    ).toMatchObject({ bought: false, reason: 'locked' });
    expect(wallet.cash).toBe(10000);

    // Unlock Ram Truck via 10 career Deliveries and Turbo Coupe via milestones.unlockedCars
    const careerMeta = createMetaState();
    careerMeta.career.totalDeliveries = 10;
    expect(getUnlockedCarArchetypes(careerMeta)).toEqual(['fast', 'heavy', 'drifty', 'ram']);

    const fullMeta = createMetaState();
    fullMeta.milestones.unlockedCars = ['ram', 'turbo'];
    expect(getUnlockedCarArchetypes(fullMeta)).toEqual(['fast', 'heavy', 'drifty', 'ram', 'turbo']);

    const unlockedOffers = getGarageOffers(starter, 10000, { metaState: fullMeta });
    expect(unlockedOffers.every((o) => o.locked === false && o.affordable === true)).toBe(true);

    const buyRam = buyGarageCar('ram', wallet, { activeCar: starter, cars: [starter] }, { metaState: fullMeta });
    expect(buyRam).toMatchObject({ bought: true, archetype: 'ram', price: 2200 });
    expect(buyRam.car.maxHealth).toBe(175);
    expect(wallet.cash).toBe(7800);

    const buyTurbo = buyGarageCar('turbo', wallet, { activeCar: buyRam.car, cars: [starter, buyRam.car] }, { metaState: fullMeta });
    expect(buyTurbo).toMatchObject({ bought: true, archetype: 'turbo', price: 3500 });
    expect(buyTurbo.car.maxHealth).toBe(95);
    expect(wallet.cash).toBe(4300);
  });

  it('excludes locked specialty Cars from Found Cars and spawns unlocked specialty Cars rarely on the Planet', () => {
    // Default (locked): never spawns ram or turbo across multiple seeds
    for (const seed of [101, 202]) {
      const planet = createPlanet({ seed });
      const archetypes = planet.layout.foundCars.map((fc) => fc.archetype);
      expect(archetypes).not.toContain('ram');
      expect(archetypes).not.toContain('turbo');
    }

    // Unlocked: deterministically spawns rare ram and turbo Found Cars across seeds
    const allUnlocked = ['fast', 'heavy', 'drifty', 'ram', 'turbo'];
    const detA = createPlanet({ seed: 101, unlockedArchetypes: allUnlocked });
    const detB = createPlanet({ seed: 101, unlockedArchetypes: allUnlocked });
    expect(detA.layout.foundCars.map((fc) => fc.archetype)).toEqual(
      detB.layout.foundCars.map((fc) => fc.archetype),
    );

    let total = 0;
    let ramCount = 0;
    let turboCount = 0;
    const planets = [
      detA,
      createPlanet({ seed: 202, unlockedArchetypes: allUnlocked }),
      createPlanet({ seed: 303, unlockedArchetypes: allUnlocked }),
      createPlanet({ seed: 404, unlockedArchetypes: allUnlocked }),
    ];
    for (const p of planets) {
      for (const fc of p.layout.foundCars) {
        total += 1;
        if (fc.archetype === 'ram') ramCount += 1;
        if (fc.archetype === 'turbo') turboCount += 1;
      }
    }
    expect(ramCount).toBeGreaterThan(0);
    expect(turboCount).toBeGreaterThan(0);
    // Specialty Cars stay rare (< 30% of Found Cars combined)
    expect((ramCount + turboCount) / total).toBeLessThan(0.3);
  });
});

describe('Bumper 5th Gear slot, ram damage scaling, transfer, and checkpoint persistence (ticket #122)', () => {
  it('adds Bumper at 100/300/800 Cash across 3 tiers with exact speed-loss, Brute damage, and ram damage modifiers', () => {
    expect(GEAR_SLOTS.map((s) => s.id)).toEqual(['engine', 'tires', 'armor', 'cateringBag', 'bumper']);
    const shop = createShopState();
    expect(shop.gear.bumper).toBe(0);
    expect(getGearModifiers(shop)).toMatchObject({
      ramSpeedLossMultiplier: 1,
      bruteDamageMultiplier: 1,
      ramBonusDamage: 0,
    });

    const wallet = { cash: 2000 };
    const expected = [
      { tier: 1, price: GEAR_PRICES[0], ramSlow: 0.8, bruteDmg: 0.82, ramBonus: 1 },
      { tier: 2, price: GEAR_PRICES[1], ramSlow: 0.6, bruteDmg: 0.64, ramBonus: 2 },
      { tier: 3, price: GEAR_PRICES[2], ramSlow: 0.4, bruteDmg: 0.46, ramBonus: 3 },
    ];
    for (const step of expected) {
      const res = buyShopOffer(shop, wallet, 'gear:bumper');
      expect(res).toMatchObject({ bought: true, kind: 'gear', id: 'bumper', tier: step.tier, price: step.price });
      const mods = getGearModifiers(shop);
      expect(mods.ramSpeedLossMultiplier).toBeCloseTo(step.ramSlow, 5);
      expect(mods.bruteDamageMultiplier).toBeCloseTo(step.bruteDmg, 5);
      expect(mods.ramBonusDamage).toBe(step.ramBonus);
    }
    expect(buyShopOffer(shop, wallet, 'gear:bumper')).toEqual({ bought: false, reason: 'maxed' });
  });

  it('increases ram kill damage vs high-HP scaled rammable Zombies and stacks with Ram Truck', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const forward = { x: 0, y: 0, z: 1 };
    const zPos = moveOnSphere(origin, { x: 0, y: 0, z: 1 }, PLANET_RADIUS);

    // Late-game Walker scaled to 5 health: survives base ram (3 dmg) with knockback, dies to Bumper T2 (3 + 2 = 5 dmg)
    const baseSwarm = createZombieSwarm(99);
    const toughWalkerA = spawnZombie(baseSwarm, 'walker', zPos, { healthScale: 2.5 }); // 5 health
    expect(toughWalkerA.health).toBe(RAM_BASE_DAMAGE + 2);
    const baseCar = { pos: origin, forward, vf: 15, vl: 0 };
    const baseRes = stepZombies(baseSwarm, 1 / 60, {
      driving: true,
      car: baseCar,
      playerPos: origin,
      travelForward: forward,
      ramBonusDamage: 0,
    });
    expect(baseRes.rammed).toHaveLength(0);
    expect(baseRes.ramDamaged).toHaveLength(1);
    expect(toughWalkerA.health).toBe(2);
    expect(toughWalkerA.pushback).toBeTruthy();

    const shop = createShopState();
    shop.gear.bumper = 2;
    const gearMods = getGearModifiers(shop);
    const ramPassives = getCarPassiveModifiers('ram');
    const bumperSwarm = createZombieSwarm(99);
    spawnZombie(bumperSwarm, 'walker', zPos, { healthScale: 2.5 }); // 5 health
    const ramCar = { pos: origin, forward, vf: 15, vl: 0 };
    const bumperRes = stepZombies(bumperSwarm, 1 / 60, {
      driving: true,
      car: ramCar,
      playerPos: origin,
      travelForward: forward,
      ramSpeedLossMultiplier: gearMods.ramSpeedLossMultiplier * ramPassives.ramSpeedLossMultiplier,
      ramBonusDamage: gearMods.ramBonusDamage,
    });
    expect(bumperRes.rammed).toHaveLength(1);
    expect(bumperSwarm.zombies).toHaveLength(0);
    // Ram Truck (0.5) * Bumper T2 (0.6) = 0.30 of base RAM_SPEED_LOSS
    expect(ramCar.vf).toBeCloseTo(15 * (1 - RAM_SPEED_LOSS * 0.3), 5);
  });

  it('transfers Bumper across Car swaps and persists Bumper tier through checkpoint save/load', () => {
    const map = new Map();
    const storage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    };
    const shop = createShopState(42);
    const wallet = { cash: 5000 };
    buyShopOffer(shop, wallet, 'gear:bumper');
    buyShopOffer(shop, wallet, 'gear:bumper');
    expect(shop.gear.bumper).toBe(2);

    // Swap to Fast Runner at Garage: shop.gear.bumper remains 2
    const starter = { ...createCarOnSphere(), id: 'starter-car', archetype: null, stats: BASE_CAR_STATS };
    const swapRes = buyGarageCar('fast', wallet, { activeCar: starter, cars: [starter] });
    expect(swapRes.bought).toBe(true);
    expect(getGearModifiers(shop).ramBonusDamage).toBe(2);

    // Checkpoint round-trip preserves shop.gear.bumper
    const north = { x: 0, y: 1, z: 0 };
    const fwd = { x: 0, y: 0, z: 1 };
    const snap = createCheckpointSnapshot({
      seed: 42,
      runTime: 25,
      driving: true,
      player: { pos: north, forward: fwd, hearts: 5, maxHearts: 5 },
      car: swapRes.car,
      delivery: { sequence: 1, completedCount: 0, cash: wallet.cash, stars: 0, xp: 0, current: null },
      shop,
    });
    expect(snap.shop.gear.bumper).toBe(2);
    expect(saveCheckpoint(snap, storage)).toBe(true);
    const loaded = loadCheckpoint(storage);
    expect(loaded.shop.gear.bumper).toBe(2);

    // Legacy checkpoint without bumper normalizes bumper to 0
    const legacy = {
      version: 1,
      seed: 42,
      runTime: 10,
      driving: true,
      player: { pos: north, forward: fwd, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: north, forward: fwd, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 1, completedCount: 0, cash: 0, stars: 0, xp: 0, current: null },
      shop: { gunIndex: 1, gear: { engine: 1, tires: 0, armor: 0, cateringBag: 0 } },
    };
    storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(legacy));
    const loadedLegacy = loadCheckpoint(storage);
    expect(loadedLegacy.shop.gear.bumper).toBe(0);
  });
});

describe('Curated Town Gun Shops and 1-tap stat-delta Shop cards (ticket #122)', () => {
  it('deterministically offers exactly 3 curated Guns per Town with >=1 Tier 1/2 and >=1 Tier 2/3, never reshuffling on Gun swap', () => {
    const allGunIds = GUN_CATALOG.map((g) => g.id);
    const signatures = new Set();

    for (const seed of [1, 42, 777, 2026]) {
      for (let t = 0; t < 15; t++) {
        const townId = `town-${t}`;
        const baseStock = getTownGunStock(townId, seed, DEFAULT_GUN_ID);
        const repeatStock = getTownGunStock(townId, seed, DEFAULT_GUN_ID);
        expect(baseStock.map((g) => g.id)).toEqual(repeatStock.map((g) => g.id));
        expect(baseStock).toHaveLength(3);
        expect(new Set(baseStock.map((g) => g.id)).size).toBe(3);
        expect(baseStock.some((g) => g.tier === 1 || g.tier === 2)).toBe(true);
        expect(baseStock.some((g) => g.tier === 2 || g.tier === 3)).toBe(true);
        expect(baseStock[0].price).toBeLessThanOrEqual(baseStock[1].price);
        expect(baseStock[1].price).toBeLessThanOrEqual(baseStock[2].price);
        signatures.add(baseStock.map((g) => g.id).join(','));

        const baseIds = baseStock.map((g) => g.id);
        // Check every possible equipped Gun for curation and stock stability
        for (const equippedId of allGunIds) {
          const stock = getTownGunStock(townId, seed, equippedId);
          expect(stock).toHaveLength(3);
          expect(stock.some((g) => g.id === equippedId)).toBe(false);
          expect(stock.some((g) => g.tier === 1 || g.tier === 2)).toBe(true);
          expect(stock.some((g) => g.tier === 2 || g.tier === 3)).toBe(true);

          const ids = stock.map((g) => g.id);
          if (baseIds.includes(equippedId)) {
            // Buying/equipping any stocked Gun preserves the other 2 stocked Guns
            for (const other of baseIds) {
              if (other !== equippedId) expect(ids).toContain(other);
            }
          } else if (equippedId !== DEFAULT_GUN_ID) {
            // Equipping any unstocked Gun keeps all 3 stocked Guns identical
            expect(ids).toEqual(baseIds);
          }
        }
      }
    }
    expect(signatures.size).toBeGreaterThan(5);
  });

  it('attaches structured statDeltas to Gun Shop, Garage, and Mechanic offers for 1-tap cards', () => {
    const shop = createShopState(42);
    const offers = getShopOffers(shop, 2000, { townId: 'town-0', seed: 42 });
    const guns = offers.filter((o) => o.kind === 'gun');
    const gears = offers.filter((o) => o.kind === 'gear');
    expect(guns).toHaveLength(3);
    expect(gears).toHaveLength(5);
    for (const offer of offers) {
      expect(Array.isArray(offer.statDeltas)).toBe(true);
      expect(offer.statDeltas.length).toBeGreaterThan(0);
      for (const d of offer.statDeltas) {
        expect(typeof d.label).toBe('string');
        expect(typeof d.delta).toBe('string');
      }
    }

    const bumperOffer = gears.find((o) => o.id === 'bumper');
    expect(bumperOffer.statDeltas.map((d) => d.label)).toEqual(['RAM SLOW', 'BRUTE DMG', 'RAM DMG']);

    const starter = { ...createCarOnSphere(), archetype: null, stats: BASE_CAR_STATS };
    const garageOffers = getGarageOffers(starter, 4000, { unlockedArchetypes: ['fast', 'heavy', 'drifty', 'ram', 'turbo'] });
    const fastOffer = garageOffers.find((o) => o.archetype === 'fast');
    expect(fastOffer.statDeltas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'SPD', positive: true }),
        expect.objectContaining({ label: 'HEALTH', positive: false }),
      ]),
    );

    const damaged = createCarOnSphere(undefined, undefined, BASE_CAR_STATS);
    damaged.health = 70;
    const mechOffers = getMechanicOffers(damaged, 100);
    expect(mechOffers[0].statDeltas).toEqual([{ label: 'HEALTH', delta: '+30', positive: true }]);
  });

  it('renders 1-tap stat-delta Shop cards with passive callouts and locked Milestone badges in createModals', () => {
    function makeEl(tag = 'div') {
      const classes = new Set();
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        dataset: {},
        textContent: '',
        disabled: false,
        hidden: false,
        _className: '',
        get className() {
          return [this._className, ...classes].filter(Boolean).join(' ');
        },
        set className(v) {
          this._className = String(v);
        },
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c) || el._className.split(/\s+/).includes(c),
        },
        set innerHTML(v) {
          if (v === '') this.children.length = 0;
        },
        appendChild(child) {
          this.children.push(child);
          return child;
        },
        addEventListener() {},
        setAttribute() {},
      };
      return el;
    }

    const byId = new Map([
      ['shop-title', makeEl('h2')],
      ['shop-cash', makeEl('div')],
      ['shop-choices', makeEl('div')],
      ['shop-close', makeEl('button')],
    ]);
    const doc = {
      body: { dataset: {} },
      getElementById: (id) => byId.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
    };

    const meta = createMetaState();
    const state = createRunState({ seed: 42, metaState: meta });
    const sim = createSimulation({ state, storage: null });
    sim.applyPlanet();
    state.deliveryState.cash = 5000;
    state.shopState.activeShop = { key: 'town-0:garage:0', townId: 'town-0', kind: 'garage' };

    const modals = createModals({
      state,
      getActions: () => sim,
      getActiveBackend: () => 'touch',
      sfx: { setMuted() {} },
      doc,
      win: fakeWindow(),
    });
    modals.renderShopModal();

    const cards = byId.get('shop-choices').children;
    expect(cards).toHaveLength(5);
    const ramCard = cards.find((c) => c.dataset.offerKey === 'car:ram');
    expect(ramCard.disabled).toBe(true);
    expect(ramCard.classList.contains('is-locked')).toBe(true);
    expect(ramCard.children[0].children[1].textContent).toBe('LOCKED');
    expect(ramCard.children[1].textContent).toMatch(/10 career Deliveries/i);
    expect(ramCard.children.some((ch) => ch.className.includes('shop-deltas'))).toBe(true);

    // Gun Shop renders 3 curated Guns + 5 Gear cards (including Bumper)
    state.shopState.activeShop = { key: 'town-0:gun-shop:0', townId: 'town-0', kind: 'gun-shop' };
    modals.renderShopModal();
    const gunShopCards = byId.get('shop-choices').children;
    expect(gunShopCards).toHaveLength(8);
    const bumperCard = gunShopCards.find((c) => c.dataset.offerKey === 'gear:bumper');
    expect(bumperCard).toBeTruthy();
    expect(bumperCard.disabled).toBe(false);
    const deltasRow = bumperCard.children.find((ch) => ch.className.includes('shop-deltas'));
    expect(deltasRow.children.map((ch) => ch.textContent)).toEqual([
      'RAM SLOW -20%',
      'BRUTE DMG -18%',
      'RAM DMG +1',
    ]);

    // Purchasing Bumper via simulation updates gear state and rejects locked Ram Truck
    expect(sim.purchaseShopOffer('gear:bumper')).toMatchObject({ bought: true, id: 'bumper', tier: 1 });
    expect(state.shopState.gear.bumper).toBe(1);
    expect(sim.purchaseShopOffer('car:ram')).toMatchObject({ bought: false, reason: 'locked' });
  });
});
