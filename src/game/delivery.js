// Logic layer: Delivery assignment, pickup/drop-off state machine, and HUD
// formatting on the spherical Planet (ticket #47). Pure, zero three.js or DOM.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';
import { RESTAURANT_PICKUP_RADIUS } from './planetGenerator.js';
import { isInDropOffZone } from './yard.js';

export const DELIVERY_MIN_DISTANCE = 500; // meters (0.5 km)
export const DELIVERY_MAX_DISTANCE = 2500; // meters (2.5 km)
export const PICKUP_RADIUS = RESTAURANT_PICKUP_RADIUS;

// Freshness tuning (ticket #48): sized by distance so a clean Road drive
// finishes above 80% Freshness (3 Stars), while a cold Delivery floors at 10%
// and never fails.
export const FRESHNESS_BASE_SECONDS = 60;
export const FRESHNESS_SECONDS_PER_KM = 250;
export const FRESHNESS_MIN = 0.1;

// Delivery payout tuning (ticket #48).
export const CASH_BASE = 20;
export const CASH_PER_KM = 40;
export const TIP_MAX = 0.30;
export const STARS_BASE = 2;
export const STARS_FRESH_BONUS = 1;
export const STARS_FRESH_THRESHOLD = 0.8;
export const XP_BASE = 50;
export const XP_PER_KM = 20;

// Delivery modifier gating, roll weights, and tuning (ticket #121).
export const DELIVERY_MODIFIER_START_SEQUENCE = 3;
export const DOUBLE_ORDER_STOP1_FRESHNESS_RESTORE = 0.25;
export const HOT_STREAK_STEP = 0.15;
export const HOT_STREAK_MAX_STEPS = 5;

export const DELIVERY_MODIFIERS = {
  plain: {
    id: 'plain',
    label: '',
    weight: 0.45,
    decayMultiplier: 1,
    cashMultiplier: 1,
    xpMultiplier: 1,
    bonusStarsOnHot: 0,
    bonusStarsOnComplete: 0,
    crowdMultiplier: 1,
    stopCount: 1,
  },
  hot: {
    id: 'hot',
    label: 'Hot Order',
    weight: 0.2,
    decayMultiplier: 1.35,
    cashMultiplier: 1.5,
    xpMultiplier: 1,
    bonusStarsOnHot: 1,
    bonusStarsOnComplete: 0,
    crowdMultiplier: 1,
    stopCount: 1,
  },
  crowded: {
    id: 'crowded',
    label: 'Crowded Yard',
    weight: 0.2,
    decayMultiplier: 1,
    cashMultiplier: 1.4,
    xpMultiplier: 1.5,
    bonusStarsOnHot: 0,
    bonusStarsOnComplete: 0,
    crowdMultiplier: 1.75,
    stopCount: 1,
  },
  double: {
    id: 'double',
    label: 'Double Order',
    weight: 0.15,
    decayMultiplier: 1,
    cashMultiplier: 1.6,
    xpMultiplier: 1,
    bonusStarsOnHot: 0,
    bonusStarsOnComplete: 1,
    crowdMultiplier: 1,
    stopCount: 2,
  },
};

/**
 * Return the modifier spec for a modifier id, defaulting to plain.
 * @param {string | null | undefined} modifier
 */
export function getDeliveryModifierSpec(modifier) {
  return DELIVERY_MODIFIERS[modifier] ?? DELIVERY_MODIFIERS.plain;
}

/**
 * Deterministically roll at most one modifier for a Delivery.
 * Deliveries 1 and 2 are always plain single-stop orders.
 * Deliveries 3+: 45% plain, 20% hot, 20% crowded, 15% double.
 * @param {number} sequence 1-based Delivery number
 * @param {() => number} rand
 * @returns {'plain' | 'hot' | 'crowded' | 'double'}
 */
export function rollDeliveryModifier(sequence, rand) {
  if (sequence < DELIVERY_MODIFIER_START_SEQUENCE) return 'plain';
  const r = rand();
  if (r < 0.45) return 'plain';
  if (r < 0.65) return 'hot';
  if (r < 0.85) return 'crowded';
  return 'double';
}

/**
 * Hot Streak Cash multiplier for a given consecutive hot drop-off streak.
 * Streak 0 or 1 -> 1.0x; Streak 2..6+ -> 1 + min(streak - 1, 5) * 0.15 (up to 1.75x).
 * @param {number} streak
 */
export function hotStreakCashMultiplier(streak) {
  const s = Math.max(0, Math.trunc(Number(streak) || 0));
  return s >= 1 ? 1 + Math.min(s - 1, HOT_STREAK_MAX_STEPS) * HOT_STREAK_STEP : 1;
}

