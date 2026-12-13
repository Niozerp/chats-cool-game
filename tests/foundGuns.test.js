import { describe, it, expect } from 'vitest';
import { createPlanet } from '../src/game/planet.js';
import { getCachedPlanet } from './helpers/planetFixture.js';
import { greatCircleDistance, moveOnSphere, PLANET_RADIUS } from '../src/game/sphere.js';
import { isOnRoad, TOWN_COUNT, ROAD_WIDTH, distanceToRoadSegment } from '../src/game/planetGenerator.js';
import { overlapsYardFootprint } from '../src/game/yard.js';
import { GUN_CATALOG, DEFAULT_GUN_ID, getGunById, createShopState, getEquippedGun } from '../src/game/shop.js';
import {
  FOUND_GUN_FOOT_RADIUS,
  FOUND_GUN_CAR_RADIUS,
  FOUND_GUN_STOP_SPEED,
  createFoundGunsState,
  findNearbyFoundGun,
  swapFoundGun,
  formatFoundGunPrompt,
  resolveFoundGunAction,
  serializeFoundGunOverrides,
} from '../src/game/foundGuns.js';
import {
  CHECKPOINT_STORAGE_KEY,
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
} from '../src/game/checkpoint.js';

describe('Found Guns Planet placement (ticket #83)', () => {
  it('deterministically places 12 to 16 Found Guns per Planet (1 per Town + 4 to 6 at countryside landmarks)', () => {
    const seeds = [1, 42, 1337, 9001, 20261211];
    for (const seed of seeds) {
      const p1 = createPlanet({ seed });
      const p2 = createPlanet({ seed });
      const fg1 = p1.layout.foundGuns;
      const fg2 = p2.layout.foundGuns;

      expect(Array.isArray(fg1)).toBe(true);
      expect(fg1).toEqual(fg2);
      expect(fg1.length).toBeGreaterThanOrEqual(12);
      expect(fg1.length).toBeLessThanOrEqual(16);

      const townGuns = fg1.filter((g) => g.location === 'town');
      const landmarkGuns = fg1.filter((g) => g.location === 'landmark');
      expect(townGuns.length).toBe(TOWN_COUNT);
      expect(landmarkGuns.length).toBeGreaterThanOrEqual(4);
      expect(landmarkGuns.length).toBeLessThanOrEqual(6);
      expect(townGuns.length + landmarkGuns.length).toBe(fg1.length);

      // Exactly 1 Found Gun per Town.
      const townIds = new Set(townGuns.map((g) => g.townId));
      expect(townIds.size).toBe(TOWN_COUNT);

      // Guaranteed variety: every Found Gun is a valid non-starter catalog Gun,
      // and all 9 non-starter Guns appear across the 14-16 placements.
      const paidGunCount = GUN_CATALOG.filter((g) => g.id !== DEFAULT_GUN_ID).length;
      const distinctGunIds = new Set();
      const spotIds = new Set();
      for (const fg of fg1) {
        expect(spotIds.has(fg.id)).toBe(false);
        spotIds.add(fg.id);
        expect(fg.gunId).not.toBe(DEFAULT_GUN_ID);
        expect(getGunById(fg.gunId)).not.toBeNull();
        expect(typeof fg.pedestalAsset).toBe('string');
        distinctGunIds.add(fg.gunId);
      }
      expect(distinctGunIds.size).toBe(paidGunCount);
    }
  }, 15000);

  it('places every Found Gun clear of Roads, Yard gates, and Found Cars', () => {
    const planet = getCachedPlanet(4242);
    const { layout, radius } = planet;

    for (const fg of layout.foundGuns) {
      expect(isOnRoad(layout, fg.pos, radius)).toBe(false);
      for (const road of layout.roads) {
        expect(distanceToRoadSegment(fg.pos, road.startPos, road.endPos, radius)).toBeGreaterThan(ROAD_WIDTH * 0.5 + 1.5);
      }
      for (const cust of layout.customers) {
        expect(overlapsYardFootprint(cust, fg.pos, 1.0, radius)).toBe(false);
        expect(greatCircleDistance(fg.pos, cust.gatePos, radius)).toBeGreaterThanOrEqual(6.0);
      }
      for (const fc of layout.foundCars) {
        expect(greatCircleDistance(fg.pos, fc.pos, radius)).toBeGreaterThanOrEqual(6.0);
      }
      expect(greatCircleDistance(fg.pos, layout.hqStart.pos, radius)).toBeGreaterThanOrEqual(6.0);
    }
  });
});

