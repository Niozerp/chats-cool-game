// Logic layer: Driver Level, XP from Deliveries and Zombie kills, 12-Perk
// pool (5 levels each), Perk modifiers, coin drops, and Driver Level HUD
// formatting (ticket #51). Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';

/** XP cost multiplier: next level costs XP_PER_LEVEL_FACTOR * currentLevel. */
export const XP_PER_LEVEL_FACTOR = 100;
/** Maximum level for each core stat Perk before it leaves the pool. */
export const PERK_MAX_LEVEL = 5;
/** Maximum level for each Behavior Perk before it leaves the pool (spec #111, ticket #124). */
export const BEHAVIOR_PERK_MAX_LEVEL = 3;
/** Default number of Perks offered on each Driver Level up. */
export const PERK_OFFER_COUNT = 3;
/** Base Cash cost for the first Level-Up Perk reroll in a Run (doubles each reroll). */
export const REROLL_BASE_COST = 25;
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

// Exact 3-rank Behavior Perk tuning tables (spec #111, ticket #124).
export const DRIFT_SHOCKWAVE_RANKS = Object.freeze([
  Object.freeze({ radius: 6, damage: 3 }),
  Object.freeze({ radius: 8, damage: 5 }),
  Object.freeze({ radius: 10, damage: 8 }),
]);
export const BUMPER_BOUNTY_RANKS = Object.freeze([
  Object.freeze({ cash: 3, xp: 2 }),
  Object.freeze({ cash: 6, xp: 4 }),
  Object.freeze({ cash: 10, xp: 6 }),
]);
export const CHAIN_POP_RANKS = Object.freeze([
  Object.freeze({ chance: 0.2, radius: 4, damage: 2 }),
  Object.freeze({ chance: 0.35, radius: 5, damage: 3 }),
  Object.freeze({ chance: 0.5, radius: 6, damage: 4 }),
]);
export const ROOF_TURRET_RANKS = Object.freeze([
  Object.freeze({ range: 18, interval: 2.0 }),
  Object.freeze({ range: 18, interval: 1.4 }),
  Object.freeze({ range: 18, interval: 0.9 }),
]);
export const QUICK_DASH_RANKS = Object.freeze([
  Object.freeze({ duration: 0.35, speedMultiplier: 1.8, cooldown: 5.0, invuln: false }),
  Object.freeze({ duration: 0.35, speedMultiplier: 1.8, cooldown: 3.8, invuln: false }),
  Object.freeze({ duration: 0.35, speedMultiplier: 1.8, cooldown: 2.6, invuln: true }),
]);
export const PIT_CREW_RANKS = Object.freeze([
  Object.freeze({ refillSpeedBonus: 0.25, hotDeliveryHeal: 10 }),
  Object.freeze({ refillSpeedBonus: 0.5, hotDeliveryHeal: 20 }),
  Object.freeze({ refillSpeedBonus: 0.75, hotDeliveryHeal: 30 }),
]);

export const DEFAULT_UNLOCKED_BEHAVIOR_PERKS = Object.freeze([
  'driftShockwave',
  'bumperBounty',
  'roofTurret',
  'quickDash',
]);
export const MILESTONE_LOCKED_PERKS = Object.freeze(['chainPop', 'pitCrew']);

/**
 * The 12 core stat Perks offered on Driver Level up (ticket #51).
 * Each has PERK_MAX_LEVEL (5) levels and leaves the pool when maxed.
 */
