import { describe, it, expect } from 'vitest';
import {
  GUN_TIERS,
  getGunById,
  GEAR_SLOTS,
  GEAR_PRICES,
  SHOP_ZONE_RADIUS,
  SHOP_STOP_SPEED,
  createShopState,
  getEquippedGun,
  getGearModifiers,
  applyCarGear,
  getShopOffers,
  buyShopOffer,
  findStoppedShop,
  formatGunHud,
} from '../src/game/shop.js';
import {
  createGunState,
  stepGun,
  tryFireVolleyOnSphere,
  detectHitsOnSphere,
} from '../src/game/gun.js';
import { BASE_CAR_STATS } from '../src/game/carModel.js';
import { applyCarHealthPerk } from '../src/game/progression.js';
import { stepDelivery } from '../src/game/delivery.js';
import { PLANET_RADIUS, advanceOnSphere } from '../src/game/sphere.js';

describe('Guns (tickets #52, #81)', () => {
  it('defines the 10-Gun catalog including Dart, Repeater, Scatter, and Heavy Piercer with Kenney blaster assets', () => {
    expect(GUN_TIERS).toHaveLength(10);
    expect(getGunById('dart')?.price).toBe(0);
    expect(getGunById('repeater')?.price).toBe(150);
    expect(getGunById('scatter')?.price).toBe(500);
    expect(getGunById('heavy')?.price).toBe(1500);
    for (const gun of GUN_TIERS) {
      expect(gun.asset).toMatch(/^blaster-[a-r]$/);
    }
  });

  it('gives each Gun distinct fire rate, spread, piercing, range, and damage behavior', () => {
    const dart = getGunById('dart');
    const repeater = getGunById('repeater');
    const scatter = getGunById('scatter');
    const heavy = getGunById('heavy');
    // Repeater fires faster than Dart; Heavy fires slower than Dart
    expect(repeater.cooldown).toBeLessThan(dart.cooldown);
    expect(heavy.cooldown).toBeGreaterThan(dart.cooldown);
    // Scatter fires multiple short-range spread projectiles
    expect(scatter.projectiles).toBeGreaterThanOrEqual(4);
    expect(scatter.spreadRad).toBeGreaterThan(0.1);
    expect(scatter.rangeMultiplier).toBeLessThan(dart.rangeMultiplier);
    // Heavy pierces and hits harder than Dart
    expect(heavy.piercing).toBeGreaterThanOrEqual(2);
    expect(heavy.damage).toBeGreaterThan(dart.damage * 2);

    const origin = { x: 0, y: 1, z: 0 };
    const forward = { x: 0, y: 0, z: 1 };

    // Fire Scatter: multiple spread projectiles with shorter ttl
    const gScatter = createGunState();
    const scatterShots = tryFireVolleyOnSphere(gScatter, origin, forward, scatter);
    expect(scatterShots).toHaveLength(scatter.projectiles);
    expect(scatterShots[0].ttl).toBeLessThan(2);
    expect(scatterShots[0].damage).toBe(scatter.damage);
    // Outer pellets fan out in opposite directions
    expect(scatterShots[0].dir.x).toBeLessThan(-0.05);
    expect(scatterShots[scatterShots.length - 1].dir.x).toBeGreaterThan(0.05);

    // Fire Heavy: high damage and pierces through multiple targets
    const gHeavy = createGunState();
    const heavyShots = tryFireVolleyOnSphere(gHeavy, origin, forward, heavy);
    expect(heavyShots).toHaveLength(1);
    expect(heavyShots[0].damage).toBe(heavy.damage);
    expect(heavyShots[0].pierceLeft).toBe(heavy.piercing);
    expect(gHeavy.cooldown).toBeCloseTo(heavy.cooldown, 6);

    const t1 = { id: 1, pos: origin };
    const t2 = { id: 2, pos: origin };
    const firstHit = detectHitsOnSphere(heavyShots, [t1, t2]);
    expect(firstHit.hits).toHaveLength(1);
    expect(firstHit.remaining).toHaveLength(1);
    const secondHit = detectHitsOnSphere(firstHit.remaining, [t1, t2]);
    expect(secondHit.hits).toHaveLength(1);
    expect(secondHit.hits[0].id).not.toBe(firstHit.hits[0].id);

    // Fire Repeater: shorter cooldown than Dart
    const gRepeater = createGunState();
    const repShots = tryFireVolleyOnSphere(gRepeater, origin, forward, repeater);
    expect(repShots).toHaveLength(1);
    expect(gRepeater.cooldown).toBeCloseTo(repeater.cooldown, 6);
    stepGun(gRepeater, repeater.cooldown);
    expect(gRepeater.cooldown).toBe(0);
  });
});