describe('Found Guns proximity detection (ticket #83)', () => {
  const spotPos = { x: 0, y: 1, z: 0 };
  const farSpotPos = moveOnSphere(spotPos, { x: 2.5, y: 0, z: 0 }, PLANET_RADIUS);
  const layoutSpots = [
    {
      id: 'found-gun-0',
      gunId: 'sniper',
      initialGunId: 'sniper',
      pedestalAsset: 'crate-medium',
      location: 'town',
      townId: 'town-0',
      pos: spotPos,
      forward: { x: 0, y: 0, z: 1 },
    },
    {
      id: 'found-gun-1',
      gunId: 'scatter',
      initialGunId: 'scatter',
      pedestalAsset: 'crate-medium',
      location: 'town',
      townId: 'town-1',
      pos: farSpotPos,
      forward: { x: 0, y: 0, z: 1 },
    },
  ];

  it('detects the nearest Found Gun On foot within foot radius and ignores spots out of range', () => {
    const state = createFoundGunsState(layoutSpots);
    const nearPos = moveOnSphere(spotPos, { x: 0, y: 0, z: FOUND_GUN_FOOT_RADIUS - 0.5 }, PLANET_RADIUS);
    const hit = findNearbyFoundGun(state, { driving: false, player: { pos: nearPos }, car: null });
    expect(hit).not.toBeNull();
    expect(hit.spot.id).toBe('found-gun-0');
    expect(hit.gun.id).toBe('sniper');
    expect(hit.canSwap).toBe(true);

    const outPos = moveOnSphere(spotPos, { x: 0, y: 0, z: FOUND_GUN_FOOT_RADIUS + 2.0 }, PLANET_RADIUS);
    expect(findNearbyFoundGun(state, { driving: false, player: { pos: outPos }, car: null })).toBeNull();
  });

  it('detects a Found Gun when stopped in a Car, but not when moving or wrecked', () => {
    const state = createFoundGunsState(layoutSpots);
    const besidePos = moveOnSphere(spotPos, { x: 0, y: 0, z: FOUND_GUN_CAR_RADIUS - 0.5 }, PLANET_RADIUS);

    const stoppedCar = { pos: besidePos, vf: FOUND_GUN_STOP_SPEED * 0.5, vl: 0, wrecked: false };
    const hit = findNearbyFoundGun(state, { driving: true, player: null, car: stoppedCar });
    expect(hit).not.toBeNull();
    expect(hit.spot.id).toBe('found-gun-0');
    expect(hit.canSwap).toBe(true);

    const movingCar = { pos: besidePos, vf: FOUND_GUN_STOP_SPEED + 2.0, vl: 0, wrecked: false };
    expect(findNearbyFoundGun(state, { driving: true, player: null, car: movingCar })).toBeNull();

    const wreckedCar = { pos: besidePos, vf: 0, vl: 0, wrecked: true };
    expect(findNearbyFoundGun(state, { driving: true, player: null, car: wreckedCar })).toBeNull();
  });
});

describe('Found Guns swap-in-place (ticket #83)', () => {
  it('swaps the Found Gun with the equipped Gun, leaves the previous Gun behind, and allows swapping back', () => {
    const shopState = createShopState(42);
    expect(getEquippedGun(shopState).id).toBe('dart');

    const spots = createFoundGunsState([
      {
        id: 'found-gun-0',
        gunId: 'chaingun',
        initialGunId: 'chaingun',
        pedestalAsset: 'crate-medium',
        location: 'town',
        townId: 'town-0',
        pos: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
      },
    ]);

    const first = swapFoundGun(spots, shopState, 'found-gun-0');
    expect(first.swapped).toBe(true);
    expect(first.equippedGun.id).toBe('chaingun');
    expect(first.leftGun.id).toBe('dart');
    expect(getEquippedGun(shopState).id).toBe('chaingun');
    expect(spots[0].gunId).toBe('dart');

    // Swapping again restores the original Dart and puts Chaingun back on the pedestal.
    const second = swapFoundGun(spots, shopState, 'found-gun-0');
    expect(second.swapped).toBe(true);
    expect(second.equippedGun.id).toBe('dart');
    expect(second.leftGun.id).toBe('chaingun');
    expect(getEquippedGun(shopState).id).toBe('dart');
    expect(spots[0].gunId).toBe('chaingun');
  });

  it('rejects unknown spots and identical guns cleanly', () => {
    const shopState = createShopState(42);
    shopState.gunId = 'sniper';
    const spots = createFoundGunsState([
      {
        id: 'found-gun-0',
        gunId: 'sniper',
        initialGunId: 'sniper',
        pos: { x: 0, y: 1, z: 0 },
      },
    ]);

    expect(swapFoundGun(spots, shopState, 'missing-spot')).toEqual({
      swapped: false,
      reason: 'not-found',
    });
    expect(swapFoundGun(spots, shopState, 'found-gun-0')).toEqual({
      swapped: false,
      reason: 'same-gun',
    });
  });
});