/**
 * Compute Cash, Stars, and XP earned for a completed Delivery.
 * - Cash: (20 + 40 per km) * freshness * (1 + tip) * cashMultiplier * modifierCashMultiplier * hotStreakMultiplier
 * - Stars: 2, plus 1 above 80% Freshness (+ modifier bonuses)
 * - XP: (50 + 20 per km) * modifierXpMultiplier
 * @param {number} distanceMeters
 * @param {number} freshness share in [0, 1]
 * @param {number} tip random tip share in [0, TIP_MAX]
 * @param {{ cashMultiplier?: number, xpMultiplier?: number, modifier?: string, hotStreak?: number }} [opts]
 */
export function calculateDeliveryPayout(distanceMeters, freshness, tip, opts = {}) {
  const km = Math.max(0, distanceMeters) / 1000;
  const clampedFreshness = Math.max(0, Math.min(1, freshness));
  const clampedTip = Math.max(0, Math.min(TIP_MAX, tip));
  const modSpec = getDeliveryModifierSpec(opts?.modifier);
  const streakMultiplier = hotStreakCashMultiplier(opts?.hotStreak ?? 0);
  const cashMultiplier = (opts?.cashMultiplier ?? 1) * modSpec.cashMultiplier * streakMultiplier;
  const cash = Math.round((CASH_BASE + CASH_PER_KM * km) * clampedFreshness * (1 + clampedTip) * cashMultiplier);
  const isHot = clampedFreshness > STARS_FRESH_THRESHOLD;
  const stars =
    STARS_BASE +
    (isHot ? STARS_FRESH_BONUS + modSpec.bonusStarsOnHot : 0) +
    modSpec.bonusStarsOnComplete;
  const xpMultiplier = (opts?.xpMultiplier ?? 1) * modSpec.xpMultiplier;
  const xp = Math.round((XP_BASE + XP_PER_KM * km) * xpMultiplier);
  return { cash, stars, xp, freshness: clampedFreshness, tip: clampedTip };
}

/**
 * Total seconds for Freshness to decay from 1.0 to 0.0 for a given distance.
 * @param {number} distanceMeters
 */
export function freshnessDurationForDistance(distanceMeters) {
  const km = Math.max(0, distanceMeters) / 1000;
  return FRESHNESS_BASE_SECONDS + FRESHNESS_SECONDS_PER_KM * km;
}

// Curated toy-box menu backed by verified Kenney food-kit GLB assets.
export const DELIVERY_FOODS = [
  { id: 'pizza', name: 'Hot Pizza', asset: 'pizza-box' },
  { id: 'burger', name: 'Cheeseburger', asset: 'burger-cheese' },
  { id: 'taco', name: 'Street Tacos', asset: 'taco' },
  { id: 'hot-dog', name: 'Chili Dog', asset: 'hot-dog' },
  { id: 'sushi', name: 'Salmon Sushi', asset: 'sushi-salmon' },
  { id: 'donut', name: 'Sprinkle Donuts', asset: 'donut-sprinkles' },
  { id: 'pancakes', name: 'Pancake Stack', asset: 'pancakes' },
  { id: 'fries', name: 'Crispy Fries', asset: 'fries' },
  { id: 'sandwich', name: 'Club Sandwich', asset: 'sandwich' },
  { id: 'soup', name: 'Hot Soup', asset: 'bowl-soup' },
  { id: 'waffle', name: 'Belgian Waffle', asset: 'waffle' },
  { id: 'sub', name: 'Footlong Sub', asset: 'sub' },
];

/**
 * Human-readable Restaurant label for the HUD.
 * @param {{ index: number, isHQ?: boolean }} town
 */
export function restaurantLabel(town) {
  return town.isHQ ? 'HQ Restaurant' : `Town ${town.index + 1} Restaurant`;
}

/**
 * Human-readable Customer label for the HUD.
 * @param {{ id: string, location: string, townId?: string | null }} customer
 * @param {{ towns: Array<{ id: string, index: number, isHQ?: boolean, customers?: Array<{ id: string }> }>, farmhouses?: Array<{ id: string }> }} layout
 */
export function customerLabel(customer, layout) {
  if (customer.location === 'farmhouse') {
    const idx = layout?.farmhouses?.findIndex((f) => f.id === customer.id) ?? -1;
    return `Countryside Farmhouse #${idx >= 0 ? idx + 1 : 1}`;
  }
  const town = layout?.towns?.find((t) => t.id === customer.townId);
  const houseIdx = town?.customers?.findIndex((c) => c.id === customer.id) ?? -1;
  const prefix = town?.isHQ ? 'HQ' : `Town ${(town?.index ?? 0) + 1}`;
  return `${prefix} House #${houseIdx >= 0 ? houseIdx + 1 : 1}`;
}