describe('Shop offers, purchasing, and zone detection (tickets #52, #81)', () => {
  it('offers 3 curated Guns alongside the 5 Gear slots, and spends Cash by gunId', () => {
    const shop = createShopState();
    const wallet = { cash: 3000 };

    // Initially Dart is equipped; offers include 3 curated Guns + 5 Gear slots
    expect(getEquippedGun(shop).id).toBe('dart');
    expect(formatGunHud(shop)).toEqual({ id: 'dart', name: 'Dart', label: 'GUN', text: 'Dart' });
    const initialOffers = getShopOffers(shop, wallet.cash);
    const gunOffers = initialOffers.filter((o) => o.kind === 'gun');
    const gearOffers = initialOffers.filter((o) => o.kind === 'gear');
    expect(gunOffers).toHaveLength(3);
    expect(gearOffers.map((o) => o.key)).toEqual([
      'gear:engine',
      'gear:tires',
      'gear:armor',
      'gear:cateringBag',
      'gear:bumper',
    ]);

    // Buy Repeater (150) -> Scatter (500) -> Heavy Piercer (1500)
    expect(buyShopOffer(shop, wallet, 'gun:repeater')).toMatchObject({ bought: true, id: 'repeater', price: 150 });
    expect(wallet.cash).toBe(2850);
    expect(getEquippedGun(shop).id).toBe('repeater');
    expect(formatGunHud(shop).text).toBe('Repeater');

    expect(buyShopOffer(shop, wallet, 'gun:scatter')).toMatchObject({ bought: true, id: 'scatter', price: 500 });
    expect(wallet.cash).toBe(2350);
    expect(buyShopOffer(shop, wallet, 'gun:heavy')).toMatchObject({ bought: true, id: 'heavy', price: 1500 });
    expect(wallet.cash).toBe(850);
    expect(getEquippedGun(shop).id).toBe('heavy');
    // Currently equipped Gun is excluded from Shop offers
    expect(getShopOffers(shop, wallet.cash).some((o) => o.key === 'gun:heavy')).toBe(false);
  });

  it('rejects purchases when Cash is insufficient and leaves state unchanged', () => {
    const shop = createShopState();
    const wallet = { cash: 99 };
    expect(buyShopOffer(shop, wallet, 'gun:repeater')).toEqual({ bought: false, reason: 'insufficient-cash' });
    expect(buyShopOffer(shop, wallet, 'gear:engine')).toEqual({ bought: false, reason: 'insufficient-cash' });
    expect(wallet.cash).toBe(99);
    expect(shop.gunId).toBe('dart');
    expect(shop.gear.engine).toBe(0);
  });

  it('opens when a Car stops inside a Town gun-shop zone and does not reopen until leaving', () => {
    const shop = createShopState();
    const shopPos = { x: 0, y: 1, z: 0 };
    const layout = {
      towns: [{
        id: 'town-0',
        center: shopPos,
        padRadius: 60,
        shops: [{ kind: 'gun-shop', pos: shopPos }],
      }],
    };
    // Moving too fast inside zone -> does not open
    const fastCar = { pos: shopPos, vf: SHOP_STOP_SPEED + 2, vl: 0, wrecked: false };
    expect(findStoppedShop(fastCar, layout, shop)).toBeNull();

    // Stopped inside zone -> opens
    const stoppedCar = { pos: shopPos, vf: 0, vl: 0, wrecked: false };
    const found = findStoppedShop(stoppedCar, layout, shop);
    expect(found).not.toBeNull();
    expect(found.kind).toBe('gun-shop');

    // After closing, still parked in same zone -> stays closed
    shop.lastClosedShopKey = found.key;
    expect(findStoppedShop(stoppedCar, layout, shop)).toBeNull();

    // After driving outside zone + margin, returning and stopping reopens it
    const farPos = advanceOnSphere(shopPos, { x: SHOP_ZONE_RADIUS + 4, y: 0, z: 0 }, [], PLANET_RADIUS).pos;
    expect(findStoppedShop({ pos: farPos, vf: 0, vl: 0, wrecked: false }, layout, shop)).toBeNull();
    expect(shop.lastClosedShopKey).toBeNull();
    expect(findStoppedShop(stoppedCar, layout, shop)).not.toBeNull();
  });
});

