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

/**
 * Compute Cash, Stars, and XP earned for a completed Delivery.
 * - Cash: (20 + 40 per km) * freshness * (1 + tip)
 * - Stars: 2, plus 1 above 80% Freshness
 * - XP: 50 + 20 per km
 * @param {number} distanceMeters
 * @param {number} freshness share in [0, 1]
 * @param {number} tip random tip share in [0, TIP_MAX]
 */
export function calculateDeliveryPayout(distanceMeters, freshness, tip, opts = {}) {
  const km = Math.max(0, distanceMeters) / 1000;
  const clampedFreshness = Math.max(0, Math.min(1, freshness));
  const clampedTip = Math.max(0, Math.min(TIP_MAX, tip));
  const cashMultiplier = opts?.cashMultiplier ?? 1;
  const cash = Math.round((CASH_BASE + CASH_PER_KM * km) * clampedFreshness * (1 + clampedTip) * cashMultiplier);
  const stars = STARS_BASE + (clampedFreshness > STARS_FRESH_THRESHOLD ? STARS_FRESH_BONUS : 0);
  const xp = Math.round(XP_BASE + XP_PER_KM * km);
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

  return {
    id: sequence,
    phase: 'pickup',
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
    customer: {
      id: customer.id,
      location: customer.location,
      townId: customer.townId ?? null,
      name: customerLabel(customer, layout),
      gatePos: customer.gatePos,
      doorPos: customer.doorPos,
      dropOffRadius: customer.dropOffRadius,
    },
    distance: chosen.dist,
    tip,
    freshness: 1,
    freshnessDuration: freshnessDurationForDistance(chosen.dist),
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
    const dt = pose.dt ?? 0;
    if (dt > 0) {
      const decayMult = pose.freshnessDecayMultiplier ?? 1;
      delivery.dropoffElapsed += dt * decayMult;
      const duration = delivery.freshnessDuration || freshnessDurationForDistance(delivery.distance);
      delivery.freshness = Math.max(FRESHNESS_MIN, Math.min(1, 1 - delivery.dropoffElapsed / duration));
    }
    if (!pose.driving && isInDropOffZone(pose.playerPos, delivery.customer, radius)) {
      const completedDelivery = delivery;
      const payout = calculateDeliveryPayout(
        completedDelivery.distance,
        completedDelivery.freshness,
        completedDelivery.tip,
        { cashMultiplier: pose.cashMultiplier ?? 1 },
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
      return { event: 'completed', completedDelivery, payout };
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
  if (delivery.phase === 'pickup') {
    return {
      kind: 'pickup',
      name: delivery.restaurant.name,
      pos: delivery.restaurant.pickupPos,
      radius: delivery.restaurant.pickupRadius,
    };
  }
  return {
    kind: 'dropoff',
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
  return `Deliver ${delivery.food.name} to ${delivery.customer.name}`;
}