/**
 * Return true when `pos` is inside the Restaurant's drive-through pickup zone.
 * @param {{ x: number, y: number, z: number }} pos
 * @param {{ pickupPos: { x: number, y: number, z: number }, pickupRadius?: number }} restaurant
 * @param {number} [radius]
 */
export function isInPickupZone(pos, restaurant, radius = PLANET_RADIUS) {
  return greatCircleDistance(pos, restaurant.pickupPos, radius) <= (restaurant.pickupRadius ?? PICKUP_RADIUS);
}

/**
 * Assign one random Delivery: a Restaurant and a Customer whose great-circle
 * distance is inside [DELIVERY_MIN_DISTANCE, DELIVERY_MAX_DISTANCE] (0.5-2.5 km).
 * @param {ReturnType<import('./planetGenerator.js').generatePlanetLayout>} layout
 * @param {() => number} rand
 * @param {{
 *   sequence?: number,
 *   previousCustomerId?: string | null,
 *   radius?: number,
 *   minDistance?: number,
 *   maxDistance?: number,
 * }} [opts]
 */
export function assignDelivery(layout, rand, opts = {}) {
  const radius = opts.radius ?? layout.radius ?? PLANET_RADIUS;
  const minDistance = opts.minDistance ?? DELIVERY_MIN_DISTANCE;
  const maxDistance = opts.maxDistance ?? DELIVERY_MAX_DISTANCE;
  const sequence = opts.sequence ?? 1;
  const previousCustomerId = opts.previousCustomerId ?? null;

  const eligibleTowns = [];
  for (const town of layout.towns) {
    const validCustomers = [];
    for (const customer of layout.customers) {
      const dist = greatCircleDistance(town.restaurant.pickupPos, customer.doorPos, radius);
      if (dist >= minDistance && dist <= maxDistance) {
        validCustomers.push({ customer, dist });
      }
    }
    if (validCustomers.length > 0) {
      eligibleTowns.push({ town, validCustomers });
    }
  }

  if (eligibleTowns.length === 0) {
    throw new Error(`No Restaurant/Customer pairs within ${minDistance}-${maxDistance} m`);
  }

  const chosenTownEntry = eligibleTowns[Math.floor(rand() * eligibleTowns.length)];
  const nonRepeat = previousCustomerId
    ? chosenTownEntry.validCustomers.filter((c) => c.customer.id !== previousCustomerId)
    : chosenTownEntry.validCustomers;
  const pool = nonRepeat.length > 0 ? nonRepeat : chosenTownEntry.validCustomers;
  const chosen = pool[Math.floor(rand() * pool.length)];
  const food = DELIVERY_FOODS[Math.floor(rand() * DELIVERY_FOODS.length)];
  const tip = rand() * TIP_MAX;

  const town = chosenTownEntry.town;
  const customer = chosen.customer;
  let modifier =
    sequence < DELIVERY_MODIFIER_START_SEQUENCE
      ? 'plain'
      : opts.modifier && DELIVERY_MODIFIERS[opts.modifier]
        ? opts.modifier
        : rollDeliveryModifier(sequence, rand);

  const buildStop = (c) => ({
    id: c.id,
    location: c.location,
    townId: c.townId ?? null,
    name: customerLabel(c, layout),
    gatePos: c.gatePos,
    doorPos: c.doorPos,
    dropOffRadius: c.dropOffRadius,
  });

  const stop1 = buildStop(customer);
  const stops = [stop1];
  const legDistances = [chosen.dist];
  let totalDistance = chosen.dist;

  if (modifier === 'double') {
    const otherCustomers = layout.customers.filter((c) => c.id !== customer.id);
    if (otherCustomers.length === 0) {
      modifier = 'plain';
    } else {
      const inRange = [];
      const allOthers = [];
      for (const c of otherCustomers) {
        const dist2 = greatCircleDistance(customer.doorPos, c.doorPos, radius);
        const entry = { customer: c, dist: dist2 };
        allOthers.push(entry);
        if (dist2 >= minDistance && dist2 <= maxDistance) {
          inRange.push(entry);
        }
      }
      const stop2Pool = inRange.length > 0 ? inRange : allOthers;
      const chosenStop2 = stop2Pool[Math.floor(rand() * stop2Pool.length)];
      stops.push(buildStop(chosenStop2.customer));
      legDistances.push(chosenStop2.dist);
      totalDistance += chosenStop2.dist;
    }
  }

  return {
    id: sequence,
    phase: 'pickup',
    modifier,
    food,
    restaurant: {
      id: town.restaurant.id,
      townId: town.id,
      isHQ: town.isHQ,
      name: restaurantLabel(town),
      pos: town.restaurant.pos,
      pickupPos: town.restaurant.pickupPos,
      pickupRadius: town.restaurant.pickupRadius ?? PICKUP_RADIUS,
    },
    customer: stop1,
    stops,
    stopIndex: 0,
    legDistances,
    distance: totalDistance,
    tip,
    freshness: 1,
    freshnessDuration: freshnessDurationForDistance(totalDistance),
    dropoffElapsed: 0,
  };
}

