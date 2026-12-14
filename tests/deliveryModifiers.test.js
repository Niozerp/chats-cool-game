import { describe, it, expect } from 'vitest';
import { createPlanet } from '../src/game/planet.js';
import { mulberry32 } from '../src/game/terrain.js';
import {
  FRESHNESS_MIN,
  DELIVERY_MODIFIER_START_SEQUENCE,
  rollDeliveryModifier,
  assignDelivery,
  createDeliveryState,
  stepDelivery,
  calculateDeliveryPayout,
  freshnessDurationForDistance,
  activeDeliveryTarget,
  deliveryHudText,
  hotStreakCashMultiplier,
  formatDeliveryModifierBadge,
  formatHotStreakHud,
} from '../src/game/delivery.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import {
  CUSTOMER_CROWD_MIN,
  CUSTOMER_CROWD_MAX,
  CROWDED_YARD_MULTIPLIER,
  CROWDED_YARD_ELITE_MIN_RUN_TIME,
  createZombieSwarm,
  seedCustomerCrowd,
  stepZombies,
} from '../src/game/zombies.js';
import { createRunState, FIXED_DT } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { createMetaState } from '../src/game/metaProgression.js';
import { play } from '../src/ui/menus.js';
import {
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
  restoreDeliveryFromCheckpoint,
  hasCheckpoint,
  shouldSaveCheckpointForDeliveryEvent,
} from '../src/game/checkpoint.js';
import { createHud } from '../src/ui/hud.js';

