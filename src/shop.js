// Logic layer: four Guns, four Gear slots (3 tiers each), Town gun shop
// zone detection, shop offers/purchasing, and Gun HUD formatting (ticket #52).
// Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { COOLDOWN, VOLLEY_SPREAD_RAD } from './gun.js';

/**
 * The four Guns in upgrade order (spec #37, ticket #52).
 * Dart is the starter; upgrades cost 150, 500, and 1,500 Cash.
 */
export const GUN_TIERS = [
  {
    id: 'dart',
    name: 'Dart',
    asset: 'blaster-a',
    price: 0,
    cooldown: COOLDOWN,
    projectiles: 1,
    spreadRad: VOLLEY_SPREAD_RAD,
    piercing: 0,
    speed: 70,
    range: 60,
    rangeMultiplier: 1.0,
    damage: 1,
    description: 'Starter single-shot blaster',
  },
  {
    id: 'repeater',
    name: 'Repeater',
    asset: 'blaster-d',
    price: 150,
    cooldown: 0.13,
    projectiles: 1,
    spreadRad: VOLLEY_SPREAD_RAD,
    piercing: 0,
    speed: 75,
    range: 60,
    rangeMultiplier: 1.0,
    damage: 1,
    description: 'Fast rapid-fire blaster',
  },
  {
    id: 'scatter',
    name: 'Scatter',
    asset: 'blaster-f',
    price: 500,
    cooldown: 0.34,
    projectiles: 5,
    spreadRad: 0.16,
    piercing: 0,
    speed: 65,
    range: 33,
    rangeMultiplier: 0.55,
    damage: 1,
    description: 'Short-range 5-shot spread',
  },
  {
    id: 'heavy',
    name: 'Heavy',
    asset: 'blaster-e',
    price: 1500,
    cooldown: 0.45,
    projectiles: 1,
    spreadRad: VOLLEY_SPREAD_RAD,
    piercing: 3,
    speed: 90,
    range: 78,
    rangeMultiplier: 1.3,
    damage: 3,
    description: 'Slow, piercing, hard-hitting blaster',
  },
];

/** Prices for Gear tiers 1, 2, and 3 (spec #37, ticket #52). */
export const GEAR_PRICES = [100, 300, 800];
export const GEAR_MAX_TIER = GEAR_PRICES.length;

// Per-tier step values for each Gear slot.
export const GEAR_ENGINE_SPEED_STEP = 0.12;
export const GEAR_TIRES_GRIP_STEP = 0.15;
export const GEAR_TIRES_STEER_STEP = 0.08;
export const GEAR_ARMOR_HEALTH_STEP = 0.25;
export const GEAR_CATERING_DECAY_STEP = 0.15;
export const GEAR_CATERING_DECAY_MIN = 0.35;

export const GEAR_SLOTS = [
  {
    id: 'engine',
    name: 'Engine',
    description: '+12% Car speed and acceleration per tier',
    prices: GEAR_PRICES,
    maxTier: GEAR_MAX_TIER,
  },
  {
    id: 'tires',
    name: 'Tires',
    description: '+15% Car grip and +8% steering per tier',
    prices: GEAR_PRICES,
    maxTier: GEAR_MAX_TIER,
  },
  {
    id: 'armor',
    name: 'Armor',
    description: '+25% Car max health per tier',
    prices: GEAR_PRICES,
    maxTier: GEAR_MAX_TIER,
  },
  {
    id: 'cateringBag',
    name: 'Catering Bag',
    description: '15% slower Freshness decay per tier',
    prices: GEAR_PRICES,
    maxTier: GEAR_MAX_TIER,
  },
];

const GEAR_BY_ID = new Map(GEAR_SLOTS.map((slot) => [slot.id, slot]));

/** Great-circle radius (meters) around a Town Shop building where stopping opens it. */
export const SHOP_ZONE_RADIUS = 10;
/** Extra distance (meters) the Car must clear after closing a Shop before it can reopen. */
export const SHOP_REENTER_MARGIN = 1.5;
/** Car speed (m/s) at or below which the Car counts as stopped inside a Shop zone. */
export const SHOP_STOP_SPEED = 1.0;

/**
 * Create a fresh Run Shop/Gear state (starter Dart Gun, all Gear at tier 0).
 */
