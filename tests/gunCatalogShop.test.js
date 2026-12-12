import { describe, it, expect } from 'vitest';
import {
  GUN_CATALOG,
  DEFAULT_GUN_ID,
  getGunById,
  resolveGunId,
  createShopState,
  getEquippedGun,
  getTownGunStock,
  getShopOffers,
  buyShopOffer,
  formatGunHud,
  applyCarGear,
  GEAR_MAX_TIER,
  getGearModifiers,
} from '../src/game/shop.js';
import {
  createGunState,
  stepGun,
  tryFireVolleyOnSphere,
  resetGunBurst,
  stepGunBurstOnSphere,
  stepProjectilesOnSphere,
  detectHitsOnSphere,
} from '../src/game/gun.js';
import {
  CHECKPOINT_STORAGE_KEY,
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
} from '../src/game/checkpoint.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import { CAR_VARIANTS } from '../src/game/carModel.js';
import {
  applyCarSpeedPerk,
  createProgressionState,
  PERK_MAX_LEVEL,
  getPerkModifiers,
} from '../src/game/progression.js';

const NORTH = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('Expanded 10-Gun catalog (ticket #81)', () => {
  it('defines 10 distinct Guns mapped to 10 distinct blaster-kit assets with 55-110 m/s speed and meter range', () => {
    expect(GUN_CATALOG).toHaveLength(10);

    const names = GUN_CATALOG.map((g) => g.name);
    expect(names).toEqual([
      'Dart',
      'Repeater',
      'Burst Rifle',
      'Scatter',
      'Twin-Shot',
      'Rapid SMG',
      'Heavy Piercer',
      'Sniper',
      'Splash Launcher',
      'Chaingun',
    ]);

    const ids = new Set(GUN_CATALOG.map((g) => g.id));
    expect(ids.size).toBe(10);

    const assets = new Set(GUN_CATALOG.map((g) => g.asset));
    expect(assets.size).toBe(10);

    // Fastest possible upgraded Car speed
    const maxGear = getGearModifiers({ gear: { engine: GEAR_MAX_TIER, tires: 0, armor: 0, cateringBag: 0 } });
    const prog = createProgressionState(1);
    prog.perks.carSpeed = PERK_MAX_LEVEL;
    const maxCarSpeed = applyCarSpeedPerk(applyCarGear(CAR_VARIANTS.fast, maxGear), getPerkModifiers(prog)).maxSpeed;

    for (const gun of GUN_CATALOG) {
      expect(gun.asset).toMatch(/^blaster-[a-r]$/);
      expect(gun.speed).toBeGreaterThanOrEqual(55);
      expect(gun.speed).toBeLessThanOrEqual(110);
      expect(gun.speed).toBeGreaterThan(maxCarSpeed);
      expect(gun.range).toBeGreaterThanOrEqual(25);
      expect(gun.range).toBeLessThanOrEqual(130);
      expect(gun.cooldown).toBeGreaterThan(0);
      expect(gun.damage).toBeGreaterThan(0);
      expect(typeof gun.description).toBe('string');
      expect(gun.description.length).toBeGreaterThan(0);
    }

    expect(DEFAULT_GUN_ID).toBe('dart');
    expect(getGunById('sniper')?.name).toBe('Sniper');
    expect(getGunById('splash')?.splashRadius).toBeGreaterThan(0);
    expect(getGunById('unknown-id')).toBeNull();
    expect(resolveGunId({ gunId: 'chaingun' })).toBe('chaingun');
    expect(resolveGunId({ gunIndex: 3 })).toBe('heavy');
    expect(resolveGunId({ gunId: 'bogus' })).toBe('dart');
  });

  it('supports distinct firing mechanics: Burst Rifle, Twin-Shot, Sniper, and Chaingun', () => {
    // Burst Rifle: 1 trigger pull emits 1 immediate shot and 2 follow-up burst rounds
    const burstGun = getGunById('burst');
    const gBurst = createGunState();
    const b1 = tryFireVolleyOnSphere(gBurst, NORTH, FORWARD, burstGun);
    expect(b1).toHaveLength(1);
    expect(gBurst.burstRemaining).toBe(2);
    // Stepping less than burstInterval emits nothing yet
    stepGun(gBurst, burstGun.burstInterval * 0.5);
    expect(stepGunBurstOnSphere(gBurst, NORTH, FORWARD, burstGun)).toHaveLength(0);
    // Stepping past burstInterval emits round 2, then round 3
    stepGun(gBurst, burstGun.burstInterval);
    const b2 = stepGunBurstOnSphere(gBurst, NORTH, FORWARD, burstGun);
    expect(b2).toHaveLength(1);
    expect(gBurst.burstRemaining).toBe(1);
    stepGun(gBurst, burstGun.burstInterval);
    const b3 = stepGunBurstOnSphere(gBurst, NORTH, FORWARD, burstGun);
    expect(b3).toHaveLength(1);
    expect(gBurst.burstRemaining).toBe(0);
    // No 4th round
    stepGun(gBurst, burstGun.burstInterval);
    expect(stepGunBurstOnSphere(gBurst, NORTH, FORWARD, burstGun)).toHaveLength(0);

    // Twin-Shot: 2 parallel shots offset laterally left and right from the center
    const twinGun = getGunById('twin');
    const gTwin = createGunState();
    const twinShots = tryFireVolleyOnSphere(gTwin, NORTH, FORWARD, twinGun);
    expect(twinShots).toHaveLength(2);
    expect(greatCircleDistance(twinShots[0].pos, twinShots[1].pos, PLANET_RADIUS)).toBeCloseTo(
      twinGun.lateralOffset,
      2,
    );

    // Sniper: 110 m/s speed, 110 m range, piercing >= 2
    const sniperGun = getGunById('sniper');
    const gSniper = createGunState();
    const sniperShots = tryFireVolleyOnSphere(gSniper, NORTH, FORWARD, sniperGun);
    expect(sniperShots).toHaveLength(1);
    expect(sniperShots[0].speed).toBe(110);
    expect(sniperShots[0].remainingRange).toBe(110);
    expect(sniperShots[0].pierceLeft).toBeGreaterThanOrEqual(2);

    // Chaingun: ultra-low cooldown (< 0.08s) with rotary jitter across consecutive shots
    const chainGun = getGunById('chaingun');
    const gChain = createGunState();
    const c1 = tryFireVolleyOnSphere(gChain, NORTH, FORWARD, chainGun);
    stepGun(gChain, chainGun.cooldown);
    const c2 = tryFireVolleyOnSphere(gChain, NORTH, FORWARD, chainGun);
    expect(c1).toHaveLength(1);
    expect(c2).toHaveLength(1);
    expect(Math.abs(c1[0].dir.x - c2[0].dir.x)).toBeGreaterThan(0.005);
  });

  it('Splash Launcher deals Zombie-only AoE blast damage without ever hurting player Hearts or Car health', () => {
    const splashGun = getGunById('splash');
    const gSplash = createGunState();
    const shots = tryFireVolleyOnSphere(gSplash, NORTH, FORWARD, splashGun);
    expect(shots).toHaveLength(1);
    expect(shots[0].splashRadius).toBe(splashGun.splashRadius);
    expect(shots[0].splashDamage).toBe(splashGun.splashDamage);

    // Primary Zombie 2 m ahead, two nearby Zombies within splashRadius (5.5 m), one far Zombie at 10 m
    const zDirect = { id: 'z-direct', pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 2.0 }, PLANET_RADIUS) };
    const zNearA = { id: 'z-near-a', pos: moveOnSphere(NORTH, { x: 3.0, y: 0, z: 2.0 }, PLANET_RADIUS) };
    const zNearB = { id: 'z-near-b', pos: moveOnSphere(NORTH, { x: -2.0, y: 0, z: 4.5 }, PLANET_RADIUS) };
    const zFar = { id: 'z-far', pos: moveOnSphere(NORTH, { x: 0, y: 0, z: 12.0 }, PLANET_RADIUS) };
    // Player and Car standing right inside the blast radius (point-blank self-blast check)
    const playerEntity = { id: 'player', isPlayer: true, pos: NORTH, hearts: 5 };
    const carEntity = { id: 'car', isCar: true, pos: moveOnSphere(NORTH, { x: 1.0, y: 0, z: 1.0 }, PLANET_RADIUS), health: 100 };

    stepProjectilesOnSphere(shots, 0.1, PLANET_RADIUS);
    const result = detectHitsOnSphere(
      shots,
      [zDirect, zNearA, zNearB, zFar, playerEntity, carEntity],
      undefined,
      PLANET_RADIUS,
    );

    expect(result.hits.map((z) => z.id)).toEqual(['z-direct']);
    expect(result.remaining).toHaveLength(0);
    expect(result.explosions).toHaveLength(1);
    expect(result.explosions[0].radius).toBe(splashGun.splashRadius);

    // Splash damages nearby Zombies only, never zFar, never player, never Car
    const splashIds = result.splashHits.map((h) => h.target.id).sort();
    expect(splashIds).toEqual(['z-near-a', 'z-near-b']);
    expect(result.splashHits.every((h) => h.damage === splashGun.splashDamage)).toBe(true);
    expect(playerEntity.hearts).toBe(5);
    expect(carEntity.health).toBe(100);
  });
});