describe('Delivery modifiers: gating, roll weights, Hot Order, and Crowded Yard (ticket #121)', () => {
  it('keeps Deliveries 1 and 2 of every Run plain single-stop orders across many seeds', () => {
    expect(DELIVERY_MODIFIER_START_SEQUENCE).toBe(3);
    const planet = createPlanet({ seed: 1 });
    for (let seed = 1; seed <= 12; seed++) {
      const state = createDeliveryState(planet.layout, seed, planet.radius);

      // Delivery 1 must be plain single-stop
      expect(state.current.id).toBe(1);
      expect(state.current.modifier).toBe('plain');
      expect(state.current.stops).toHaveLength(1);
      expect(state.current.stopIndex).toBe(0);

      // Complete Delivery 1
      stepDelivery(
        state,
        { driving: true, carPos: state.current.restaurant.pickupPos, playerPos: planet.playerSpawn.pos },
        planet.layout,
        planet.radius,
      );
      const d1 = stepDelivery(
        state,
        { driving: false, carPos: state.current.customer.gatePos, playerPos: state.current.customer.doorPos },
        planet.layout,
        planet.radius,
      );
      expect(d1.event).toBe('completed');

      // Delivery 2 must also be plain single-stop
      expect(state.current.id).toBe(2);
      expect(state.current.modifier).toBe('plain');
      expect(state.current.stops).toHaveLength(1);
      expect(state.current.stopIndex).toBe(0);
    }
  });

  it('rolls modifiers on Deliveries 3+ at 45% Plain, 20% Hot, 20% Crowded, 15% Double', () => {
    // Exact boundary thresholds
    expect(rollDeliveryModifier(1, () => 0.99)).toBe('plain');
    expect(rollDeliveryModifier(2, () => 0.99)).toBe('plain');
    expect(rollDeliveryModifier(3, () => 0.0)).toBe('plain');
    expect(rollDeliveryModifier(3, () => 0.4499)).toBe('plain');
    expect(rollDeliveryModifier(3, () => 0.45)).toBe('hot');
    expect(rollDeliveryModifier(3, () => 0.6499)).toBe('hot');
    expect(rollDeliveryModifier(3, () => 0.65)).toBe('crowded');
    expect(rollDeliveryModifier(3, () => 0.8499)).toBe('crowded');
    expect(rollDeliveryModifier(3, () => 0.85)).toBe('double');
    expect(rollDeliveryModifier(3, () => 0.9999)).toBe('double');

    // Empirical distribution across 10,000 deterministic rolls
    const rand = mulberry32(1212026);
    const counts = { plain: 0, hot: 0, crowded: 0, double: 0 };
    const N = 10000;
    for (let i = 0; i < N; i++) {
      counts[rollDeliveryModifier(3, rand)] += 1;
    }
    expect(Math.abs(counts.plain / N - 0.45)).toBeLessThan(0.015);
    expect(Math.abs(counts.hot / N - 0.20)).toBeLessThan(0.015);
    expect(Math.abs(counts.crowded / N - 0.20)).toBeLessThan(0.015);
    expect(Math.abs(counts.double / N - 0.15)).toBeLessThan(0.015);
  });

  it('applies Hot Order 1.35x Freshness decay while preserving the 10% floor, 1.5x Cash, and +1 Star above 80%', () => {
    const planet = createPlanet({ seed: 12101 });
    const rand = mulberry32(12101);
    const hot = assignDelivery(planet.layout, rand, { sequence: 3, modifier: 'hot', radius: planet.radius });
    expect(hot.modifier).toBe('hot');

    const state = {
      current: hot,
      carryingFood: false,
      completedCount: 2,
      cash: 0,
      stars: 0,
      xp: 0,
      hotStreak: 0,
      bestHotStreak: 0,
      lastPayout: null,
      sequence: 3,
      _rand: rand,
    };

    // Pick up at Restaurant
    stepDelivery(
      state,
      { driving: true, carPos: hot.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(hot.freshness).toBe(1);

    // Decay for 20% of base duration -> Hot Order 1.35x decays by 0.27 -> freshness 0.73
    const duration = freshnessDurationForDistance(hot.distance);
    stepDelivery(
      state,
      { driving: true, carPos: hot.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: duration * 0.2 },
      planet.layout,
      planet.radius,
    );
    expect(hot.freshness).toBeCloseTo(1 - 0.2 * 1.35, 4);

    // Waiting far past duration still floors at FRESHNESS_MIN (0.10) and never fails
    stepDelivery(
      state,
      { driving: true, carPos: hot.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: duration * 5 },
      planet.layout,
      planet.radius,
    );
    expect(hot.freshness).toBe(FRESHNESS_MIN);
    expect(state.current).toBe(hot);

    // Payout math: 1.0 km, 0% tip
    // Hot drop-off (>80%): base 60 * 1.5 = 90 Cash, 2 + 1 (fresh) + 1 (hot) = 4 Stars, 70 XP
    expect(calculateDeliveryPayout(1000, 1.0, 0, { modifier: 'hot' })).toEqual({
      cash: 90,
      stars: 4,
      xp: 70,
      freshness: 1.0,
      tip: 0,
    });
    // Lukewarm drop-off (<=80%): 60 * 0.8 * 1.5 = 72 Cash, 2 Stars (no fresh or hot bonus star)
    expect(calculateDeliveryPayout(1000, 0.8, 0, { modifier: 'hot' })).toEqual({
      cash: 72,
      stars: 2,
      xp: 70,
      freshness: 0.8,
      tip: 0,
    });
  });

  it('applies Crowded Yard 1.4x Cash and 1.5x XP payout multipliers', () => {
    // 1.0 km, 100% freshness, 0% tip -> 60 * 1.4 = 84 Cash, 3 Stars, 70 * 1.5 = 105 XP
    expect(calculateDeliveryPayout(1000, 1.0, 0, { modifier: 'crowded' })).toEqual({
      cash: 84,
      stars: 3,
      xp: 105,
      freshness: 1.0,
      tip: 0,
    });
    // At 50% freshness -> 60 * 0.5 * 1.4 = 42 Cash, 2 Stars, 105 XP
    expect(calculateDeliveryPayout(1000, 0.5, 0, { modifier: 'crowded' })).toEqual({
      cash: 42,
      stars: 2,
      xp: 105,
      freshness: 0.5,
      tip: 0,
    });
  });

  it('runs Double Order across 2 distinct Customer stops, restores +25% Freshness continuously on Stop 1, and pays 1.6x Cash + 1 Star on Stop 2', () => {
    const planet = createPlanet({ seed: 12102 });
    const rand = mulberry32(12102);
    const dbl = assignDelivery(planet.layout, rand, { sequence: 3, modifier: 'double', radius: planet.radius });

    expect(dbl.modifier).toBe('double');
    expect(dbl.stops).toHaveLength(2);
    expect(dbl.stopIndex).toBe(0);
    expect(dbl.stops[0].id).not.toBe(dbl.stops[1].id);
    expect(dbl.customer.id).toBe(dbl.stops[0].id);

    const dist1 = greatCircleDistance(dbl.restaurant.pickupPos, dbl.stops[0].doorPos, planet.radius);
    const dist2 = greatCircleDistance(dbl.stops[0].doorPos, dbl.stops[1].doorPos, planet.radius);
    expect(dbl.legDistances).toHaveLength(2);
    expect(dbl.legDistances[0]).toBeCloseTo(dist1, 5);
    expect(dbl.legDistances[1]).toBeCloseTo(dist2, 5);
    expect(dbl.distance).toBeCloseTo(dist1 + dist2, 5);
    expect(dbl.freshnessDuration).toBeCloseTo(freshnessDurationForDistance(dist1 + dist2), 5);

    const state = {
      current: dbl,
      carryingFood: false,
      completedCount: 2,
      cash: 0,
      stars: 0,
      xp: 0,
      hotStreak: 0,
      bestHotStreak: 0,
      lastPayout: null,
      sequence: 3,
      _rand: rand,
    };

    // Pickup at Restaurant
    const pickup = stepDelivery(
      state,
      { driving: true, carPos: dbl.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(pickup.event).toBe('pickup');
    expect(activeDeliveryTarget(dbl).pos).toEqual(dbl.stops[0].doorPos);
    expect(deliveryHudText(dbl)).toContain('Stop 1/2');

    // Decay Freshness to 60%
    stepDelivery(
      state,
      { driving: true, carPos: dbl.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: dbl.freshnessDuration * 0.4 },
      planet.layout,
      planet.radius,
    );
    expect(dbl.freshness).toBeCloseTo(0.6, 4);

    // Entering Stop 2 out of order does not complete Stop 1
    const wrongStop = stepDelivery(
      state,
      { driving: false, carPos: dbl.stops[1].gatePos, playerPos: dbl.stops[1].doorPos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(wrongStop.event).toBeNull();

    // Complete Stop 1 On foot -> emits 'stop1', restores +25% Freshness (0.60 -> 0.85), advances to Stop 2
    const stop1Res = stepDelivery(
      state,
      { driving: false, carPos: dbl.stops[0].gatePos, playerPos: dbl.stops[0].doorPos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(stop1Res.event).toBe('stop1');
    expect(state.carryingFood).toBe(true);
    expect(state.completedCount).toBe(2);
    expect(dbl.phase).toBe('dropoff');
    expect(dbl.stopIndex).toBe(1);
    expect(dbl.customer.id).toBe(dbl.stops[1].id);
    expect(dbl.freshness).toBeCloseTo(0.85, 4);
    expect(activeDeliveryTarget(dbl).pos).toEqual(dbl.stops[1].doorPos);
    expect(deliveryHudText(dbl)).toContain('Stop 2/2');

    // Next decay tick MUST decay smoothly from restored 0.85 (dropoffElapsed updated, not snapping back to 0.60!)
    stepDelivery(
      state,
      { driving: true, carPos: dbl.stops[0].gatePos, playerPos: dbl.stops[0].gatePos, dt: dbl.freshnessDuration * 0.02 },
      planet.layout,
      planet.radius,
    );
    expect(dbl.freshness).toBeCloseTo(0.83, 4);

    // Complete Stop 2 On foot at 0.83 (>0.80) -> completes Delivery for 1.6x combined Cash + 4 Stars (2 base + 1 fresh + 1 Double)
    const expectedPayout = calculateDeliveryPayout(dbl.distance, dbl.freshness, dbl.tip, {
      modifier: 'double',
    });
    expect(expectedPayout.stars).toBe(4);
    const stop2Res = stepDelivery(
      state,
      { driving: false, carPos: dbl.stops[1].gatePos, playerPos: dbl.stops[1].doorPos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(stop2Res.event).toBe('completed');
    expect(stop2Res.payout).toEqual(expectedPayout);
    expect(state.completedCount).toBe(3);
    expect(state.carryingFood).toBe(false);
    expect(state.current.id).toBe(4);
  });

  it('caps Double Order Stop 1 Freshness restore at 100% and awards +1 Star on Stop 2 even when cold', () => {
    const planet = createPlanet({ seed: 12103 });
    const rand = mulberry32(12103);
    const dbl = assignDelivery(planet.layout, rand, { sequence: 3, modifier: 'double', radius: planet.radius });
    const state = {
      current: dbl,
      carryingFood: false,
      completedCount: 2,
      cash: 0,
      stars: 0,
      xp: 0,
      hotStreak: 0,
      bestHotStreak: 0,
      lastPayout: null,
      sequence: 3,
      _rand: rand,
    };

    stepDelivery(
      state,
      { driving: true, carPos: dbl.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    // Decay only 10% -> 90%, Stop 1 +25% must cap at 100% (1.0)
    stepDelivery(
      state,
      { driving: true, carPos: dbl.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: dbl.freshnessDuration * 0.1 },
      planet.layout,
      planet.radius,
    );
    const stop1 = stepDelivery(
      state,
      { driving: false, carPos: dbl.stops[0].gatePos, playerPos: dbl.stops[0].doorPos, dt: 0 },
      planet.layout,
      planet.radius,
    );
    expect(stop1.event).toBe('stop1');
    expect(dbl.freshness).toBe(1);
    expect(dbl.dropoffElapsed).toBeCloseTo(0, 6);

    // Let Stop 2 go cold (50%): 2 base + 0 fresh + 1 Double = 3 Stars
    expect(calculateDeliveryPayout(2000, 0.5, 0, { modifier: 'double' })).toEqual({
      cash: Math.round((20 + 80) * 0.5 * 1.6),
      stars: 3,
      xp: 90,
      freshness: 0.5,
      tip: 0,
    });
  });
});

describe('Hot Streak multiplier, progression, resets, and Double Order stops (ticket #121)', () => {
  it('computes 1 + min(streak - 1, 5) * 0.15 up to 1.75x at Streak 6+', () => {
    expect(hotStreakCashMultiplier(0)).toBeCloseTo(1.0, 6);
    expect(hotStreakCashMultiplier(1)).toBeCloseTo(1.0, 6);
    expect(hotStreakCashMultiplier(2)).toBeCloseTo(1.15, 6);
    expect(hotStreakCashMultiplier(3)).toBeCloseTo(1.3, 6);
    expect(hotStreakCashMultiplier(4)).toBeCloseTo(1.45, 6);
    expect(hotStreakCashMultiplier(5)).toBeCloseTo(1.6, 6);
    expect(hotStreakCashMultiplier(6)).toBeCloseTo(1.75, 6);
    expect(hotStreakCashMultiplier(12)).toBeCloseTo(1.75, 6);
  });

  it('increments Hot Streak on consecutive >80% drop-offs, scales Cash, and resets at <=80%', () => {
    const planet = createPlanet({ seed: 12104 });
    const state = createDeliveryState(planet.layout, 12104, planet.radius);
    expect(state.hotStreak).toBe(0);

    // Delivery 1 hot (100%) -> streak 1 -> 1.0x
    let d = state.current;
    stepDelivery(state, { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos }, planet.layout, planet.radius);
    let expected = calculateDeliveryPayout(d.distance, d.freshness, d.tip, { modifier: d.modifier, hotStreak: 1 });
    let res = stepDelivery(state, { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos }, planet.layout, planet.radius);
    expect(state.hotStreak).toBe(1);
    expect(res.hotStreak).toBe(1);
    expect(res.hotStreakMultiplier).toBeCloseTo(1.0, 6);
    expect(res.payout).toEqual(expected);

    // Delivery 2 hot (100%) -> streak 2 -> 1.15x immediately applied
    d = state.current;
    stepDelivery(state, { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos }, planet.layout, planet.radius);
    expected = calculateDeliveryPayout(d.distance, d.freshness, d.tip, { modifier: d.modifier, hotStreak: 2 });
    res = stepDelivery(state, { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos }, planet.layout, planet.radius);
    expect(state.hotStreak).toBe(2);
    expect(res.hotStreak).toBe(2);
    expect(res.hotStreakMultiplier).toBeCloseTo(1.15, 6);
    expect(res.payout).toEqual(expected);

    // Force Delivery 3 to plain, drop at exact boundary 0.80 -> resets streak to 0, pays 1.0x
    state.current = assignDelivery(planet.layout, state._rand, { sequence: 3, modifier: 'plain', radius: planet.radius });
    d = state.current;
    stepDelivery(state, { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos }, planet.layout, planet.radius);
    stepDelivery(
      state,
      { driving: true, carPos: d.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: d.freshnessDuration * 0.2 },
      planet.layout,
      planet.radius,
    );
    expect(d.freshness).toBeCloseTo(0.8, 6);
    expected = calculateDeliveryPayout(d.distance, d.freshness, d.tip, { modifier: 'plain', hotStreak: 0 });
    res = stepDelivery(state, { driving: false, carPos: d.customer.gatePos, playerPos: d.customer.doorPos }, planet.layout, planet.radius);
    expect(state.hotStreak).toBe(0);
    expect(res.hotStreak).toBe(0);
    expect(res.hotStreakMultiplier).toBeCloseTo(1.0, 6);
    expect(res.payout).toEqual(expected);
  });

  it('advances Hot Streak on each hot Double Order stop and resets on a lukewarm Stop 1', () => {
    const planet = createPlanet({ seed: 12105 });
    const rand = mulberry32(12105);
    const dbl1 = assignDelivery(planet.layout, rand, { sequence: 3, modifier: 'double', radius: planet.radius });
    const state = {
      current: dbl1,
      carryingFood: false,
      completedCount: 2,
      cash: 0,
      stars: 0,
      xp: 0,
      hotStreak: 1,
      bestHotStreak: 1,
      lastPayout: null,
      sequence: 3,
      _rand: rand,
    };

    // Both stops hot: starting at streak 1 -> Stop 1 makes streak 2, Stop 2 makes streak 3 (1.30x)
    stepDelivery(state, { driving: true, carPos: dbl1.restaurant.pickupPos, playerPos: planet.playerSpawn.pos }, planet.layout, planet.radius);
    const s1 = stepDelivery(state, { driving: false, carPos: dbl1.stops[0].gatePos, playerPos: dbl1.stops[0].doorPos }, planet.layout, planet.radius);
    expect(s1.event).toBe('stop1');
    expect(state.hotStreak).toBe(2);
    expect(s1.hotStreak).toBe(2);
    expect(s1.hotStreakMultiplier).toBeCloseTo(1.15, 6);

    const expectedCombined = calculateDeliveryPayout(dbl1.distance, dbl1.freshness, dbl1.tip, {
      modifier: 'double',
      hotStreak: 3,
    });
    const s2 = stepDelivery(state, { driving: false, carPos: dbl1.stops[1].gatePos, playerPos: dbl1.stops[1].doorPos }, planet.layout, planet.radius);
    expect(s2.event).toBe('completed');
    expect(state.hotStreak).toBe(3);
    expect(s2.hotStreakMultiplier).toBeCloseTo(1.3, 6);
    expect(s2.payout).toEqual(expectedCombined);

    // Lukewarm Stop 1 resets streak to 0, then hot Stop 2 (after +25% restore) starts fresh at streak 1 (1.0x)
    const dbl2 = assignDelivery(planet.layout, rand, { sequence: 4, modifier: 'double', radius: planet.radius });
    state.current = dbl2;
    stepDelivery(state, { driving: true, carPos: dbl2.restaurant.pickupPos, playerPos: planet.playerSpawn.pos }, planet.layout, planet.radius);
    // Decay to 70% (lukewarm <= 80%)
    stepDelivery(state, { driving: true, carPos: dbl2.restaurant.pickupPos, playerPos: planet.playerSpawn.pos, dt: dbl2.freshnessDuration * 0.3 }, planet.layout, planet.radius);
    const lukewarmS1 = stepDelivery(state, { driving: false, carPos: dbl2.stops[0].gatePos, playerPos: dbl2.stops[0].doorPos }, planet.layout, planet.radius);
    expect(lukewarmS1.event).toBe('stop1');
    expect(state.hotStreak).toBe(0);
    expect(dbl2.freshness).toBeCloseTo(0.95, 4);

    // Stop 2 delivered hot at 95% -> streak becomes 1 (1.0x)
    const hotS2 = stepDelivery(state, { driving: false, carPos: dbl2.stops[1].gatePos, playerPos: dbl2.stops[1].doorPos }, planet.layout, planet.radius);
    expect(hotS2.event).toBe('completed');
    expect(state.hotStreak).toBe(1);
    expect(hotS2.hotStreakMultiplier).toBeCloseTo(1.0, 6);
  });
});

describe('Crowded Yard seeding and simulation integration (ticket #121)', () => {
  it('seeds a 1.75x crowd (11..18 Zombies), guarantees >=1 Runner/Spitter after minute 3, and seeds even on previously-visited Customers', () => {
    expect(CROWDED_YARD_MULTIPLIER).toBeCloseTo(1.75, 5);
    expect(CROWDED_YARD_ELITE_MIN_RUN_TIME).toBe(180);

    const origin = { x: 0, y: 1, z: 0 };
    const customer = {
      id: 'cust-revisited',
      gatePos: moveOnSphere(origin, { x: 0, y: 0, z: 30 }, PLANET_RADIUS),
      doorPos: moveOnSphere(origin, { x: 0, y: 0, z: 45 }, PLANET_RADIUS),
    };

    const minCrowded = Math.round(CUSTOMER_CROWD_MIN * 1.75);
    const maxCrowded = Math.round(CUSTOMER_CROWD_MAX * 1.75);

    for (let seed = 1; seed <= 10; seed++) {
      const swarm = createZombieSwarm(seed);
      // First visit earlier in the Run marks seededCustomerIds
      const normalVisit = seedCustomerCrowd(swarm, customer);
      expect(normalVisit.length).toBeGreaterThanOrEqual(CUSTOMER_CROWD_MIN);
      expect(swarm.seededCustomerIds.has(customer.id)).toBe(true);

      // Later in the Run (minute 3+), a Crowded Yard Delivery targets the SAME Customer
      swarm.runTime = 185;
      const res = stepZombies(swarm, 0.05, {
        driving: true,
        car: { pos: origin, forward: { x: 0, y: 0, z: 1 }, vf: 0, vl: 0 },
        playerPos: origin,
        customers: [customer],
        crowdedYard: { customerId: customer.id, deliveryId: 3 },
        radius: PLANET_RADIUS,
      });

      // Crowded Yard seeded 11..18 Zombies including >= 1 Runner or Spitter
      const seededNearby = res.spawned.filter(
        (z) => greatCircleDistance(customer.gatePos, z.pos, PLANET_RADIUS) <= 25,
      );
      expect(seededNearby.length).toBeGreaterThanOrEqual(minCrowded);
      expect(seededNearby.length).toBeLessThanOrEqual(maxCrowded);
      const hasElite = seededNearby.some((z) => z.type === 'runner' || z.type === 'spitter');
      expect(hasElite).toBe(true);

      // Subsequent tick for the SAME deliveryId does NOT re-seed Crowded Yard
      const nextTick = stepZombies(swarm, 0.05, {
        driving: true,
        car: { pos: origin, forward: { x: 0, y: 0, z: 1 }, vf: 0, vl: 0 },
        playerPos: origin,
        customers: [customer],
        crowdedYard: { customerId: customer.id, deliveryId: 3 },
        radius: PLANET_RADIUS,
      });
      const nextNearby = nextTick.spawned.filter(
        (z) => greatCircleDistance(customer.gatePos, z.pos, PLANET_RADIUS) <= 25,
      );
      expect(nextNearby).toHaveLength(0);
    }
  });

  it('emits non-checkpointing stop1 delivery feedback in simulation and wires crowdedYard on dropoff', () => {
    const map = new Map();
    const storage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    };
    const state = createRunState({
      seed: 12106,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    const deliveryEvents = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onDeliveryEvent(payload) {
            deliveryEvents.push(payload);
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);

    // Force a Double Order and step through pickup -> stop1 -> completed
    const dbl = assignDelivery(state.planet.layout, state.deliveryState._rand, {
      sequence: 3,
      modifier: 'double',
      radius: state.planet.radius,
    });
    state.deliveryState.current = dbl;
    state.deliveryState.sequence = 3;

    // Drive into pickup
    state.driving = true;
    state.activeCar.pos = { ...dbl.restaurant.pickupPos };
    const neutral = {
      drive: { throttle: 0, steer: 0, handbrake: false },
      walk: { moveX: 0, moveZ: 0 },
      aimPoint: null,
      aimYaw: null,
      aimActive: false,
      fire: false,
      action: false,
      jump: false,
    };
    sim.stepSimulation(neutral, FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(deliveryEvents.at(-1)?.event).toBe('pickup');
    expect(hasCheckpoint(storage)).toBe(false);

    // Walk into Stop 1 -> emits 'stop1' feedback, does NOT save checkpoint
    expect(shouldSaveCheckpointForDeliveryEvent('stop1')).toBe(false);
    state.driving = false;
    state.player.pos = { ...dbl.stops[0].doorPos };
    sim.stepSimulation(neutral, FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(deliveryEvents.at(-1)?.event).toBe('stop1');
    expect(deliveryEvents.at(-1)?.hotStreak).toBe(1);
    expect(hasCheckpoint(storage)).toBe(false);

    // Walk into Stop 2 -> emits 'completed', saves checkpoint
    state.player.pos = { ...dbl.stops[1].doorPos };
    sim.stepSimulation(neutral, FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(deliveryEvents.at(-1)?.event).toBe('completed');
    expect(deliveryEvents.at(-1)?.hotStreak).toBe(2);
    expect(hasCheckpoint(storage)).toBe(true);

    // Crowded Yard during dropoff triggers 1.75x crowd even if Customer was previously seeded
    const crowded = assignDelivery(state.planet.layout, state.deliveryState._rand, {
      sequence: 4,
      modifier: 'crowded',
      radius: state.planet.radius,
    });
    state.deliveryState.current = crowded;
    state.deliveryState.sequence = 4;
    crowded.phase = 'dropoff';
    state.zombieSwarm.runTime = 190;
    state.zombieSwarm.seededCustomerIds.add(crowded.customer.id);
    state.zombieSwarm.zombies.length = 0;
    state.driving = true;
    state.activeCar.pos = { ...crowded.customer.gatePos };
    sim.stepSimulation(neutral, FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(state.zombieSwarm.zombies.length).toBeGreaterThanOrEqual(Math.round(CUSTOMER_CROWD_MIN * 1.75));
  });
});

describe('Modifier/Hot Streak HUD formatting, DOM toggle, and checkpoint round-trip (ticket #121)', () => {
  it('formats active modifier badge and Hot Streak pill conditionally (hidden when plain / inactive)', () => {
    expect(formatDeliveryModifierBadge(null)).toBeNull();
    expect(formatDeliveryModifierBadge({ modifier: 'plain' })).toBeNull();
    expect(formatDeliveryModifierBadge({ modifier: 'hot' })).toEqual({
      modifier: 'hot',
      text: 'HOT ORDER',
    });
    expect(formatDeliveryModifierBadge({ modifier: 'crowded' })).toEqual({
      modifier: 'crowded',
      text: 'CROWDED YARD',
    });
    expect(formatDeliveryModifierBadge({ modifier: 'double', stopIndex: 0, stops: [{}, {}] })).toEqual({
      modifier: 'double',
      text: 'DOUBLE ORDER 1/2',
    });
    expect(formatDeliveryModifierBadge({ modifier: 'double', stopIndex: 1, stops: [{}, {}] })).toEqual({
      modifier: 'double',
      text: 'DOUBLE ORDER 2/2',
    });

    expect(formatHotStreakHud(0)).toBeNull();
    expect(formatHotStreakHud(1)).toBeNull();
    expect(formatHotStreakHud(2)).toEqual({
      streak: 2,
      multiplier: 1.15,
      text: 'HOT STREAK 2 · 1.15x',
    });
    expect(formatHotStreakHud(6)).toEqual({
      streak: 6,
      multiplier: 1.75,
      text: 'HOT STREAK 6 · 1.75x',
    });
  });

  it('toggles #delivery-modifier-badge and #hot-streak-pill in createHud', () => {
    const makeEl = () => ({ dataset: {}, style: {}, hidden: true, textContent: '', classList: { toggle() {} } });
    const els = {
      'delivery-hud': makeEl(),
      'delivery-phase': makeEl(),
      'delivery-text': makeEl(),
      'delivery-badges': makeEl(),
      'delivery-modifier-badge': makeEl(),
      'hot-streak-pill': makeEl(),
      'freshness-fill': makeEl(),
      'freshness-pct': makeEl(),
      'compass-hud': makeEl(),
    };
    const fakeDoc = {
      getElementById: (id) => els[id] ?? null,
      querySelectorAll: () => [],
    };
    const hud = createHud({ doc: fakeDoc, win: { innerWidth: 1280, innerHeight: 720 } });

    const state = createRunState({
      seed: 12107,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    state.menu.screen = 'playing';
    state.deliveryState = createDeliveryState(state.planet.layout, 12107, state.planet.radius);
    state.zombieSwarm = createZombieSwarm(12107);
    // Delivery 1 is plain and hotStreak is 0 -> both hidden
    hud.updateHud(state);
    expect(els['delivery-badges'].hidden).toBe(true);
    expect(els['delivery-modifier-badge'].hidden).toBe(true);
    expect(els['hot-streak-pill'].hidden).toBe(true);
    expect(els['delivery-hud'].dataset.modifier).toBe('plain');

    // Switch to a Double Order on Stop 2 with Hot Streak 3 -> both visible
    const dbl = assignDelivery(state.planet.layout, state.deliveryState._rand, {
      sequence: 3,
      modifier: 'double',
      radius: state.planet.radius,
    });
    dbl.phase = 'dropoff';
    dbl.stopIndex = 1;
    dbl.customer = dbl.stops[1];
    state.deliveryState.current = dbl;
    state.deliveryState.hotStreak = 3;
    hud.updateHud(state);
    expect(els['delivery-badges'].hidden).toBe(false);
    expect(els['delivery-modifier-badge'].hidden).toBe(false);
    expect(els['delivery-modifier-badge'].dataset.modifier).toBe('double');
    expect(els['delivery-modifier-badge'].textContent).toBe('DOUBLE ORDER 2/2');
    expect(els['hot-streak-pill'].hidden).toBe(false);
    expect(els['hot-streak-pill'].textContent).toBe('HOT STREAK 3 · 1.30x');
    expect(els['delivery-hud'].dataset.modifier).toBe('double');
    expect(els['compass-hud'].dataset.modifier).toBe('double');
  });

  it('persists and restores modifier, Double Order stops, and hotStreak across checkpoints while rewinding to pickup', () => {
    const map = new Map();
    const storage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    };
    const planet = createPlanet({ seed: 12108 });
    const rand = mulberry32(12108);
    const dbl = assignDelivery(planet.layout, rand, {
      sequence: 4,
      modifier: 'double',
      radius: planet.radius,
    });
    // Simulate mid-Double-Order state (Stop 2) to prove checkpoint rewinds to Stop 1 pickup
    dbl.phase = 'dropoff';
    dbl.stopIndex = 1;
    dbl.customer = dbl.stops[1];
    dbl.freshness = 0.72;

    const deliveryState = {
      current: dbl,
      carryingFood: true,
      completedCount: 3,
      cash: 420,
      stars: 9,
      xp: 250,
      hotStreak: 4,
      bestHotStreak: 5,
      lastPayout: null,
      sequence: 4,
      _rand: rand,
    };
    const snap = createCheckpointSnapshot({
      seed: 12108,
      runTime: 210,
      driving: true,
      player: { pos: planet.playerSpawn.pos, forward: planet.playerSpawn.forward, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: planet.carSpawn.pos, forward: planet.carSpawn.forward, health: 100, maxHealth: 100, wrecked: false },
      delivery: deliveryState,
    });
    expect(saveCheckpoint(snap, storage)).toBe(true);

    const loaded = loadCheckpoint(storage);
    const restored = restoreDeliveryFromCheckpoint(loaded, planet.layout, planet.radius);
    expect(restored.hotStreak).toBe(4);
    expect(restored.bestHotStreak).toBe(5);
    expect(restored.carryingFood).toBe(false);
    expect(restored.current.phase).toBe('pickup');
    expect(restored.current.modifier).toBe('double');
    expect(restored.current.stopIndex).toBe(0);
    expect(restored.current.stops).toHaveLength(2);
    expect(restored.current.stops[0].id).toBe(dbl.stops[0].id);
    expect(restored.current.stops[1].id).toBe(dbl.stops[1].id);
    expect(restored.current.customer.id).toBe(dbl.stops[0].id);
    expect(restored.current.legDistances).toEqual(dbl.legDistances);
    expect(restored.current.distance).toBeCloseTo(dbl.distance, 5);
    expect(restored.current.freshness).toBe(1);
  });
});