/**
 * Create the Run's Delivery state and assign the first Delivery immediately.
 * @param {ReturnType<import('./planetGenerator.js').generatePlanetLayout>} layout
 * @param {number} seed
 * @param {number} [radius]
 */
export function createDeliveryState(layout, seed, radius = layout.radius ?? PLANET_RADIUS) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  const rand = mulberry32((normalizedSeed ^ 0x9e3779b9) >>> 0);
  const sequence = 1;
  const current = assignDelivery(layout, rand, { sequence, radius });
  return {
    current,
    carryingFood: false,
    completedCount: 0,
    cash: 0,
    stars: 0,
    xp: 0,
    hotStreak: 0,
    bestHotStreak: 0,
    lastPayout: null,
    sequence,
    _rand: rand,
  };
}

/**
 * Advance the active Delivery for one tick.
 * - Pickup completes when the Car (`driving === true`) enters the Restaurant's pickup zone.
 * - Drop-off completes ONLY when the player On foot (`driving === false`) enters
 *   the Customer's Drop-off zone; the Car alone cannot complete it.
 * - The next Delivery is assigned immediately on completion.
 * Mutates `state` in place.
 * @param {ReturnType<typeof createDeliveryState>} state
 * @param {{
 *   driving: boolean,
 *   carPos: { x: number, y: number, z: number },
 *   playerPos: { x: number, y: number, z: number },
 * }} pose
 * @param {ReturnType<import('./planetGenerator.js').generatePlanetLayout>} layout
 * @param {number} [radius]
 * @returns {{ event: null | 'pickup' | 'completed', completedDelivery?: ReturnType<typeof assignDelivery> }}
 */
export function stepDelivery(state, pose, layout, radius = layout.radius ?? PLANET_RADIUS) {
  const delivery = state.current;
  if (!delivery) return { event: null };

  if (delivery.phase === 'pickup') {
    if (pose.driving && isInPickupZone(pose.carPos, delivery.restaurant, radius)) {
      delivery.phase = 'dropoff';
      delivery.freshness = 1;
      delivery.dropoffElapsed = 0;
      state.carryingFood = true;
      return { event: 'pickup' };
    }
    return { event: null };
  }

  if (delivery.phase === 'dropoff') {
    const modSpec = getDeliveryModifierSpec(delivery.modifier);
    const dt = pose.dt ?? 0;
    if (dt > 0) {
      const decayMult = (pose.freshnessDecayMultiplier ?? 1) * modSpec.decayMultiplier;
      delivery.dropoffElapsed += dt * decayMult;
      const duration = delivery.freshnessDuration || freshnessDurationForDistance(delivery.distance);
      delivery.freshness = Math.max(FRESHNESS_MIN, Math.min(1, 1 - delivery.dropoffElapsed / duration));
    }
    if (!pose.driving && isInDropOffZone(pose.playerPos, delivery.customer, radius)) {
      const duration = delivery.freshnessDuration || freshnessDurationForDistance(delivery.distance);
      const isHotDrop = delivery.freshness > STARS_FRESH_THRESHOLD;
      state.hotStreak = isHotDrop ? (state.hotStreak ?? 0) + 1 : 0;
      state.bestHotStreak = Math.max(state.bestHotStreak ?? 0, state.hotStreak);
      const hotStreakMultiplier = hotStreakCashMultiplier(state.hotStreak);
      const stops = delivery.stops;
      const stopIndex = delivery.stopIndex ?? 0;
      if (Array.isArray(stops) && stopIndex + 1 < stops.length) {
        const stopCustomer = delivery.customer;
        const dropFreshness = delivery.freshness;
        delivery.freshness = Math.min(1, delivery.freshness + DOUBLE_ORDER_STOP1_FRESHNESS_RESTORE);
        delivery.dropoffElapsed = (1 - delivery.freshness) * duration;
        delivery.stopIndex = stopIndex + 1;
        delivery.customer = stops[delivery.stopIndex];
        return {
          event: 'stop1',
          stopCustomer,
          isHotDrop,
          freshness: dropFreshness,
          restoredFreshness: delivery.freshness,
          hotStreak: state.hotStreak,
          hotStreakMultiplier,
        };
      }
      const completedDelivery = delivery;
      const payout = calculateDeliveryPayout(
        completedDelivery.distance,
        completedDelivery.freshness,
        completedDelivery.tip,
        {
          cashMultiplier: pose.cashMultiplier ?? 1,
          modifier: completedDelivery.modifier,
          hotStreak: state.hotStreak,
        },
      );
      state.cash += payout.cash;
      state.stars += payout.stars;
      state.xp += payout.xp;
      state.lastPayout = payout;
      state.completedCount += 1;
      state.carryingFood = false;
      state.sequence += 1;
      state.current = assignDelivery(layout, state._rand, {
        sequence: state.sequence,
        previousCustomerId: completedDelivery.customer.id,
        radius,
      });
      return {
        event: 'completed',
        completedDelivery,
        isHotDrop,
        payout,
        hotStreak: state.hotStreak,
        hotStreakMultiplier,
      };
    }
    return { event: null };
  }

  return { event: null };
}