export function createShopState() {
  return {
    gunIndex: 0,
    gear: {
      engine: 0,
      tires: 0,
      armor: 0,
      cateringBag: 0,
    },
    activeShop: null,
    lastClosedShopKey: null,
  };
}

/**
 * Return the currently equipped Gun tier definition.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getEquippedGun(state) {
  const idx = Math.max(0, Math.min(GUN_TIERS.length - 1, state?.gunIndex ?? 0));
  return GUN_TIERS[idx];
}

/**
 * Return the next Gun tier available for purchase, or null when maxed.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getNextGunOffer(state) {
  const nextIdx = (state?.gunIndex ?? 0) + 1;
  return nextIdx < GUN_TIERS.length ? GUN_TIERS[nextIdx] : null;
}

/**
 * Compute active numeric gameplay modifiers from the player's installed Gear.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getGearModifiers(state) {
  const g = state?.gear ?? {};
  const tier = (id) => Math.max(0, Math.min(GEAR_MAX_TIER, g[id] ?? 0));
  return {
    carSpeedMultiplier: 1 + tier('engine') * GEAR_ENGINE_SPEED_STEP,
    carGripMultiplier: 1 + tier('tires') * GEAR_TIRES_GRIP_STEP,
    carSteerMultiplier: 1 + tier('tires') * GEAR_TIRES_STEER_STEP,
    carHealthMultiplier: 1 + tier('armor') * GEAR_ARMOR_HEALTH_STEP,
    freshnessDecayMultiplier: Math.max(
      GEAR_CATERING_DECAY_MIN,
      1 - tier('cateringBag') * GEAR_CATERING_DECAY_STEP,
    ),
  };
}

/**
 * Apply Engine and Tires Gear multipliers onto a Car stats object.
 * @param {import('./carModel.js').BASE_CAR_STATS} baseStats
 * @param {ReturnType<typeof getGearModifiers>} gearMods
 */
export function applyCarGear(baseStats, gearMods) {
  const speedMult = gearMods?.carSpeedMultiplier ?? 1;
  const gripMult = gearMods?.carGripMultiplier ?? 1;
  const steerMult = gearMods?.carSteerMultiplier ?? 1;
  if (speedMult === 1 && gripMult === 1 && steerMult === 1) return baseStats;
  return {
    ...baseStats,
    maxSpeed: baseStats.maxSpeed * speedMult,
    accel: baseStats.accel * speedMult,
    gripNormal: baseStats.gripNormal * gripMult,
    gripDrift: baseStats.gripDrift * gripMult,
    steerRate: baseStats.steerRate * steerMult,
  };
}

/**
 * Build the current Gun shop offer list: only the next Gun tier (if any)
 * plus the next tier for each Gear slot that is not yet maxed.
 * @param {ReturnType<typeof createShopState>} state
 * @param {number} cash
 */
export function getShopOffers(state, cash = 0) {
  const offers = [];
  const nextGun = getNextGunOffer(state);
  if (nextGun) {
    offers.push({
      key: `gun:${nextGun.id}`,
      kind: 'gun',
      id: nextGun.id,
      name: nextGun.name,
      tierLabel: `Gun Tier ${state.gunIndex + 2} / ${GUN_TIERS.length}`,
      price: nextGun.price,
      description: nextGun.description,
      affordable: cash >= nextGun.price,
    });
  }
  for (const slot of GEAR_SLOTS) {
    const currentTier = state.gear[slot.id] ?? 0;
    if (currentTier >= slot.maxTier) continue;
    const price = slot.prices[currentTier];
    offers.push({
      key: `gear:${slot.id}`,
      kind: 'gear',
      id: slot.id,
      name: slot.name,
      tierLabel: `Tier ${currentTier + 1} / ${slot.maxTier}`,
      price,
      description: slot.description,
      affordable: cash >= price,
    });
  }
  return offers;
}

/**
 * Purchase a Gun or Gear offer by key, spending Cash from `deliveryState`.
 * Rejects if maxed, unknown, or Cash is insufficient.
 * @param {ReturnType<typeof createShopState>} state
 * @param {{ cash: number }} deliveryState
 * @param {string} offerKey
 */
