// Logic layer: Driver Level, XP from Deliveries and Zombie kills, 12-Perk
// pool (5 levels each), Perk modifiers, coin drops, and Driver Level HUD
// formatting (ticket #51). Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';

/** XP cost multiplier: next level costs XP_PER_LEVEL_FACTOR * currentLevel. */
export const XP_PER_LEVEL_FACTOR = 100;
/** Maximum level for each Perk before it leaves the pool. */
export const PERK_MAX_LEVEL = 5;
/** Default number of Perks offered on each Driver Level up. */
export const PERK_OFFER_COUNT = 3;
/** XP earned per Zombie kill by type (spec #37, ticket #51). */
export const ZOMBIE_KILL_XP = {
  walker: 3,
  runner: 5,
  spitter: 8,
  bomber: 12,
  brute: 25,
};

/** Coin drop chance per Zombie kill by type. */
export const COIN_DROP_CHANCE = {
  walker: 0.25,
  runner: 0.35,
  spitter: 0.45,
  bomber: 0.6,
  brute: 1.0,
};
/** Base Cash value of a dropped coin per Zombie type (kills pay far less than Deliveries). */
export const COIN_VALUES = {
  walker: 2,
  runner: 3,
  spitter: 5,
  bomber: 8,
  brute: 10,
};
/** Base great-circle radius (meters) for collecting dropped coins. */
export const COIN_BASE_PICKUP_RADIUS = 2.5;
/** Maximum active coin drops on the Planet at once. */
export const COIN_MAX_COUNT = 80;
/** Logical asset name for dropped coins (Kenney Toy Car Kit). */
export const COIN_ASSET = 'item-coin-gold';

// Per-level step values for each of the 12 Perks.
export const PERK_GUN_DAMAGE_STEP = 0.25;
export const PERK_FIRE_RATE_STEP = 0.15;
export const PERK_SHOT_RANGE_STEP = 0.25;
export const PERK_CAR_SPEED_STEP = 0.10;
export const PERK_CAR_HEALTH_STEP = 0.20;
export const PERK_ON_FOOT_SPEED_STEP = 0.12;
export const PERK_PICKUP_RADIUS_STEP = 0.40;
export const PERK_FRESHNESS_DECAY_STEP = 0.15;
export const PERK_FRESHNESS_DECAY_MIN = 0.25;
export const PERK_CASH_BONUS_STEP = 0.15;

const PROGRESSION_SEED_SALT = 0x6b3e9a21;

/**
 * The 12 in-Run Perks offered on Driver Level up (ticket #51).
 * Each has PERK_MAX_LEVEL (5) levels and leaves the pool when maxed.
 */