export const STAT_PERKS = [
  { id: 'gunDamage', name: 'Gun Damage', category: 'stat', description: '+25% Gun damage per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'fireRate', name: 'Fire Rate', category: 'stat', description: '+15% Gun fire rate per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'extraProjectile', name: 'Extra Projectile', category: 'stat', description: '+1 projectile per shot', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'piercing', name: 'Piercing', category: 'stat', description: '+1 Zombie pierced per shot', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'shotRange', name: 'Shot Range', category: 'stat', description: '+25% shot range per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'carSpeed', name: 'Car Speed', category: 'stat', description: '+10% Car speed per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'carHealth', name: 'Car Health', category: 'stat', description: '+20% Car max health per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'extraHeart', name: 'Extra Heart', category: 'stat', description: '+1 max Heart and heal 1 Heart', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'onFootSpeed', name: 'On-Foot Speed', category: 'stat', description: '+12% On-foot speed per level', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'pickupRadius', name: 'Pickup Radius', category: 'stat', description: '+40% Cash pickup radius', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'slowerFreshnessDecay', name: 'Insulated Bag', category: 'stat', description: '15% slower Freshness decay', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
  { id: 'cashBonus', name: 'Cash Bonus', category: 'stat', description: '+15% Cash from Deliveries and drops', maxLevel: PERK_MAX_LEVEL, unlockMilestone: null },
];

/**
 * The 6 three-rank Behavior Perks offered alongside core stat Perks (spec #111, ticket #124).
 * `chainPop` and `pitCrew` remain locked until unlocked via career Milestones.
 */
export const BEHAVIOR_PERKS = [
  {
    id: 'driftShockwave',
    name: 'Drift Shockwave',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: null,
    description: 'Tier-2 Drift Boost blasts nearby Zombies with damage + knockback',
    rankDescription(rank) {
      const r = DRIFT_SHOCKWAVE_RANKS[Math.max(0, Math.min(2, rank - 1))];
      return `Tier-2 Drift Boost blasts Zombies in ${r.radius} m for ${r.damage} dmg + knockback`;
    },
  },
  {
    id: 'bumperBounty',
    name: 'Bumper Bounty',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: null,
    description: 'Ram kills drop bonus Cash and Driver Level XP',
    rankDescription(rank) {
      const r = BUMPER_BOUNTY_RANKS[Math.max(0, Math.min(2, rank - 1))];
      return `Ram kills drop +$${r.cash} Cash and +${r.xp} XP`;
    },
  },
  {
    id: 'chainPop',
    name: 'Chain Pop',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: 'bigGameDriver',
    description: 'Killed Zombies have a chance to pop nearby Zombies',
    rankDescription(rank) {
      const r = CHAIN_POP_RANKS[Math.max(0, Math.min(2, rank - 1))];
      return `${Math.round(r.chance * 100)}% chance on kill to pop Zombies in ${r.radius} m for ${r.damage} dmg`;
    },
  },
  {
    id: 'roofTurret',
    name: 'Roof Turret',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: null,
    description: 'While On foot near your Car, the Car Gun fires cover bursts',
    rankDescription(rank) {
      const r = ROOF_TURRET_RANKS[Math.max(0, Math.min(2, rank - 1))];
      return `On foot within ${r.range} m of Car: Car Gun fires cover burst every ${r.interval.toFixed(1)} s`;
    },
  },
  {
    id: 'quickDash',
    name: 'Quick Dash',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: null,
    description: 'Tap Handbrake On foot for a rapid sprint burst',
    rankDescription(rank) {
      const r = QUICK_DASH_RANKS[Math.max(0, Math.min(2, rank - 1))];
      const invulnText = r.invuln ? ' + brief invuln' : '';
      return `Tap Handbrake On foot: 0.35 s +80% sprint (${r.cooldown.toFixed(1)} s CD${invulnText})`;
    },
  },
  {
    id: 'pitCrew',
    name: 'Pit Crew',
    category: 'behavior',
    maxLevel: BEHAVIOR_PERK_MAX_LEVEL,
    unlockMilestone: 'hotHands',
    description: 'Faster Car Heart refill and Car health heal on hot Deliveries',
    rankDescription(rank) {
      const r = PIT_CREW_RANKS[Math.max(0, Math.min(2, rank - 1))];
      return `+${Math.round(r.refillSpeedBonus * 100)}% faster Car Heart refill + heal ${r.hotDeliveryHeal} Car health on hot Delivery`;
    },
  },
];

/** Full 18-Perk catalog (12 core stat Perks + 6 Behavior Perks). */
export const PERKS = [...STAT_PERKS, ...BEHAVIOR_PERKS];

const PERK_BY_ID = new Map(PERKS.map((p) => [p.id, p]));

export function getPerkById(perkId) {
  return PERK_BY_ID.get(perkId) ?? null;
}

/**
 * Resolve the list of unlocked Behavior Perk IDs from persisted meta state.
 * 4 Behavior Perks are unlocked by default; `chainPop` and `pitCrew` unlock via Milestones.
 */
export function getUnlockedBehaviorPerks(metaState = null) {
  const unlocked = [...DEFAULT_UNLOCKED_BEHAVIOR_PERKS];
  const unlockedPerks = Array.isArray(metaState?.milestones?.unlockedPerks)
    ? metaState.milestones.unlockedPerks
    : [];
  const claimed = Array.isArray(metaState?.milestones?.claimed) ? metaState.milestones.claimed : [];
  const bossesDefeated = Number(metaState?.career?.bossesDefeated ?? 0);
  const bestHotStreak = Number(metaState?.career?.bestHotStreak ?? 0);
  if (unlockedPerks.includes('chainPop') || claimed.includes('bigGameDriver') || bossesDefeated >= 1) {
    unlocked.push('chainPop');
  }
  if (unlockedPerks.includes('pitCrew') || claimed.includes('hotHands') || bestHotStreak >= 5) {
    unlocked.push('pitCrew');
  }
  return unlocked;
}

function resolveUnlockedPerkSet(state, opts = {}) {
  if (opts.unlockedPerks instanceof Set) return opts.unlockedPerks;
  if (Array.isArray(opts.unlockedPerks)) return new Set(opts.unlockedPerks);
  if (opts.metaState) return new Set(getUnlockedBehaviorPerks(opts.metaState));
  if (state?.unlockedPerks instanceof Set) return state.unlockedPerks;
  if (Array.isArray(state?.unlockedPerks)) return new Set(state.unlockedPerks);
  return new Set(DEFAULT_UNLOCKED_BEHAVIOR_PERKS);
}

function isPerkEligible(perk, state, unlockedSet) {
  if ((state.perks[perk.id] ?? 0) >= perk.maxLevel) return false;
  if (perk.unlockMilestone && !unlockedSet.has(perk.id)) return false;
  return true;
}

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
  const unlockedPerks = Array.isArray(opts?.unlockedPerks)
    ? [...new Set([...DEFAULT_UNLOCKED_BEHAVIOR_PERKS, ...opts.unlockedPerks])]
    : opts?.unlockedPerks instanceof Set
      ? [...new Set([...DEFAULT_UNLOCKED_BEHAVIOR_PERKS, ...opts.unlockedPerks])]
      : getUnlockedBehaviorPerks(opts?.metaState ?? null);
  return {
    level: 1,
    xp: 0,
    totalXp: 0,
    xpToNext: xpForNextLevel(1),
    pendingLevels: 0,
    perkOfferCount,
    activeOffer: null,
    perks: {},
    unlockedPerks,
    rerollsUsedInRun: 0,
    announcedSynergies: [],
    coins: [],
    coinsCollected: 0,
    coinCashEarned: 0,
    nextCoinId: 1,
    _rand: mulberry32((normalizedSeed ^ PROGRESSION_SEED_SALT) >>> 0),
  };
}

