import { describe, it, expect } from 'vitest';
import { createPlanet } from '../src/game/planet.js';
import { createDeliveryState, stepDelivery } from '../src/game/delivery.js';
import { createMenuState, resumeRun } from '../src/ui/menus.js';
import {
  CHECKPOINT_STORAGE_KEY,
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
  hasCheckpoint,
  clearCheckpoint,
  shouldSaveCheckpointForDeliveryEvent,
  restoreCarFromCheckpoint,
  restoreDeliveryFromCheckpoint,
} from '../src/game/checkpoint.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('checkpoint save and load', () => {
  it('saves and loads Planet Seed, player, Car, money, and clock', () => {
    const storage = createMemoryStorage();
    expect(hasCheckpoint(storage)).toBe(false);
    expect(loadCheckpoint(storage)).toBeNull();

    const snapshot = createCheckpointSnapshot({
      seed: 123456,
      runTime: 42.5,
      killedCount: 7,
      runDistanceDriven: 1450,
      runCashEarned: 320,
      driving: true,
      player: {
        pos: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
        hearts: 5,
        maxHearts: 5,
      },
      car: {
        id: 'starter',
        pos: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
        health: 85,
        maxHealth: 100,
        wrecked: false,
      },
      delivery: {
        sequence: 2,
        completedCount: 1,
        cash: 140,
        stars: 3,
        xp: 75,
        current: {
          id: 2,
          phase: 'pickup',
          food: { id: 'pizza', name: 'Hot Pizza', asset: 'pizza-box' },
          restaurant: { id: 'rest-1', townId: 'town-1' },
          customer: { id: 'cust-4' },
          distance: 1200,
          tip: 0.15,
          freshness: 1,
          freshnessDuration: 360,
          dropoffElapsed: 0,
        },
      },
      progression: {
        level: 2,
        xp: 25,
        totalXp: 125,
        xpToNext: 200,
        pendingLevels: 0,
        perks: { gunDamage: 1 },
      },
      shop: {
        gunId: 'repeater',
        gear: { engine: 1, tires: 0, armor: 0, cateringBag: 0 },
      },
    });

    expect(saveCheckpoint(snapshot, storage)).toBe(true);
    expect(hasCheckpoint(storage)).toBe(true);

    const loaded = loadCheckpoint(storage);
    expect(loaded.seed).toBe(123456);
    expect(loaded.runTime).toBe(42.5);
    expect(loaded.killedCount).toBe(7);
    expect(loaded.runDistanceDriven).toBe(1450);
    expect(loaded.runCashEarned).toBe(320);
    expect(loaded.driving).toBe(true);
    expect(loaded.player.hearts).toBe(5);
    expect(loaded.car.health).toBe(85);
    expect(loaded.delivery.cash).toBe(140);
    expect(loaded.delivery.stars).toBe(3);
    expect(loaded.delivery.sequence).toBe(2);
    expect(loaded.progression.level).toBe(2);
    expect(loaded.shop.gunId).toBe('repeater');

    clearCheckpoint(storage);
    expect(hasCheckpoint(storage)).toBe(false);
    expect(loadCheckpoint(storage)).toBeNull();
  });

  it('treats corrupt or incompatible storage payloads as no checkpoint', () => {
    const storage = createMemoryStorage();
    storage.setItem(CHECKPOINT_STORAGE_KEY, '{not-json');
    expect(hasCheckpoint(storage)).toBe(false);
    expect(loadCheckpoint(storage)).toBeNull();

    storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify({ version: 999, seed: 1 }));
    expect(hasCheckpoint(storage)).toBe(false);
  });
});