export const PERKS = [
  { id: 'gunDamage', name: 'Gun Damage', description: '+25% Gun damage per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'fireRate', name: 'Fire Rate', description: '+15% Gun fire rate per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'extraProjectile', name: 'Extra Projectile', description: '+1 projectile per shot', maxLevel: PERK_MAX_LEVEL },
  { id: 'piercing', name: 'Piercing', description: '+1 Zombie pierced per shot', maxLevel: PERK_MAX_LEVEL },
  { id: 'shotRange', name: 'Shot Range', description: '+25% shot range per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'carSpeed', name: 'Car Speed', description: '+10% Car speed per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'carHealth', name: 'Car Health', description: '+20% Car max health per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'extraHeart', name: 'Extra Heart', description: '+1 max Heart and heal 1 Heart', maxLevel: PERK_MAX_LEVEL },
  { id: 'onFootSpeed', name: 'On-Foot Speed', description: '+12% On-foot speed per level', maxLevel: PERK_MAX_LEVEL },
  { id: 'pickupRadius', name: 'Pickup Radius', description: '+40% coin pickup radius', maxLevel: PERK_MAX_LEVEL },
  { id: 'slowerFreshnessDecay', name: 'Insulated Bag', description: '15% slower Freshness decay', maxLevel: PERK_MAX_LEVEL },
  { id: 'cashBonus', name: 'Cash Bonus', description: '+15% Cash from Deliveries and coins', maxLevel: PERK_MAX_LEVEL },
];

const PERK_BY_ID = new Map(PERKS.map((p) => [p.id, p]));

/**
 * XP required to advance from `level` to `level + 1`: 100 * current level.
 * @param {number} level
 */
export function xpForNextLevel(level) {
  const lv = Math.max(1, Math.floor(level));
  return lv * XP_PER_LEVEL_FACTOR;
}

/**
 * XP earned for killing a Zombie of `type`.
 * @param {'walker' | 'runner' | 'brute'} type
 */
export function xpForZombieKill(type) {
  return ZOMBIE_KILL_XP[type] ?? ZOMBIE_KILL_XP.walker;
}

/**
 * Create a fresh Run progression state (Driver Level 1, 0 XP, no Perks, no coins).
 * @param {number} [seed]
 */
export function createProgressionState(seed = 1, opts = {}) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  const perkOfferCount = Math.max(1, Math.floor(Number(opts?.perkOfferCount) || PERK_OFFER_COUNT));
  return {
    level: 1,
    xp: 0,
    totalXp: 0,
    xpToNext: xpForNextLevel(1),
    pendingLevels: 0,
    perkOfferCount,
    activeOffer: null,
    perks: {},
    coins: [],
    coinsCollected: 0,
    coinCashEarned: 0,
    nextCoinId: 1,
    _rand: mulberry32((normalizedSeed ^ PROGRESSION_SEED_SALT) >>> 0),
  };
}

/**
 * Roll up to `count` distinct non-maxed Perks from the 12-Perk pool.
 * Returns null when every Perk is maxed.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {number} [count]
 */
export function rollPerkOffer(state, count = PERK_OFFER_COUNT) {
  const eligible = PERKS.filter((p) => (state.perks[p.id] ?? 0) < p.maxLevel);
  if (eligible.length === 0) return null;
  const pool = eligible.slice();
  // Fisher-Yates partial shuffle using the Run's seeded RNG.
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(state._rand() * (pool.length - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, n).map((p) => {
    const currentLevel = state.perks[p.id] ?? 0;
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      currentLevel,
      nextLevel: currentLevel + 1,
      maxLevel: p.maxLevel,
    };
  });
}

function refreshActiveOffer(state) {
  if (state.pendingLevels <= 0) {
    state.activeOffer = null;
    return;
  }
  const offer = rollPerkOffer(state, state.perkOfferCount ?? PERK_OFFER_COUNT);
  if (offer) {
    state.activeOffer = offer;
  } else {
    state.pendingLevels = 0;
    state.activeOffer = null;
  }
}

/**
 * Award XP to the Driver Level, advancing one or more levels if thresholds are
 * crossed and rolling a Perk offer if Perks remain in the pool.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {number} amount
 */
export function addXp(state, amount) {
  const gain = Math.max(0, Math.round(amount));
  if (gain <= 0) {
    return { leveledUp: false, levelsGained: 0, offer: state.activeOffer };
  }
  state.xp += gain;
  state.totalXp += gain;
  let levelsGained = 0;
  while (state.xp >= state.xpToNext) {
    state.xp -= state.xpToNext;
    state.level += 1;
    state.xpToNext = xpForNextLevel(state.level);
    state.pendingLevels += 1;
    levelsGained += 1;
  }
  if (state.pendingLevels > 0 && !state.activeOffer) {
    refreshActiveOffer(state);
  }
  return { leveledUp: levelsGained > 0, levelsGained, offer: state.activeOffer };
}

/**
 * Choose one of the currently offered Perks, increment its level, and either
 * roll the next queued offer or clear `activeOffer` so play resumes.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {string} perkId
 */