describe('gunId Shop state and seeded Town Gun Shop stock (ticket #81)', () => {
  it('tracks equipped Gun by string gunId and stocks 2-3 deterministically seeded Guns per Town excluding equipped', () => {
    const shop = createShopState();
    expect(shop.gunId).toBe('dart');
    expect(getEquippedGun(shop).id).toBe('dart');
    expect(formatGunHud(shop)).toEqual({ id: 'dart', name: 'Dart', label: 'GUN', text: 'Dart' });

    // Deterministic across repeated calls for the same (townId, seed)
    const stockA1 = getTownGunStock('town-0', 42, 'dart');
    const stockA2 = getTownGunStock('town-0', 42, 'dart');
    expect(stockA1.map((g) => g.id)).toEqual(stockA2.map((g) => g.id));

    // Every Town stocks 2 or 3 distinct paid Guns, sorted by price, never including equipped Gun
    const distinctStockSignatures = new Set();
    for (let i = 0; i < 10; i++) {
      const stock = getTownGunStock(`town-${i}`, 42, 'dart');
      expect(stock.length).toBeGreaterThanOrEqual(2);
      expect(stock.length).toBeLessThanOrEqual(3);
      expect(new Set(stock.map((g) => g.id)).size).toBe(stock.length);
      for (let j = 0; j < stock.length; j++) {
        expect(stock[j].id).not.toBe('dart');
        expect(stock[j].price).toBeGreaterThan(0);
        if (j > 0) expect(stock[j].price).toBeGreaterThanOrEqual(stock[j - 1].price);
      }
      distinctStockSignatures.add(stock.map((g) => g.id).join(','));
    }
    // Different Towns offer varied stock
    expect(distinctStockSignatures.size).toBeGreaterThan(1);

    // Excluding currently equipped Gun filters it out of stock
    const firstOfferedId = stockA1[0].id;
    const filteredStock = getTownGunStock('town-0', 42, firstOfferedId);
    expect(filteredStock.some((g) => g.id === firstOfferedId)).toBe(false);
    expect(filteredStock.length).toBeGreaterThanOrEqual(2);
    expect(filteredStock.length).toBeLessThanOrEqual(3);
  });

  it('offers 2-3 seeded Guns alongside 4 Gear slots and buys stocked Guns by gunId', () => {
    const shop = createShopState();
    shop.activeShop = { key: 'town-2:gun-shop:0', townId: 'town-2', kind: 'gun-shop' };
    const wallet = { cash: 5000 };

    const offers = getShopOffers(shop, wallet.cash, { seed: 777 });
    const gunOffers = offers.filter((o) => o.kind === 'gun');
    const gearOffers = offers.filter((o) => o.kind === 'gear');
    expect(gunOffers.length).toBeGreaterThanOrEqual(2);
    expect(gunOffers.length).toBeLessThanOrEqual(3);
    expect(gearOffers.map((o) => o.id)).toEqual(['engine', 'tires', 'armor', 'cateringBag']);

    // Buying an unstocked Gun at this Town is rejected
    const stockedIds = new Set(gunOffers.map((o) => o.id));
    const unstocked = GUN_CATALOG.find((g) => g.id !== 'dart' && !stockedIds.has(g.id));
    expect(buyShopOffer(shop, wallet, `gun:${unstocked.id}`, { seed: 777 })).toEqual({
      bought: false,
      reason: 'unavailable',
    });

    // Buying a stocked Gun deducts Cash, updates shop.gunId + HUD, and removes it from future offers
    const target = gunOffers[0];
    const res = buyShopOffer(shop, wallet, target.key, { seed: 777 });
    expect(res).toMatchObject({ bought: true, kind: 'gun', id: target.id, price: target.price });
    expect(wallet.cash).toBe(5000 - target.price);
    expect(shop.gunId).toBe(target.id);
    expect(getEquippedGun(shop).id).toBe(target.id);
    expect(formatGunHud(shop).text).toBe(target.name);

    // Buying the already-equipped Gun is rejected
    expect(buyShopOffer(shop, wallet, target.key, { seed: 777 })).toEqual({
      bought: false,
      reason: 'already-equipped',
    });

    // Subsequent offers exclude the newly equipped Gun
    const nextOffers = getShopOffers(shop, wallet.cash, { seed: 777 });
    expect(nextOffers.some((o) => o.key === target.key)).toBe(false);
  });

  it('keeps remaining Town Gun stock stable without reshuffling when buying or swapping Guns', () => {
    for (let t = 0; t < 6; t++) {
      const townId = `town-${t}`;
      const baseStock = getTownGunStock(townId, 2026, DEFAULT_GUN_ID);
      const baseIds = baseStock.map((g) => g.id);

      // Buying/equipping one stocked Gun keeps all other initially stocked Guns in the Town's stock.
      const boughtId = baseIds[0];
      const afterBuyIds = getTownGunStock(townId, 2026, boughtId).map((g) => g.id);
      expect(afterBuyIds).not.toContain(boughtId);
      for (const remainingId of baseIds.slice(1)) {
        expect(afterBuyIds).toContain(remainingId);
      }

      // Equipping a Gun that is NOT in this Town's stock leaves the Town's stock identical.
      const unstocked = GUN_CATALOG.find((g) => g.price > 0 && !baseIds.includes(g.id));
      expect(getTownGunStock(townId, 2026, unstocked.id).map((g) => g.id)).toEqual(baseIds);
    }
  });

  it('cancels remaining burst rounds when resetGunBurst is called mid-burst on Gun change', () => {
    const burstGun = getGunById('burst');
    const gun = createGunState();
    const first = tryFireVolleyOnSphere(gun, NORTH, FORWARD, {
      cooldown: burstGun.cooldown,
      burstCount: burstGun.burstCount,
      burstInterval: burstGun.burstInterval,
      speed: burstGun.speed,
      range: burstGun.range,
      damage: burstGun.damage,
      planetRadius: PLANET_RADIUS,
    });
    expect(first.length).toBe(1);
    expect(gun.burstRemaining).toBe(2);

    // Swap Guns mid-burst: pending burst rounds are cancelled.
    resetGunBurst(gun);
    expect(gun.burstRemaining).toBe(0);
    expect(gun.burstTimer).toBe(0);

    for (let i = 0; i < 10; i++) {
      stepGun(gun, 0.02);
      const followUp = stepGunBurstOnSphere(gun, NORTH, FORWARD, {
        speed: burstGun.speed,
        range: burstGun.range,
        damage: burstGun.damage,
        planetRadius: PLANET_RADIUS,
      });
      expect(followUp.length).toBe(0);
    }
  });
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Checkpoint gunId round-trip and legacy gunIndex migration (ticket #81)', () => {
  it('saves and loads shop.gunId across checkpoint round-trip', () => {
    const storage = createMemoryStorage();
    const snap = createCheckpointSnapshot({
      seed: 101,
      runTime: 30,
      driving: true,
      player: { pos: NORTH, forward: FORWARD, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: NORTH, forward: FORWARD, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 1, completedCount: 0, cash: 500, stars: 1, xp: 20, current: null },
      shop: {
        gunId: 'splash',
        gear: { engine: 2, tires: 1, armor: 0, cateringBag: 1 },
      },
    });
    expect(snap.shop.gunId).toBe('splash');
    expect(snap.shop.gunIndex).toBeUndefined();

    expect(saveCheckpoint(snap, storage)).toBe(true);
    const loaded = loadCheckpoint(storage);
    expect(loaded.shop.gunId).toBe('splash');
    expect(loaded.shop.gear.engine).toBe(2);
  });

  it('migrates legacy checkpoints with numeric gunIndex (0..3) to string gunId on load', () => {
    const cases = [
      [0, 'dart'],
      [1, 'repeater'],
      [2, 'scatter'],
      [3, 'heavy'],
      [99, 'heavy'],
    ];
    for (const [legacyIndex, expectedId] of cases) {
      const storage = createMemoryStorage();
      const legacyPayload = {
        version: 1,
        seed: 55,
        runTime: 12,
        driving: true,
        player: { pos: NORTH, forward: FORWARD, hearts: 5, maxHearts: 5 },
        car: { id: 'starter', pos: NORTH, forward: FORWARD, health: 100, maxHealth: 100, wrecked: false },
        delivery: { sequence: 1, completedCount: 0, cash: 0, stars: 0, xp: 0, current: null },
        shop: {
          gunIndex: legacyIndex,
          gear: { engine: 1, tires: 0, armor: 0, cateringBag: 0 },
        },
      };
      storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(legacyPayload));
      const loaded = loadCheckpoint(storage);
      expect(loaded).not.toBeNull();
      expect(loaded.shop.gunId).toBe(expectedId);
    }
  });
});