describe('Delivery-start checkpoint and mid-Delivery rewind', () => {
  it('saves only at Delivery start (completed -> next Delivery), never on pickup or mid-Delivery ticks', () => {
    expect(shouldSaveCheckpointForDeliveryEvent('completed')).toBe(true);
    expect(shouldSaveCheckpointForDeliveryEvent('pickup')).toBe(false);
    expect(shouldSaveCheckpointForDeliveryEvent(null)).toBe(false);
    expect(shouldSaveCheckpointForDeliveryEvent(undefined)).toBe(false);
  });

  it('rewinds mid-Delivery progress to the start of that Delivery and advances checkpoint on completion', () => {
    const storage = createMemoryStorage();
    const seed = 9001;
    const planet = createPlanet({ seed });
    const delivery = createDeliveryState(planet.layout, seed);
    const startPlayer = { pos: { ...planet.playerSpawn.pos }, forward: { ...planet.playerSpawn.forward }, hearts: 5, maxHearts: 5 };
    const startCar = { id: 'starter', pos: { ...planet.carSpawn.pos }, forward: { ...planet.carSpawn.forward }, health: 100, maxHealth: 100, wrecked: false };

    // Save at Delivery 1 start
    const d1Snap = createCheckpointSnapshot({
      seed,
      runTime: 0,
      driving: true,
      player: startPlayer,
      car: startCar,
      delivery,
    });
    saveCheckpoint(d1Snap, storage);

    // Mid-Delivery: pick up food, decay freshness, damage Car, advance clock, earn coin cash
    const pickupRes = stepDelivery(
      delivery,
      { driving: true, carPos: delivery.current.restaurant.pickupPos, playerPos: startPlayer.pos, dt: 0.1 },
      planet.layout,
    );
    expect(pickupRes.event).toBe('pickup');
    expect(shouldSaveCheckpointForDeliveryEvent(pickupRes.event)).toBe(false);

    stepDelivery(
      delivery,
      { driving: true, carPos: delivery.current.restaurant.pickupPos, playerPos: startPlayer.pos, dt: 30 },
      planet.layout,
    );
    expect(delivery.carryingFood).toBe(true);
    expect(delivery.current.freshness).toBeLessThan(1);

    // Simulate closing the tab mid-Delivery and resuming
    const rewound = loadCheckpoint(storage);
    const restoredDelivery = restoreDeliveryFromCheckpoint(rewound, planet.layout);
    expect(rewound.runTime).toBe(0);
    expect(rewound.car.health).toBe(100);
    expect(restoredDelivery.carryingFood).toBe(false);
    expect(restoredDelivery.current.phase).toBe('pickup');
    expect(restoredDelivery.current.freshness).toBe(1);
    expect(restoredDelivery.current.id).toBe(1);
    expect(restoredDelivery.current.restaurant.id).toBe(delivery.current.restaurant.id);
    expect(restoredDelivery.current.customer.id).toBe(delivery.current.customer.id);

    // Complete Delivery 1 -> Delivery 2 starts and saves a new checkpoint
    const dropRes = stepDelivery(
      delivery,
      { driving: false, carPos: delivery.current.customer.gatePos, playerPos: delivery.current.customer.doorPos, dt: 0.1 },
      planet.layout,
    );
    expect(dropRes.event).toBe('completed');
    expect(shouldSaveCheckpointForDeliveryEvent(dropRes.event)).toBe(true);

    const d2Snap = createCheckpointSnapshot({
      seed,
      runTime: 55,
      driving: false,
      player: { ...startPlayer, pos: { ...delivery.current.customer.doorPos }, hearts: 4 },
      car: { ...startCar, health: 72 },
      delivery,
    });
    saveCheckpoint(d2Snap, storage);

    const loadedD2 = loadCheckpoint(storage);
    const restoredD2 = restoreDeliveryFromCheckpoint(loadedD2, planet.layout);
    expect(loadedD2.runTime).toBe(55);
    expect(loadedD2.driving).toBe(false);
    expect(loadedD2.player.hearts).toBe(4);
    expect(loadedD2.car.health).toBe(72);
    expect(restoredD2.completedCount).toBe(1);
    expect(restoredD2.cash).toBe(delivery.cash);
    expect(restoredD2.stars).toBe(delivery.stars);
    expect(restoredD2.current.id).toBe(2);
    expect(restoredD2.current.phase).toBe('pickup');
  });
});

describe('title screen Resume Run gating', () => {
  it('offers Resume Run only when a checkpoint exists and transitions to playing', () => {
    const storage = createMemoryStorage();
    expect(hasCheckpoint(storage)).toBe(false);

    const snap = createCheckpointSnapshot({
      seed: 42,
      runTime: 10,
      driving: true,
      player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 1, completedCount: 0, cash: 0, stars: 0, xp: 0, current: null },
    });
    saveCheckpoint(snap, storage);
    expect(hasCheckpoint(storage)).toBe(true);

    const menu = createMenuState();
    expect(menu.screen).toBe('title');
    expect(resumeRun(menu).screen).toBe('playing');

    clearCheckpoint(storage);
    expect(hasCheckpoint(storage)).toBe(false);
  });

  it('restores a bought Garage Car by archetype when its id is not in cars', () => {
    const snap = createCheckpointSnapshot({
      seed: 42,
      runTime: 90,
      runDistanceDriven: 820,
      runCashEarned: 1950,
      driving: true,
      player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 5, maxHearts: 5 },
      car: {
        id: 'garage-car-heavy-1',
        archetype: 'heavy',
        pos: { x: 0, y: 0, z: 1 },
        forward: { x: 1, y: 0, z: 0 },
        health: 120,
        maxHealth: 180,
        wrecked: false,
      },
      delivery: { sequence: 3, completedCount: 2, cash: 450, stars: 4, xp: 100, current: null },
    });
    expect(snap.car.archetype).toBe('heavy');
    expect(snap.runDistanceDriven).toBe(820);
    expect(snap.runCashEarned).toBe(1950);

    const starter = { id: 'starter', archetype: null, pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, health: 100, maxHealth: 100, wrecked: false };
    const cars = [starter];
    const restored = restoreCarFromCheckpoint(snap, cars);
    expect(restored).not.toBe(starter);
    expect(restored.id).toBe('garage-car-heavy-1');
    expect(restored.archetype).toBe('heavy');
    expect(restored.stats.label).toBe('Heavy Hauler');
    expect(restored.health).toBe(120);
    expect(restored.maxHealth).toBe(180);
    expect(restored.pos).toEqual({ x: 0, y: 0, z: 1 });
    expect(cars).toHaveLength(2);
  });
});