export function choosePerk(state, perkId) {
  if (!state.activeOffer) {
    throw new Error('No active Perk offer to choose from');
  }
  const offered = state.activeOffer.find((p) => p.id === perkId);
  if (!offered) {
    throw new RangeError(`Perk "${perkId}" is not in the current offer`);
  }
  const def = PERK_BY_ID.get(perkId);
  const current = state.perks[perkId] ?? 0;
  const newLevel = Math.min(def.maxLevel, current + 1);
  state.perks[perkId] = newLevel;
  state.pendingLevels = Math.max(0, state.pendingLevels - 1);
  refreshActiveOffer(state);
  return { chosen: def, newLevel, nextOffer: state.activeOffer };
}

/**
 * Compute active numeric gameplay modifiers from the Run's chosen Perks.
 * @param {ReturnType<typeof createProgressionState> | { perks?: Record<string, number> } | null} state
 */
export function getPerkModifiers(state) {
  const p = state?.perks ?? {};
  const lvl = (id) => Math.max(0, Math.min(PERK_MAX_LEVEL, p[id] ?? 0));
  const fireRateMultiplier = 1 + lvl('fireRate') * PERK_FIRE_RATE_STEP;
  return {
    gunDamageMultiplier: 1 + lvl('gunDamage') * PERK_GUN_DAMAGE_STEP,
    fireRateMultiplier,
    cooldownMultiplier: 1 / fireRateMultiplier,
    extraProjectiles: lvl('extraProjectile'),
    piercing: lvl('piercing'),
    shotRangeMultiplier: 1 + lvl('shotRange') * PERK_SHOT_RANGE_STEP,
    carSpeedMultiplier: 1 + lvl('carSpeed') * PERK_CAR_SPEED_STEP,
    carHealthMultiplier: 1 + lvl('carHealth') * PERK_CAR_HEALTH_STEP,
    extraHearts: lvl('extraHeart'),
    onFootSpeedMultiplier: 1 + lvl('onFootSpeed') * PERK_ON_FOOT_SPEED_STEP,
    pickupRadiusMultiplier: 1 + lvl('pickupRadius') * PERK_PICKUP_RADIUS_STEP,
    freshnessDecayMultiplier: Math.max(
      PERK_FRESHNESS_DECAY_MIN,
      1 - lvl('slowerFreshnessDecay') * PERK_FRESHNESS_DECAY_STEP,
    ),
    cashMultiplier: 1 + lvl('cashBonus') * PERK_CASH_BONUS_STEP,
  };
}

/**
 * Apply Perk-scaled Car speed and health stats onto a base Car stats object.
 * @param {import('./carModel.js').BASE_CAR_STATS} baseStats
 * @param {ReturnType<typeof getPerkModifiers>} mods
 */
export function applyCarSpeedPerk(baseStats, mods) {
  const mult = mods?.carSpeedMultiplier ?? 1;
  if (mult === 1) return baseStats;
  return {
    ...baseStats,
    maxSpeed: baseStats.maxSpeed * mult,
    accel: baseStats.accel * mult,
  };
}

function applyMaxPoolBonus(entity, currentKey, maxKey, targetMax, canHeal) {
  const delta = targetMax - entity[maxKey];
  if (delta === 0) return entity;
  entity[maxKey] = targetMax;
  if (canHeal && delta > 0) {
    entity[currentKey] = Math.min(entity[maxKey], entity[currentKey] + delta);
  } else if (entity[currentKey] > entity[maxKey]) {
    entity[currentKey] = entity[maxKey];
  }
  return entity;
}

/**
 * Apply the Car Health Perk multiplier to a Car's maxHealth, adding any gained
 * headroom to its current health when the Car is not a Wreck.
 * @param {{ health: number, maxHealth: number, wrecked?: boolean, stats?: { maxHealth?: number } }} car
 * @param {number} baseMaxHealth
 * @param {ReturnType<typeof getPerkModifiers>} mods
 */
export function applyCarHealthPerk(car, baseMaxHealth, mods) {
  const mult = mods?.carHealthMultiplier ?? 1;
  return applyMaxPoolBonus(car, 'health', 'maxHealth', Math.round(baseMaxHealth * mult), !car.wrecked);
}