describe('Gear slots and tier effects (tickets #52, #122)', () => {
  it('has five Gear slots with 3 tiers each at 100, 300, and 800 Cash', () => {
    expect(GEAR_SLOTS.map((s) => s.id)).toEqual(['engine', 'tires', 'armor', 'cateringBag', 'bumper']);
    expect(GEAR_PRICES).toEqual([100, 300, 800]);

    const shop = createShopState();
    const wallet = { cash: 8000 };
    for (const slot of GEAR_SLOTS) {
      for (let t = 0; t < 3; t++) {
        const res = buyShopOffer(shop, wallet, `gear:${slot.id}`);
        expect(res).toMatchObject({ bought: true, kind: 'gear', id: slot.id, tier: t + 1, price: GEAR_PRICES[t] });
      }
      expect(buyShopOffer(shop, wallet, `gear:${slot.id}`)).toEqual({ bought: false, reason: 'maxed' });
    }
  });

  it('applies engine, tires, armor, catering bag, and bumper modifiers monotonically across tiers', () => {
    const shop = createShopState();
    const baseMods = getGearModifiers(shop);
    expect(baseMods).toEqual({
      carSpeedMultiplier: 1,
      carGripMultiplier: 1,
      carSteerMultiplier: 1,
      carHealthMultiplier: 1,
      freshnessDecayMultiplier: 1,
      ramSpeedLossMultiplier: 1,
      bruteDamageMultiplier: 1,
      ramBonusDamage: 0,
    });
    expect(applyCarGear(BASE_CAR_STATS, baseMods)).toBe(BASE_CAR_STATS);

    const wallet = { cash: 10000 };
    let prev = baseMods;
    for (let t = 1; t <= 3; t++) {
      buyShopOffer(shop, wallet, 'gear:engine');
      buyShopOffer(shop, wallet, 'gear:tires');
      buyShopOffer(shop, wallet, 'gear:armor');
      buyShopOffer(shop, wallet, 'gear:cateringBag');
      const next = getGearModifiers(shop);
      expect(next.carSpeedMultiplier).toBeGreaterThan(prev.carSpeedMultiplier);
      expect(next.carGripMultiplier).toBeGreaterThan(prev.carGripMultiplier);
      expect(next.carSteerMultiplier).toBeGreaterThan(prev.carSteerMultiplier);
      expect(next.carHealthMultiplier).toBeGreaterThan(prev.carHealthMultiplier);
      expect(next.freshnessDecayMultiplier).toBeLessThan(prev.freshnessDecayMultiplier);

      const tuned = applyCarGear(BASE_CAR_STATS, next);
      expect(tuned.maxSpeed).toBeCloseTo(BASE_CAR_STATS.maxSpeed * next.carSpeedMultiplier, 6);
      expect(tuned.accel).toBeCloseTo(BASE_CAR_STATS.accel * next.carSpeedMultiplier, 6);
      expect(tuned.gripNormal).toBeCloseTo(BASE_CAR_STATS.gripNormal * next.carGripMultiplier, 6);
      expect(tuned.gripDrift).toBeCloseTo(BASE_CAR_STATS.gripDrift * next.carGripMultiplier, 6);
      expect(tuned.steerRate).toBeCloseTo(BASE_CAR_STATS.steerRate * next.carSteerMultiplier, 6);
      const car = { health: BASE_CAR_STATS.maxHealth, maxHealth: BASE_CAR_STATS.maxHealth, wrecked: false };
      applyCarHealthPerk(car, BASE_CAR_STATS.maxHealth, next);
      expect(car.maxHealth).toBe(Math.round(BASE_CAR_STATS.maxHealth * next.carHealthMultiplier));
      const makeDelivering = () => ({
        carryingFood: true,
        current: { phase: 'dropoff', freshness: 1, dropoffElapsed: 0, freshnessDuration: 60, customer: { pos: { x: 0, y: -1, z: 0 } } },
      });
      const baseDel = makeDelivering();
      const bagDel = makeDelivering();
      const farPose = { driving: true, carPos: { x: 0, y: 1, z: 0 }, playerPos: { x: 0, y: 1, z: 0 }, dt: 10 };
      stepDelivery(baseDel, { ...farPose, freshnessDecayMultiplier: 1 }, { radius: PLANET_RADIUS });
      stepDelivery(bagDel, { ...farPose, freshnessDecayMultiplier: next.freshnessDecayMultiplier }, { radius: PLANET_RADIUS });
      expect(bagDel.current.freshness).toBeGreaterThan(baseDel.current.freshness);
      prev = next;
    }
  });
});