function shufflePartial(pool, count, rand) {
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rand() * (pool.length - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, n);
}

/**
 * Roll up to `count` distinct non-maxed, unlocked Perks from the 18-Perk pool.
 * Optionally avoids `opts.excludeIds` when enough fresh Perks remain (used on Reroll).
 * Returns null when every eligible Perk is maxed.
 */
export function rollPerkOffer(state, count = PERK_OFFER_COUNT, opts = {}) {
  const unlockedSet = resolveUnlockedPerkSet(state, opts);
  const eligible = PERKS.filter((p) => isPerkEligible(p, state, unlockedSet));
  if (eligible.length === 0) return null;
  const n = Math.min(count, eligible.length);
  const exclude =
    opts.excludeIds instanceof Set
      ? opts.excludeIds
      : Array.isArray(opts.excludeIds)
        ? new Set(opts.excludeIds)
        : null;
  let chosen;
  if (exclude && exclude.size > 0) {
    const fresh = eligible.filter((p) => !exclude.has(p.id));
    const repeat = eligible.filter((p) => exclude.has(p.id));
    if (fresh.length >= n) {
      chosen = shufflePartial(fresh, n, state._rand);
    } else {
      const pickedFresh = shufflePartial(fresh, fresh.length, state._rand);
      const needed = n - pickedFresh.length;
      const pickedRepeat = shufflePartial(repeat, needed, state._rand);
      chosen = [...pickedFresh, ...pickedRepeat];
    }
  } else {
    chosen = shufflePartial(eligible.slice(), n, state._rand);
  }
  return chosen.map((p) => {
    const currentLevel = state.perks[p.id] ?? 0;
    const nextLevel = currentLevel + 1;
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      description: typeof p.rankDescription === 'function' ? p.rankDescription(nextLevel) : p.description,
      currentLevel,
      nextLevel,
      maxLevel: p.maxLevel,
    };
  });
}

/**
 * Doubling Cash cost for Level-Up Perk rerolls: 25 * 2^rerollsUsedInRun ($25, $50, $100, $200, ...).
 */
export function getRerollCost(rerollsUsedInRun = 0) {
  const used = Math.max(0, Math.floor(Number(rerollsUsedInRun) || 0));
  return REROLL_BASE_COST * 2 ** used;
}

