// Logic layer: 10-Gun catalog, four Gear slots (3 tiers each), seeded Town
// gun shop stock, zone detection, purchasing, and Gun HUD formatting (tickets #52, #81).
// Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';
import { COOLDOWN, VOLLEY_SPREAD_RAD } from './gun.js';

export const DEFAULT_GUN_ID = 'dart';
export const LEGACY_GUN_INDEX_TO_ID = ['dart', 'repeater', 'scatter', 'heavy'];

/**
 * The 10 Guns in the catalog (spec #76, ticket #81), each mapped to a distinct
 * blaster-kit asset with literal quoted strings for build-standalone bundling.
 */
export const GUN_CATALOG = [
  {
    id: 'dart',
    name: 'Dart',
    asset: 'blaster-a',
    tier: 0,
    price: 0,
    mechanic: 'single',
    trait: 'Balanced single-shot',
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
    tier: 1,
    price: 150,
    mechanic: 'rapid',
    trait: 'Fast rapid-fire',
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
    id: 'burst',
    name: 'Burst Rifle',
    asset: 'blaster-b',
    tier: 1,
    price: 250,
    mechanic: 'burst',
    trait: '3-round rapid burst',
    cooldown: 0.36,
    burstCount: 3,
    burstInterval: 0.06,
    projectiles: 1,
    spreadRad: 0.05,
    piercing: 0,
    speed: 82,
    range: 68,
    rangeMultiplier: 68 / 60,
    damage: 1,
    description: 'Crisp 3-shot burst blaster',
  },
  {
    id: 'scatter',
    name: 'Scatter',
    asset: 'blaster-f',
    tier: 2,
    price: 500,
    mechanic: 'spread',
    trait: '5-shot spread',
    cooldown: 0.34,
    projectiles: 5,
    spreadRad: 0.16,
    piercing: 0,
    speed: 65,
    range: 33,
    rangeMultiplier: 0.55,
    damage: 1,
    description: 'Short-range 5-shot spread blaster',
  },
  {
    id: 'twin',
    name: 'Twin-Shot',
    asset: 'blaster-c',
    tier: 2,
    price: 450,
    mechanic: 'twin-shot',
    trait: 'Parallel dual barrels',
    cooldown: 0.22,
    projectiles: 2,
    spreadRad: 0.03,
    lateralOffset: 0.35,
    piercing: 0,
    speed: 78,
    range: 62,
    rangeMultiplier: 62 / 60,
    damage: 1,
    description: 'Parallel twin-barrel blaster',
  },
  {
    id: 'smg',
    name: 'Rapid SMG',
    asset: 'blaster-g',
    tier: 2,
    price: 600,
    mechanic: 'rapid-smg',
    trait: 'High-rate blaster',
    cooldown: 0.075,
    projectiles: 1,
    spreadRad: 0.1,
    jitterRad: 0.05,
    piercing: 0,
    speed: 72,
    range: 48,
    rangeMultiplier: 0.8,
    damage: 0.75,
    description: 'High-rate close-quarters blaster',
  },
  {
    id: 'heavy',
    name: 'Heavy Piercer',
    asset: 'blaster-e',
    tier: 3,
    price: 1500,
    mechanic: 'piercing',
    trait: 'Pierces 3 Zombies',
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
  {
    id: 'sniper',
    name: 'Sniper',
    asset: 'blaster-h',
    tier: 3,
    price: 1200,
    mechanic: 'sniper',
    trait: 'Long-range 110 m/s',
    cooldown: 0.65,
    projectiles: 1,
    spreadRad: 0.02,
    piercing: 2,
    speed: 110,
    range: 110,
    rangeMultiplier: 110 / 60,
    damage: 4,
    description: 'Long-range high-velocity blaster',
  },
  {
    id: 'splash',
    name: 'Splash Launcher',
    asset: 'blaster-m',
    tier: 3,
    price: 1350,
    mechanic: 'splash',
    trait: 'Zombie-only blast',
    cooldown: 0.55,
    projectiles: 1,
    spreadRad: VOLLEY_SPREAD_RAD,
    piercing: 0,
    speed: 55,
    range: 52,
    rangeMultiplier: 52 / 60,
    damage: 2.5,
    splashRadius: 5.5,
    splashDamage: 2.0,
    description: 'Zombie-only splash-blast launcher',
  },
  {
    id: 'chaingun',
    name: 'Chaingun',
    asset: 'blaster-n',
    tier: 3,
    price: 1800,
    mechanic: 'chaingun',
    trait: 'Rotary rapid blaster',
    cooldown: 0.055,
    projectiles: 1,
    spreadRad: 0.12,
    jitterRad: 0.08,
    piercing: 0,
    speed: 85,
    range: 64,
    rangeMultiplier: 64 / 60,
    damage: 0.85,
    description: 'Relentless rotary rapid-fire blaster',
  },
];

/** Backward-compatible alias for the full Gun catalog. */
export const GUN_TIERS = GUN_CATALOG;

const GUN_BY_ID = new Map(GUN_CATALOG.map((gun) => [gun.id, gun]));

/**
 * Look up a Gun catalog entry by its string ID, or null if unknown.
 * @param {string | null | undefined} gunId
 */
export function getGunById(gunId) {
  if (typeof gunId !== 'string') return null;
  return GUN_BY_ID.get(gunId) ?? null;
}

/**
 * Resolve a valid catalog `gunId` from either a Shop/checkpoint object
 * (supporting legacy numeric `gunIndex`) or a raw string ID.
 * Falls back to `DEFAULT_GUN_ID` ('dart').
 * @param {string | { gunId?: string, gunIndex?: number } | null | undefined} input
 */
export function resolveGunId(input) {
  if (typeof input === 'string') {
    return GUN_BY_ID.has(input) ? input : DEFAULT_GUN_ID;
  }
  if (input && typeof input === 'object') {
    if (typeof input.gunId === 'string' && GUN_BY_ID.has(input.gunId)) {
      return input.gunId;
    }
    if (Number.isFinite(input.gunIndex)) {
      const idx = Math.max(0, Math.min(LEGACY_GUN_INDEX_TO_ID.length - 1, Math.trunc(input.gunIndex)));
      return LEGACY_GUN_INDEX_TO_ID[idx];
    }
  }
  return DEFAULT_GUN_ID;
}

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
export const GEAR_BUMPER_RAM_SLOW_STEP = 0.2;
export const GEAR_BUMPER_RAM_SLOW_MIN = 0.1;
export const GEAR_BUMPER_BRUTE_DAMAGE_STEP = 0.18;
export const GEAR_BUMPER_BRUTE_DAMAGE_MIN = 0.1;
export const GEAR_BUMPER_RAM_DAMAGE_STEP = 1;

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
  {
    id: 'bumper',
    name: 'Bumper',
    description: '-20% ram speed loss, -18% Brute collision damage, +1 ram kill damage per tier',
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
export function createShopState(seed = 0) {
  return {
    gunId: DEFAULT_GUN_ID,
    seed: (Math.trunc(Number(seed)) >>> 0),
    gear: {
      engine: 0,
      tires: 0,
      armor: 0,
      cateringBag: 0,
      bumper: 0,
    },
    activeShop: null,
    lastClosedShopKey: null,
  };
}

/**
 * Return the currently equipped Gun definition.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getEquippedGun(state) {
  return GUN_BY_ID.get(resolveGunId(state)) ?? GUN_CATALOG[0];
}

function hashTownSeed(townId, seed = 0) {
  let h = ((Math.trunc(Number(seed)) >>> 0) ^ 0x6c8e9cf5) >>> 0;
  const key = String(townId ?? 'town-0');
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Number of curated paid Guns offered at every Town Gun Shop (spec #111, ticket #122). */
export const TOWN_GUN_STOCK_SIZE = 3;

function isMidTierGun(gun) {
  return gun.tier === 1 || gun.tier === 2;
}

function isHighTierGun(gun) {
  return gun.tier === 2 || gun.tier === 3;
}

/**
 * Deterministically select 3 curated paid Guns for a Town's Gun Shop from the
 * 10-Gun catalog: at least 1 Tier 1/2 option and at least 1 Tier 2/3 option,
 * excluding the currently equipped Gun and sorted by price (spec #111, ticket #122).
 * Shuffles the full non-starter pool before filtering `equippedGunId` so buying
 * or swapping a Gun never reshuffles the Town's remaining stock.
 * @param {string | number} townId
 * @param {number} [seed]
 * @param {string | null} [equippedGunId]
 */
export function getTownGunStock(townId, seed = 0, equippedGunId = DEFAULT_GUN_ID) {
  const rand = mulberry32(hashTownSeed(townId, seed));
  const pool = GUN_CATALOG.filter((g) => g.price > 0);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const filtered = pool.filter((g) => g.id !== equippedGunId);
  const targetCount = Math.min(TOWN_GUN_STOCK_SIZE, filtered.length);
  const selected = filtered.slice(0, targetCount);
  if (selected.length === TOWN_GUN_STOCK_SIZE) {
    if (!selected.some(isMidTierGun)) {
      const mid = filtered.slice(targetCount).find(isMidTierGun);
      if (mid) selected[targetCount - 1] = mid;
    }
    if (!selected.some(isHighTierGun)) {
      const high = filtered.slice(targetCount).find(isHighTierGun);
      if (high) selected[targetCount - 1] = high;
    }
  }
  return selected.sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
}

/**
 * Return the next higher-priced Gun from the catalog, or null when at top price.
 * Kept for backward compatibility; Town Shops use `getTownGunStock`.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getNextGunOffer(state) {
  const equipped = getEquippedGun(state);
  const higher = GUN_CATALOG
    .filter((g) => g.price > equipped.price)
    .sort((a, b) => a.price - b.price);
  return higher[0] ?? null;
}

/**
 * Compute active numeric gameplay modifiers from the player's installed Gear.
 * @param {ReturnType<typeof createShopState> | null} state
 */
export function getGearModifiers(state) {
  const g = state?.gear ?? {};
  const tier = (id) => Math.max(0, Math.min(GEAR_MAX_TIER, g[id] ?? 0));
  const bumperTier = tier('bumper');
  return {
    carSpeedMultiplier: 1 + tier('engine') * GEAR_ENGINE_SPEED_STEP,
    carGripMultiplier: 1 + tier('tires') * GEAR_TIRES_GRIP_STEP,
    carSteerMultiplier: 1 + tier('tires') * GEAR_TIRES_STEER_STEP,
    carHealthMultiplier: 1 + tier('armor') * GEAR_ARMOR_HEALTH_STEP,
    freshnessDecayMultiplier: Math.max(
      GEAR_CATERING_DECAY_MIN,
      1 - tier('cateringBag') * GEAR_CATERING_DECAY_STEP,
    ),
    ramSpeedLossMultiplier: Math.max(
      GEAR_BUMPER_RAM_SLOW_MIN,
      Number((1 - bumperTier * GEAR_BUMPER_RAM_SLOW_STEP).toFixed(4)),
    ),
    bruteDamageMultiplier: Math.max(
      GEAR_BUMPER_BRUTE_DAMAGE_MIN,
      Number((1 - bumperTier * GEAR_BUMPER_BRUTE_DAMAGE_STEP).toFixed(4)),
    ),
    ramBonusDamage: bumperTier * GEAR_BUMPER_RAM_DAMAGE_STEP,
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

const GEAR_STAT_DELTAS = {
  engine: [
    { label: 'SPD', delta: '+12%', positive: true },
    { label: 'ACC', delta: '+12%', positive: true },
  ],
  tires: [
    { label: 'GRIP', delta: '+15%', positive: true },
    { label: 'STEER', delta: '+8%', positive: true },
  ],
  armor: [{ label: 'HEALTH', delta: '+25%', positive: true }],
  cateringBag: [{ label: 'DECAY', delta: '-15%', positive: true }],
  bumper: [
    { label: 'RAM SLOW', delta: '-20%', positive: true },
    { label: 'BRUTE DMG', delta: '-18%', positive: true },
    { label: 'RAM DMG', delta: '+1', positive: true },
  ],
};

function gunVolleyDamage(gun) {
  return gun.damage * (gun.projectiles ?? 1) * (gun.burstCount ?? 1);
}

function formatSignedNumber(diff, unit = '') {
  const rounded = Math.round(diff * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}${unit}`;
}

function buildGunStatDeltas(gun, equipped) {
  const deltas = [];
  const dmgDiff = gunVolleyDamage(gun) - gunVolleyDamage(equipped);
  if (Math.abs(dmgDiff) >= 0.1) {
    deltas.push({ label: 'DMG', delta: formatSignedNumber(dmgDiff), positive: dmgDiff > 0 });
  }
  const rofDiff = 1 / gun.cooldown - 1 / equipped.cooldown;
  if (Math.abs(rofDiff) >= 0.2) {
    deltas.push({ label: 'ROF', delta: formatSignedNumber(rofDiff, '/s'), positive: rofDiff > 0 });
  }
  const rangeDiff = gun.range - equipped.range;
  if (Math.abs(rangeDiff) >= 1) {
    deltas.push({ label: 'RNG', delta: formatSignedNumber(rangeDiff, 'm'), positive: rangeDiff > 0 });
  }
  if ((gun.piercing ?? 0) > (equipped.piercing ?? 0)) {
    deltas.push({ label: 'PIERCE', delta: `+${gun.piercing - (equipped.piercing ?? 0)}`, positive: true });
  }
  if (gun.splashRadius > 0) {
    deltas.push({ label: 'BLAST', delta: `${gun.splashRadius}m`, positive: true });
  }
  if (deltas.length === 0) {
    deltas.push({ label: 'DMG', delta: `${gunVolleyDamage(gun)}`, positive: null });
  }
  return deltas;
}

/**
 * Build the current Gun shop offer list: 3 deterministically curated Guns
 * for the Town (excluding the currently equipped Gun, sorted by price) plus
 * the next tier for each Gear slot that is not yet maxed (tickets #81, #122).
 * @param {ReturnType<typeof createShopState>} state
 * @param {number} [cash]
 * @param {{ townId?: string | number, seed?: number }} [opts]
 */
export function getShopOffers(state, cash = 0, opts = {}) {
  const offers = [];
  const equipped = getEquippedGun(state);
  const equippedId = equipped.id;
  const townId = opts.townId ?? state?.activeShop?.townId ?? 'town-0';
  const seed = opts.seed ?? state?.seed ?? 0;
  const gunStock = getTownGunStock(townId, seed, equippedId);
  for (const gun of gunStock) {
    offers.push({
      key: `gun:${gun.id}`,
      kind: 'gun',
      id: gun.id,
      name: gun.name,
      tierLabel: `Tier ${gun.tier} Gun · ${gun.trait}`,
      price: gun.price,
      description: gun.description,
      statDeltas: buildGunStatDeltas(gun, equipped),
      affordable: cash >= gun.price,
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
      statDeltas: (GEAR_STAT_DELTAS[slot.id] ?? []).map((d) => ({ ...d })),
      affordable: cash >= price,
    });
  }
  return offers;
}

/**
 * Purchase a Gun or Gear offer by key, spending Cash from `deliveryState`.
 * Rejects if maxed, unknown, unstocked at the active Town, already equipped,
 * or Cash is insufficient.
 * @param {ReturnType<typeof createShopState>} state
 * @param {{ cash: number }} deliveryState
 * @param {string} offerKey
 * @param {{ townId?: string | number, seed?: number }} [opts]
 */
export function buyShopOffer(state, deliveryState, offerKey, opts = {}) {
  const cash = deliveryState?.cash ?? 0;
  if (typeof offerKey !== 'string') {
    return { bought: false, reason: 'invalid' };
  }
  if (offerKey.startsWith('gun:')) {
    const gunId = offerKey.slice(4);
    const gun = getGunById(gunId);
    if (!gun || gun.price <= 0) {
      return { bought: false, reason: 'unavailable' };
    }
    const equippedId = resolveGunId(state);
    if (gun.id === equippedId) {
      return { bought: false, reason: 'already-equipped' };
    }
    const townId = opts.townId ?? state?.activeShop?.townId ?? null;
    if (townId !== null && townId !== undefined) {
      const seed = opts.seed ?? state?.seed ?? 0;
      const stocked = getTownGunStock(townId, seed, equippedId);
      if (!stocked.some((g) => g.id === gun.id)) {
        return { bought: false, reason: 'unavailable' };
      }
    }
    if (cash < gun.price) {
      return { bought: false, reason: 'insufficient-cash' };
    }
    deliveryState.cash -= gun.price;
    state.gunId = gun.id;
    return {
      bought: true,
      kind: 'gun',
      id: gun.id,
      name: gun.name,
      price: gun.price,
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