/**
 * Apply the Extra Heart Perk to the On-foot player's maxHearts, healing any
 * newly added Hearts immediately while the player is alive.
 * @param {{ hearts: number, maxHearts: number, dead?: boolean }} player
 * @param {number} baseMaxHearts
 * @param {ReturnType<typeof getPerkModifiers>} mods
 */
export function applyExtraHeartPerk(player, baseMaxHearts, mods) {
  const extra = mods?.extraHearts ?? 0;
  return applyMaxPoolBonus(player, 'hearts', 'maxHearts', baseMaxHearts + extra, !player.dead);
}

/**
 * Spawn a coin drop at `pos` with `value`, enforcing COIN_MAX_COUNT.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [value]
 */
export function spawnCoin(state, pos, value = COIN_VALUES.walker) {
  const coin = {
    id: state.nextCoinId++,
    pos: { x: pos.x, y: pos.y, z: pos.z },
    value,
  };
  state.coins.push(coin);
  if (state.coins.length > COIN_MAX_COUNT) {
    state.coins.shift();
  }
  return coin;
}

/**
 * Occasionally drop a small coin where a killed Zombie fell.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {{ type: string, pos: { x: number, y: number, z: number } }} zombie
 */
export function maybeDropCoin(state, zombie, opts = {}) {
  if (!zombie || !zombie.pos) return null;
  const baseChance = COIN_DROP_CHANCE[zombie.type] ?? COIN_DROP_CHANCE.walker;
  const chance = Math.min(1, baseChance * (opts?.dropChanceMultiplier ?? 1));
  if (state._rand() >= chance) return null;
  const baseValue = COIN_VALUES[zombie.type] ?? COIN_VALUES.walker;
  const value = Math.max(1, Math.round(baseValue * (opts?.valueMultiplier ?? 1)));
  return spawnCoin(state, zombie.pos, value);
}

/**
 * Collect any dropped coins within the effective pickup radius of `collectorPos`.
 * Applies the Pickup Radius and Cash Bonus Perks.
 * @param {ReturnType<typeof createProgressionState>} state
 * @param {{ x: number, y: number, z: number }} collectorPos
 * @param {number} [planetRadius]
 */
export function collectCoins(state, collectorPos, planetRadius = PLANET_RADIUS, opts = {}) {
  if (!state.coins || state.coins.length === 0) {
    return { collected: [], cashEarned: 0 };
  }
  const mods = getPerkModifiers(state);
  const pickupRadius =
    COIN_BASE_PICKUP_RADIUS * mods.pickupRadiusMultiplier * (opts.pickupRadiusMultiplier ?? 1);
  const collected = [];
  let cashEarned = 0;
  for (let i = state.coins.length - 1; i >= 0; i--) {
    const c = state.coins[i];
    if (greatCircleDistance(collectorPos, c.pos, planetRadius) <= pickupRadius) {
      state.coins.splice(i, 1);
      const value = Math.round(c.value * mods.cashMultiplier);
      collected.push({ ...c, cashValue: value });
      cashEarned += value;
    }
  }
  if (collected.length > 0) {
    state.coinsCollected += collected.length;
    state.coinCashEarned += cashEarned;
  }
  return { collected, cashEarned };
}

/**
 * Format the Driver Level bar for the HUD (ticket #51).
 * @param {ReturnType<typeof createProgressionState>} state
 */
export function formatLevelHud(state) {
  const level = Math.max(1, state?.level ?? 1);
  const xpToNext = Math.max(1, state?.xpToNext ?? xpForNextLevel(level));
  const xp = Math.max(0, state?.xp ?? 0);
  const fraction = Math.max(0, Math.min(1, xp / xpToNext));
  return {
    level,
    xp,
    xpToNext,
    fraction,
    label: `LVL ${level}`,
    text: `${xp} / ${xpToNext} XP`,
  };
}
