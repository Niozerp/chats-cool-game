import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createPlanet } from '../src/game/planet.js';
import { isOnRoad, RESTAURANT_PICKUP_RADIUS } from '../src/game/planetGenerator.js';
import {
  DELIVERY_MIN_DISTANCE,
  DELIVERY_MAX_DISTANCE,
  DELIVERY_FOODS,
  FRESHNESS_MIN,
  TIP_MAX,
  freshnessDurationForDistance,
  calculateDeliveryPayout,
  isInPickupZone,
  createDeliveryState,
  stepDelivery,
  activeDeliveryTarget,
  deliveryHudText,
} from '../src/game/delivery.js';
import { createCarOnSphere, stepCarOnSphere } from '../src/game/carModel.js';
import { createPlayerOnSphere, stepPlayerOnSphere, WALK_SPEED } from '../src/game/player.js';
import { createGunState, tryFireOnSphere } from '../src/game/gun.js';
import { resolveCarYardCollision, resolvePlayerYardCollision } from '../src/game/yard.js';
import { PLANET_RADIUS, greatCircleDistance } from '../src/game/sphere.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'assets-src', 'asset-index.json'), 'utf8'));
const foodAssets = new Set(manifest['food-kit'].map((e) => e.name));

describe('Delivery loop and HQ start (ticket #47)', () => {
  it('starts a Run parked at HQ on the road outside the pickup zone and assigns the first Delivery immediately', () => {
    const planet = createPlanet({ seed: 4701 });
    const hq = planet.layout.towns[0];
    expect(hq.isHQ).toBe(true);
    expect(isOnRoad(planet.layout, planet.carSpawn.pos)).toBe(true);
    // Parked at HQ: close to HQ Restaurant, clear of its pickup zone.
    const distToHq = greatCircleDistance(planet.carSpawn.pos, hq.restaurant.pos, planet.radius);
    expect(distToHq).toBeGreaterThan(8);
    expect(distToHq).toBeLessThan(30);
    expect(isInPickupZone(planet.carSpawn.pos, hq.restaurant, planet.radius)).toBe(false);
    expect(hq.restaurant.pickupRadius).toBe(RESTAURANT_PICKUP_RADIUS);

    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    expect(state.current).not.toBeNull();
    expect(state.current.id).toBe(1);
    expect(state.current.phase).toBe('pickup');
    expect(state.carryingFood).toBe(false);
    expect(state.completedCount).toBe(0);
    expect(foodAssets.has(state.current.food.asset)).toBe(true);
  });

  it('keeps every assigned Delivery distance inside 0.5 to 2.5 km across seeds and sequential runs', () => {
    for (const food of DELIVERY_FOODS) {
      expect(foodAssets.has(food.asset)).toBe(true);
    }

    for (const seed of [1, 47, 1337, 98765]) {
      const planet = createPlanet({ seed });
      const state = createDeliveryState(planet.layout, seed, planet.radius);
      for (let i = 0; i < 20; i++) {
        const d = state.current;
        const leg1Measured = greatCircleDistance(d.restaurant.pickupPos, d.stops[0].doorPos, planet.radius);
        expect(leg1Measured).toBeGreaterThanOrEqual(DELIVERY_MIN_DISTANCE);
        expect(leg1Measured).toBeLessThanOrEqual(DELIVERY_MAX_DISTANCE);
        if (d.modifier === 'double') {
          const leg2Measured = greatCircleDistance(d.stops[0].doorPos, d.stops[1].doorPos, planet.radius);
          expect(d.distance).toBeCloseTo(leg1Measured + leg2Measured, 6);
        } else {
          expect(d.distance).toBeCloseTo(leg1Measured, 6);
        }

        // Complete pickup and drop-off (1 or 2 stops) to advance to the next Delivery.
        const pickupRes = stepDelivery(
          state,
          { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos },
          planet.layout,
          planet.radius,
        );
        expect(pickupRes.event).toBe('pickup');
        if (d.modifier === 'double') {
          const stop1Res = stepDelivery(
            state,
            { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos },
            planet.layout,
            planet.radius,
          );
          expect(stop1Res.event).toBe('stop1');
        }
        const dropRes = stepDelivery(
          state,
          { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos },
          planet.layout,
          planet.radius,
        );
        expect(dropRes.event).toBe('completed');
        expect(state.completedCount).toBe(i + 1);
        expect(state.current.id).toBe(i + 2);
      }
    }
  });

  it('completes pickup when the Car enters the Restaurant zone, not On foot', () => {
    const planet = createPlanet({ seed: 4702 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    const target = state.current.restaurant;

    // Walking into the pickup zone On foot does not pick up.
    const onFootRes = stepDelivery(
      state,
      { driving: false, carPos: planet.carSpawn.pos, playerPos: target.pickupPos },
      planet.layout,
      planet.radius,
    );
    expect(onFootRes.event).toBeNull();
    expect(state.current.phase).toBe('pickup');
    expect(state.carryingFood).toBe(false);

    // Driving the Car into the pickup zone collects the food.
    const carRes = stepDelivery(
      state,
      { driving: true, carPos: target.pickupPos, playerPos: planet.playerSpawn.pos },
      planet.layout,
      planet.radius,
    );
    expect(carRes.event).toBe('pickup');
    expect(state.current.phase).toBe('dropoff');
    expect(state.carryingFood).toBe(true);
  });

  it('completes drop-off only On foot inside the active Customer Drop-off zone, never in the Car alone', () => {
    const planet = createPlanet({ seed: 4703 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    const first = state.current;

    // Collect at Restaurant.
    stepDelivery(
      state,
      { driving: true, carPos: first.restaurant.pickupPos, playerPos: planet.playerSpawn.pos },
      planet.layout,
      planet.radius,
    );
    expect(state.current.phase).toBe('dropoff');

    // Even if the Car were placed directly on the doorPos, driving cannot complete drop-off.
    const carAtDoor = stepDelivery(
      state,
      { driving: true, carPos: first.customer.doorPos, playerPos: first.customer.doorPos },
      planet.layout,
      planet.radius,
    );
    expect(carAtDoor.event).toBeNull();
    expect(state.completedCount).toBe(0);
    expect(state.carryingFood).toBe(true);

    // Entering a different Customer's Drop-off zone On foot does not complete the Delivery.
    const otherCustomer = planet.layout.customers.find((c) => c.id !== first.customer.id);
    const wrongDoor = stepDelivery(
      state,
      { driving: false, carPos: otherCustomer.gatePos, playerPos: otherCustomer.doorPos },
      planet.layout,
      planet.radius,
    );
    expect(wrongDoor.event).toBeNull();
    expect(state.completedCount).toBe(0);

    // Driving up to the real Yard gate blocks the Car; walking On foot through the gate completes it.
    const yard = planet.layout.customers.find((c) => c.id === first.customer.id);
    const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
    const car = createCarOnSphere(yard.roadApproachPos, intoGate);
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, 1 / 60);
      resolveCarYardCollision(car, planet.layout.customers, planet.radius);
      const res = stepDelivery(
        state,
        { driving: true, carPos: car.pos, playerPos: car.pos },
        planet.layout,
        planet.radius,
      );
      expect(res.event).toBeNull();
    }

    // Now walk On foot from the road approach through the gate into the Drop-off zone.
    const player = createPlayerOnSphere(yard.roadApproachPos, intoGate);
    let completedEvent = null;
    for (let i = 0; i < 360; i++) {
      stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, intoGate, planet.radius);
      resolvePlayerYardCollision(player, planet.layout.customers, planet.radius);
      const res = stepDelivery(
        state,
        { driving: false, carPos: car.pos, playerPos: player.pos },
        planet.layout,
        planet.radius,
      );
      if (res.event === 'completed') {
        completedEvent = res;
        break;
      }
    }
    expect(completedEvent).not.toBeNull();
    expect(completedEvent.completedDelivery.id).toBe(1);
    expect(state.completedCount).toBe(1);
    expect(state.carryingFood).toBe(false);
    expect(state.current.id).toBe(2);
    expect(state.current.phase).toBe('pickup');
  });

  it('keeps walking speed and Gun firing unchanged while carrying food', () => {
    const planet = createPlanet({ seed: 4704 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    stepDelivery(
      state,
      { driving: true, carPos: state.current.restaurant.pickupPos, playerPos: planet.playerSpawn.pos },
      planet.layout,
      planet.radius,
    );
    expect(state.carryingFood).toBe(true);

    const start = { ...planet.playerSpawn.pos };
    const fwd = { ...planet.playerSpawn.forward };
    const p = createPlayerOnSphere(start, fwd);
    stepPlayerOnSphere(p, { moveX: 0, moveZ: 1 }, 1, fwd, PLANET_RADIUS);
    expect(greatCircleDistance(start, p.pos, PLANET_RADIUS)).toBeCloseTo(WALK_SPEED, 4);

    const gun = createGunState();
    const shot = tryFireOnSphere(gun, p.pos, p.forward);
    expect(shot).not.toBeNull();
  });

  it('formats HUD text naming both the food and the active target across both legs', () => {
    const planet = createPlanet({ seed: 4705 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    const d = state.current;

    const pickupHud = deliveryHudText(d);
    expect(pickupHud).toContain(d.food.name);
    expect(pickupHud).toContain(d.restaurant.name);
    expect(activeDeliveryTarget(d).kind).toBe('pickup');
    expect(activeDeliveryTarget(d).pos).toEqual(d.restaurant.pickupPos);

    stepDelivery(
      state,
      { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos },
      planet.layout,
      planet.radius,
    );

    const dropoffHud = deliveryHudText(d);
    expect(dropoffHud).toContain(d.food.name);
    expect(dropoffHud).toContain(d.customer.name);
    expect(activeDeliveryTarget(d).kind).toBe('dropoff');
    expect(activeDeliveryTarget(d).pos).toEqual(d.customer.doorPos);
  });

  it('is deterministic for the same Seed and varies across different Seeds', () => {
    const p1 = createPlanet({ seed: 7777 });
    const p2 = createPlanet({ seed: 7777 });
    const p3 = createPlanet({ seed: 8888 });
    const s1 = createDeliveryState(p1.layout, 7777, p1.radius);
    const s2 = createDeliveryState(p2.layout, 7777, p2.radius);
    const s3 = createDeliveryState(p3.layout, 8888, p3.radius);
    expect(s1.current).toEqual(s2.current);
    expect(s1.current).not.toEqual(s3.current);
  });

  it('starts Freshness full at pickup, sizes decay by distance, decays with time, and never fails on time', () => {
    const planet = createPlanet({ seed: 4801 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    const d = state.current;

    // Longer deliveries allow more Freshness time than shorter ones.
    expect(freshnessDurationForDistance(2500)).toBeGreaterThan(freshnessDurationForDistance(500));

    // Before pickup, time passing does not decay Freshness.
    stepDelivery(
      state,
      { driving: true, carPos: planet.carSpawn.pos, playerPos: planet.playerSpawn.pos, dt: 60 },
      planet.layout,
      planet.radius,
    );
    expect(d.freshness).toBe(1);

    // Pick up at the Restaurant: Freshness starts full (1.0).
    const pickup = stepDelivery(
      state,
      { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: 1 / 60 },
      planet.layout,
      planet.radius,
    );
    expect(pickup.event).toBe('pickup');
    expect(d.freshness).toBe(1);

    // Half the duration decays Freshness to 0.5.
    const duration = freshnessDurationForDistance(d.distance);
    stepDelivery(
      state,
      { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: duration * 0.5 },
      planet.layout,
      planet.radius,
    );
    expect(d.freshness).toBeCloseTo(0.5, 4);

    // Waiting far past the full duration clamps at FRESHNESS_MIN and never fails the Delivery.
    const late = stepDelivery(
      state,
      { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: duration * 5 },
      planet.layout,
      planet.radius,
    );
    expect(late.event).toBeNull();
    expect(d.freshness).toBe(FRESHNESS_MIN);
    expect(state.current).toBe(d);
    expect(state.current.phase).toBe('dropoff');

    // Completing the cold Delivery still succeeds.
    const done = stepDelivery(
      state,
      { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos, dt: 1 / 60 },
      planet.layout,
      planet.radius,
    );
    expect(done.event).toBe('completed');
  });

  it('computes Cash, Stars, tip, and XP from the exact formulas', () => {
    // 1.0 km, full Freshness, 0% tip -> (20 + 40) * 1 * 1 = 60 Cash, 3 Stars, 70 XP
    expect(calculateDeliveryPayout(1000, 1.0, 0)).toEqual({
      cash: 60,
      stars: 3,
      xp: 70,
      freshness: 1.0,
      tip: 0,
    });
    // 1.0 km, 50% Freshness, 20% tip -> 60 * 0.5 * 1.2 = 36 Cash, 2 Stars, 70 XP
    expect(calculateDeliveryPayout(1000, 0.5, 0.2)).toEqual({
      cash: 36,
      stars: 2,
      xp: 70,
      freshness: 0.5,
      tip: 0.2,
    });
    // 2.5 km, 85% Freshness, 30% tip -> 120 * 0.85 * 1.3 = 132.6 -> 133 Cash, 3 Stars, 100 XP
    expect(calculateDeliveryPayout(2500, 0.85, 0.3)).toEqual({
      cash: 133,
      stars: 3,
      xp: 100,
      freshness: 0.85,
      tip: 0.3,
    });
    // Boundary: exactly 80% Freshness pays 2 Stars; just above 80% pays 3 Stars.
    expect(calculateDeliveryPayout(500, 0.8, 0).stars).toBe(2);
    expect(calculateDeliveryPayout(500, 0.8, 0).xp).toBe(60);
    expect(calculateDeliveryPayout(500, 0.801, 0).stars).toBe(3);
  });

  it('accumulates Cash, Stars, and XP on completion with a 0-30% random tip', () => {
    const planet = createPlanet({ seed: 4802 });
    const state = createDeliveryState(planet.layout, planet.seed, planet.radius);
    expect(state.cash).toBe(0);
    expect(state.stars).toBe(0);
    expect(state.xp).toBe(0);

    let expectedCash = 0;
    let expectedStars = 0;
    let expectedXp = 0;
    const tips = new Set();

    for (let i = 0; i < 6; i++) {
      const d = state.current;
      expect(d.tip).toBeGreaterThanOrEqual(0);
      expect(d.tip).toBeLessThanOrEqual(TIP_MAX);
      tips.add(Math.round(d.tip * 1000));

      stepDelivery(
        state,
        { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: 1 / 60 },
        planet.layout,
        planet.radius,
      );
      // Alternate fast (>80% Freshness) and slow (<=80% Freshness) drop-offs.
      const fast = i % 2 === 0;
      const elapsed = fast ? 1 : freshnessDurationForDistance(d.distance) * 0.5;
      stepDelivery(
        state,
        { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: elapsed },
        planet.layout,
        planet.radius,
      );
      if (d.modifier === 'double') {
        const s1 = stepDelivery(
          state,
          { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos, dt: 0 },
          planet.layout,
          planet.radius,
        );
        expect(s1.event).toBe('stop1');
        if (!fast) {
          // Keep Stop 2 slow after Stop 1's +25% restore.
          stepDelivery(
            state,
            { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: freshnessDurationForDistance(d.distance) * 0.5 },
            planet.layout,
            planet.radius,
          );
        }
      }
      const nextHotStreak = d.freshness > 0.8 ? state.hotStreak + 1 : 0;
      const expected = calculateDeliveryPayout(d.distance, d.freshness, d.tip, {
        modifier: d.modifier,
        hotStreak: nextHotStreak,
      });
      const res = stepDelivery(
        state,
        { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos, dt: 0 },
        planet.layout,
        planet.radius,
      );
      expect(res.event).toBe('completed');
      expect(res.payout).toEqual(expected);
      expect(res.payout.stars).toBe(expected.stars);
      expectedCash += expected.cash;
      expectedStars += expected.stars;
      expectedXp += expected.xp;
      expect(state.cash).toBe(expectedCash);
      expect(state.stars).toBe(expectedStars);
      expect(state.xp).toBe(expectedXp);
    }
    expect(tips.size).toBeGreaterThan(1);
  });
});