export function buyShopOffer(state, deliveryState, offerKey) {
  const cash = deliveryState?.cash ?? 0;
  if (typeof offerKey !== 'string') {
    return { bought: false, reason: 'invalid' };
  }
  if (offerKey.startsWith('gun:')) {
    const nextGun = getNextGunOffer(state);
    if (!nextGun || offerKey !== `gun:${nextGun.id}`) {
      return { bought: false, reason: 'unavailable' };
    }
    if (cash < nextGun.price) {
      return { bought: false, reason: 'insufficient-cash' };
    }
    deliveryState.cash -= nextGun.price;
    state.gunIndex += 1;
    return {
      bought: true,
      kind: 'gun',
      id: nextGun.id,
      name: nextGun.name,
      price: nextGun.price,
      remainingCash: deliveryState.cash,
    };
  }
  if (offerKey.startsWith('gear:')) {
    const slotId = offerKey.slice(5);
    const slot = GEAR_BY_ID.get(slotId);
    if (!slot) return { bought: false, reason: 'unavailable' };
    const currentTier = state.gear[slotId] ?? 0;
    if (currentTier >= slot.maxTier) {
      return { bought: false, reason: 'maxed' };
    }
    const price = slot.prices[currentTier];
    if (cash < price) {
      return { bought: false, reason: 'insufficient-cash' };
    }
    deliveryState.cash -= price;
    state.gear[slotId] = currentTier + 1;
    return {
      bought: true,
      kind: 'gear',
      id: slotId,
      name: slot.name,
      tier: currentTier + 1,
      price,
      remainingCash: deliveryState.cash,
    };
  }
  return { bought: false, reason: 'invalid' };
}

/** Shop kinds that open when the Car stops in their zone. */
export const SHOP_KINDS = new Set(['gun-shop', 'garage', 'mechanic']);

/**
 * Check whether the Car is stopped inside a Town Shop zone (gun-shop, garage, or mechanic).
 * Clears `lastClosedShopKey` once the Car leaves that shop's zone so closing
 * the Shop lets the player drive away without immediately reopening it.
 * @param {{ pos: { x: number, y: number, z: number }, vf?: number, vl?: number, wrecked?: boolean }} car
 * @param {{ towns?: Array<any> } | null} layout
 * @param {ReturnType<typeof createShopState>} shopState
 * @param {number} [planetRadius]
 */
export function findStoppedShop(car, layout, shopState, planetRadius = PLANET_RADIUS) {
  if (!car || car.wrecked || !layout || !shopState) return null;
  const towns = layout.towns ?? [];
  let insideKey = null;
  let insideShop = null;
  let stillNearLastClosed = false;

  for (let i = 0; i < towns.length; i++) {
    const town = towns[i];
    const broad = (town.padRadius ?? 100) + SHOP_ZONE_RADIUS + SHOP_REENTER_MARGIN;
    if (greatCircleDistance(car.pos, town.center, planetRadius) > broad) continue;
    const shops = town.shops ?? [];
    for (let j = 0; j < shops.length; j++) {
      const shop = shops[j];
      if (!shop || !SHOP_KINDS.has(shop.kind)) continue;
      const shopKey = `${town.id ?? i}:${shop.kind}:${j}`;
      const dist = greatCircleDistance(car.pos, shop.pos, planetRadius);
      if (shopKey === shopState.lastClosedShopKey && dist <= SHOP_ZONE_RADIUS + SHOP_REENTER_MARGIN) {
        stillNearLastClosed = true;
      }
      if (dist <= SHOP_ZONE_RADIUS) {
        insideKey = shopKey;
        insideShop = { key: shopKey, townId: town.id ?? i, kind: shop.kind, pos: shop.pos };
      }
    }
  }

  if (shopState.lastClosedShopKey && !stillNearLastClosed) {
    shopState.lastClosedShopKey = null;
  }
  if (!insideShop || insideKey === shopState.lastClosedShopKey) return null;

  const speed = Math.hypot(car.vf ?? 0, car.vl ?? 0);
  if (speed > SHOP_STOP_SPEED) return null;
  return insideShop;
}

/**
 * Format the equipped Gun name for the HUD (ticket #52).
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function formatGunHud(state) {
  const gun = getEquippedGun(state);
  return {
    id: gun.id,
    name: gun.name,
    label: 'GUN',
    text: gun.name,
  };
}