/**
 * Check whether the player can currently afford and execute a Level-Up Perk reroll.
 */
export function canRerollPerkOffer(state, cash, opts = {}) {
  if (!state?.activeOffer || state.activeOffer.length === 0) return false;
  const cost = getRerollCost(state.rerollsUsedInRun ?? 0);
  if ((Number(cash) || 0) < cost) return false;
  const unlockedSet = resolveUnlockedPerkSet(state, opts);
  return PERKS.some((p) => isPerkEligible(p, state, unlockedSet));
}

/**
 * Spend Run Cash to roll a fresh Level-Up Perk offer, doubling the next reroll's cost.
 */
export function rerollPerkOffer(state, deliveryState, opts = {}) {
  if (!state?.activeOffer || state.activeOffer.length === 0) {
    return { rerolled: false, reason: 'no-offer', cost: getRerollCost(state?.rerollsUsedInRun ?? 0) };
  }
  const cost = getRerollCost(state.rerollsUsedInRun ?? 0);
  const cash = Number(deliveryState?.cash) || 0;
  if (cash < cost) {
    return { rerolled: false, reason: 'unaffordable', cost };
  }
  const prevIds = state.activeOffer.map((o) => o.id);
  const count = state.perkOfferCount ?? PERK_OFFER_COUNT;
  const nextOffer = rollPerkOffer(state, count, { ...opts, excludeIds: prevIds });
  if (!nextOffer || nextOffer.length === 0) {
    return { rerolled: false, reason: 'no-perks', cost };
  }
  deliveryState.cash = cash - cost;
  state.rerollsUsedInRun = Math.max(0, Math.floor(Number(state.rerollsUsedInRun) || 0)) + 1;
  state.activeOffer = nextOffer;
  return {
    rerolled: true,
    cost,
    nextCost: getRerollCost(state.rerollsUsedInRun),
    rerollsUsedInRun: state.rerollsUsedInRun,
    offer: nextOffer,
  };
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
  const lvl = (id) => Math.max(0, Math.min(PERK_MAX_LEVEL, Math.floor(p[id] ?? 0)));
  const bLvl = (id) => Math.max(0, Math.min(BEHAVIOR_PERK_MAX_LEVEL, Math.floor(p[id] ?? 0)));
  const fireRateMultiplier = 1 + lvl('fireRate') * PERK_FIRE_RATE_STEP;

  const dsRank = bLvl('driftShockwave');
  const dsSpec = dsRank > 0 ? DRIFT_SHOCKWAVE_RANKS[dsRank - 1] : null;
  const bbRank = bLvl('bumperBounty');
  const bbSpec = bbRank > 0 ? BUMPER_BOUNTY_RANKS[bbRank - 1] : null;
  const cpRank = bLvl('chainPop');
  const cpSpec = cpRank > 0 ? CHAIN_POP_RANKS[cpRank - 1] : null;
  const rtRank = bLvl('roofTurret');
  const rtSpec = rtRank > 0 ? ROOF_TURRET_RANKS[rtRank - 1] : null;
  const qdRank = bLvl('quickDash');
  const qdSpec = qdRank > 0 ? QUICK_DASH_RANKS[qdRank - 1] : null;
  const pcRank = bLvl('pitCrew');
  const pcSpec = pcRank > 0 ? PIT_CREW_RANKS[pcRank - 1] : null;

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
    driftShockwave: dsSpec ? { rank: dsRank, ...dsSpec } : { rank: 0, radius: 0, damage: 0 },
    bumperBounty: bbSpec ? { rank: bbRank, ...bbSpec } : { rank: 0, cash: 0, xp: 0 },
    chainPop: cpSpec ? { rank: cpRank, ...cpSpec } : { rank: 0, chance: 0, radius: 0, damage: 0 },
    roofTurret: rtSpec ? { rank: rtRank, ...rtSpec } : { rank: 0, range: 0, interval: 0 },
    quickDash: qdSpec
      ? { rank: qdRank, ...qdSpec }
      : { rank: 0, duration: 0, speedMultiplier: 1, cooldown: 0, invuln: false },
    pitCrew: pcSpec
      ? { rank: pcRank, refillSpeedBonus: pcSpec.refillSpeedBonus, refillRateMultiplier: 1 + pcSpec.refillSpeedBonus, hotDeliveryHeal: pcSpec.hotDeliveryHeal }
      : { rank: 0, refillSpeedBonus: 0, refillRateMultiplier: 1, hotDeliveryHeal: 0 },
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