/**
 * Return the active leg's target info (position, name, kind, radius).
 * @param {ReturnType<typeof assignDelivery>} delivery
 */
export function activeDeliveryTarget(delivery) {
  if (!delivery) return null;
  const modifier = delivery.modifier ?? 'plain';
  const stopIndex = delivery.stopIndex ?? 0;
  const stopCount = Array.isArray(delivery.stops) && delivery.stops.length > 0 ? delivery.stops.length : 1;
  if (delivery.phase === 'pickup') {
    return {
      kind: 'pickup',
      modifier,
      stopIndex,
      stopCount,
      name: delivery.restaurant.name,
      pos: delivery.restaurant.pickupPos,
      radius: delivery.restaurant.pickupRadius,
    };
  }
  return {
    kind: 'dropoff',
    modifier,
    stopIndex,
    stopCount,
    name: delivery.customer.name,
    pos: delivery.customer.doorPos,
    radius: delivery.customer.dropOffRadius,
  };
}

/**
 * Format the HUD line naming the food and the active target.
 * @param {ReturnType<typeof assignDelivery>} delivery
 */
export function deliveryHudText(delivery) {
  if (!delivery) return '';
  if (delivery.phase === 'pickup') {
    return `Pick up ${delivery.food.name} at ${delivery.restaurant.name}`;
  }
  if (Array.isArray(delivery.stops) && delivery.stops.length > 1) {
    const stepNum = (delivery.stopIndex ?? 0) + 1;
    return `Deliver ${delivery.food.name} to ${delivery.customer.name} (Stop ${stepNum}/${delivery.stops.length})`;
  }
  return `Deliver ${delivery.food.name} to ${delivery.customer.name}`;
}

/**
 * Format the conditional Delivery modifier badge for the HUD.
 * Returns null for plain orders so the badge stays hidden.
 * @param {ReturnType<typeof assignDelivery> | null | undefined} delivery
 */
export function formatDeliveryModifierBadge(delivery) {
  const modifier = delivery?.modifier ?? 'plain';
  if (modifier === 'plain' || !DELIVERY_MODIFIERS[modifier]) return null;
  if (modifier === 'hot') return { modifier: 'hot', text: 'HOT ORDER' };
  if (modifier === 'crowded') return { modifier: 'crowded', text: 'CROWDED YARD' };
  if (modifier === 'double') {
    const total = Array.isArray(delivery.stops) && delivery.stops.length > 1 ? delivery.stops.length : 2;
    const current = Math.min(total, (delivery.stopIndex ?? 0) + 1);
    return { modifier: 'double', text: `DOUBLE ORDER ${current}/${total}` };
  }
  return null;
}

/**
 * Format the conditional Hot Streak HUD pill.
 * Hidden below Streak 2 (when multiplier is 1.0x); shows Streak and Cash multiplier at 2+.
 * @param {number} hotStreak
 */
export function formatHotStreakHud(hotStreak) {
  const streak = Math.max(0, Math.trunc(Number(hotStreak) || 0));
  if (streak < 2) return null;
  const multiplier = Math.round(hotStreakCashMultiplier(streak) * 100) / 100;
  return {
    streak,
    multiplier,
    text: `HOT STREAK ${streak} · ${multiplier.toFixed(2)}x`,
  };
}