describe('Found Guns HUD prompt formatting (ticket #83)', () => {
  it('formats concise name and trait for Touch and Desktop, and hides when already equipped', () => {
    const shopState = createShopState(42);
    const spots = createFoundGunsState([
      {
        id: 'found-gun-0',
        gunId: 'splash',
        initialGunId: 'splash',
        pos: { x: 0, y: 1, z: 0 },
      },
    ]);
    const nearby = findNearbyFoundGun(spots, { driving: false, player: { pos: { x: 0, y: 1, z: 0 } } });

    const touchPrompt = formatFoundGunPrompt(nearby, shopState, { backend: 'touch' });
    expect(touchPrompt).not.toBeNull();
    expect(touchPrompt.name).toBe('Splash Launcher');
    expect(touchPrompt.trait).toBe('Zombie-only blast');
    expect(touchPrompt.equippedName).toBe('Dart');
    expect(touchPrompt.text).toContain('Splash Launcher');
    expect(touchPrompt.text).toContain('Zombie-only blast');
    expect(touchPrompt.text).not.toContain('[E]');

    const desktopPrompt = formatFoundGunPrompt(nearby, shopState, { backend: 'desktop' });
    expect(desktopPrompt.text).toContain('Splash Launcher');
    expect(desktopPrompt.text).toContain('Zombie-only blast');
    expect(desktopPrompt.text).toContain('[E]');

    // When the player already has the same Gun equipped, prompt is hidden.
    shopState.gunId = 'splash';
    expect(formatFoundGunPrompt(nearby, shopState, { backend: 'touch' })).toBeNull();
    expect(formatFoundGunPrompt(null, shopState)).toBeNull();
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

describe('Found Guns checkpoint persistence (ticket #83)', () => {
  it('saves and restores equipped gunId and swapped Found Gun spots without altering untouched spots', () => {
    const storage = createMemoryStorage();
    const seed = 7777;
    const planet = getCachedPlanet(seed);
    const shopState = createShopState(seed);
    const spots = createFoundGunsState(planet.layout.foundGuns);

    const firstSpot = spots[0];
    const secondSpot = spots[1];
    const firstOriginal = firstSpot.gunId;
    const secondOriginal = secondSpot.gunId;
    const untouchedSpot = spots[2];
    const untouchedOriginal = untouchedSpot.gunId;

    // Swap at spot 0 (Dart -> firstOriginal), then swap at spot 1 (firstOriginal -> secondOriginal).
    expect(swapFoundGun(spots, shopState, firstSpot.id).swapped).toBe(true);
    expect(swapFoundGun(spots, shopState, secondSpot.id).swapped).toBe(true);
    expect(shopState.gunId).toBe(secondOriginal);

    const overrides = serializeFoundGunOverrides(spots);
    expect(overrides).toEqual({
      [firstSpot.id]: 'dart',
      [secondSpot.id]: firstOriginal,
    });

    const snap = createCheckpointSnapshot({
      seed,
      runTime: 65,
      driving: true,
      player: { pos: { ...planet.playerSpawn.pos }, forward: { ...planet.playerSpawn.forward }, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: { ...planet.carSpawn.pos }, forward: { ...planet.carSpawn.forward }, health: 90, maxHealth: 100, wrecked: false },
      delivery: { sequence: 2, completedCount: 1, cash: 200, stars: 2, xp: 50, current: null },
      shop: shopState,
      foundGuns: spots,
    });

    expect(saveCheckpoint(snap, storage)).toBe(true);
    const loaded = loadCheckpoint(storage);
    expect(loaded).not.toBeNull();
    expect(loaded.shop.gunId).toBe(secondOriginal);
    expect(loaded.foundGunOverrides).toEqual({
      [firstSpot.id]: 'dart',
      [secondSpot.id]: firstOriginal,
    });

    // Reconstruct Planet + Found Guns from checkpoint.
    const reloadedPlanet = getCachedPlanet(loaded.seed);
    const restoredSpots = createFoundGunsState(reloadedPlanet.layout.foundGuns, loaded.foundGunOverrides);
    expect(restoredSpots.find((s) => s.id === firstSpot.id).gunId).toBe('dart');
    expect(restoredSpots.find((s) => s.id === secondSpot.id).gunId).toBe(firstOriginal);
    expect(restoredSpots.find((s) => s.id === untouchedSpot.id).gunId).toBe(untouchedOriginal);
  });

  it('sanitizes invalid foundGunOverrides and remains backward-compatible with legacy checkpoints', () => {
    const storage = createMemoryStorage();
    const baseSnap = createCheckpointSnapshot({
      seed: 123,
      runTime: 10,
      driving: true,
      player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 1, completedCount: 0, cash: 0, stars: 0, xp: 0, current: null },
    });
    // Legacy checkpoint without foundGunOverrides
    const legacy = { ...baseSnap };
    delete legacy.foundGunOverrides;
    storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(legacy));
    const loadedLegacy = loadCheckpoint(storage);
    expect(loadedLegacy.foundGunOverrides).toEqual({});

    // Checkpoint with mixed valid and invalid overrides
    storage.setItem(
      CHECKPOINT_STORAGE_KEY,
      JSON.stringify({
        ...baseSnap,
        foundGunOverrides: {
          'found-gun-0': 'sniper',
          'found-gun-1': 'not-a-real-gun',
          'found-gun-2': 42,
        },
      }),
    );
    const loadedSanitized = loadCheckpoint(storage);
    expect(loadedSanitized.foundGunOverrides).toEqual({ 'found-gun-0': 'sniper' });
  });
});

describe('Found Guns breakable clearance and Car exit decision (spec #76 review)', () => {
  it('guarantees zero overlap between layout.foundGuns and layout.breakableProps across seeds', () => {
    const seeds = [1, 42, 1337, 9001, 20261211];
    for (const seed of seeds) {
      const planet = getCachedPlanet(seed);
      const { foundGuns, breakableProps } = planet.layout;
      expect(foundGuns.length).toBeGreaterThanOrEqual(12);
      expect(breakableProps.length).toBeGreaterThan(0);
      for (const fg of foundGuns) {
        for (const bp of breakableProps) {
          const dist = greatCircleDistance(fg.pos, bp.pos, planet.radius);
          expect(dist).toBeGreaterThanOrEqual((bp.radius ?? 0.75) + 2.5 - 1e-6);
        }
      }
    }
  });

  it('allows exiting a Car on the second Action press beside a Found Gun without trapping the player', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const shopState = createShopState(42);
    const spots = createFoundGunsState([
      { id: 'fg-1', gunId: 'sniper', initialGunId: 'sniper', pos: origin },
    ]);
    const car = { pos: origin, vf: 0, vl: 0, wrecked: false };
    const nearby = findNearbyFoundGun(spots, { driving: true, car });

    // 1) First Action press while stopped in a Car beside a Found Gun -> Swap.
    const first = resolveFoundGunAction({
      driving: true,
      nearbyFoundGun: nearby,
      shopState,
      lastDrivingSwapSpotId: null,
      backend: 'touch',
    });
    expect(first.action).toBe('swap');
    expect(first.label).toBe('Swap');
    expect(first.prompt).not.toBeNull();

    // Perform the swap and record the spot swapped while driving.
    expect(swapFoundGun(spots, shopState, 'fg-1').swapped).toBe(true);
    const lastDrivingSwapSpotId = 'fg-1';

    // 2) Still stopped in the Car at the same spot -> Action becomes Exit, prompt hidden.
    const nearbyAfterSwap = findNearbyFoundGun(spots, { driving: true, car });
    const second = resolveFoundGunAction({
      driving: true,
      nearbyFoundGun: nearbyAfterSwap,
      shopState,
      lastDrivingSwapSpotId,
      backend: 'touch',
    });
    expect(second.action).toBe('exit');
    expect(second.label).toBe('Exit');
    expect(second.prompt).toBeNull();
    expect(second.nextLastDrivingSwapSpotId).toBe('fg-1');

    // 3) Once the player exits the Car (On foot), they can swap back freely.
    const onFootNearby = findNearbyFoundGun(spots, { driving: false, player: { pos: origin } });
    const onFoot = resolveFoundGunAction({
      driving: false,
      nearbyFoundGun: onFootNearby,
      shopState,
      nearEnterableCar: true,
      lastDrivingSwapSpotId: null,
      backend: 'touch',
    });
    expect(onFoot.action).toBe('swap');
    expect(onFoot.label).toBe('Swap');
    expect(onFoot.prompt?.gunId).toBe('dart');

    // 4) Driving out of range of the swapped Found Gun clears the driving swap lock.
    const movedAway = resolveFoundGunAction({
      driving: true,
      nearbyFoundGun: null,
      shopState,
      lastDrivingSwapSpotId,
      backend: 'touch',
    });
    expect(movedAway.action).toBe('exit');
    expect(movedAway.nextLastDrivingSwapSpotId).toBeNull();
  });
});
