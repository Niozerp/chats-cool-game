// Logic layer: End-of-Run summary, Stars persistence, career totals, career
// Milestones, and 8 Passive Upgrades with free 100% Refund (tickets #54, #126).
// Pure, zero three.js or DOM.
import {
  CAREER_MILESTONES,
  evaluateMilestones,
  formatMilestoneCallout,
  formatMilestoneProgress,
  formatMilestoneReward,
  getMilestoneById,
  getMilestoneStatuses,
} from './milestones.js';

export {
  CAREER_MILESTONES,
  formatMilestoneCallout,
  formatMilestoneProgress,
  formatMilestoneReward,
  getMilestoneById,
  getMilestoneStatuses,
};

export const PASSIVE_UPGRADE_MAX_RANK = 5;
export const PASSIVE_UPGRADE_COSTS = [5, 10, 15, 20, 25];

export const PASSIVE_STARTING_CASH_STEP = 50;
export const PASSIVE_CAR_HEALTH_STEP = 0.15;
export const PASSIVE_DELIVERY_PAY_STEP = 0.12;
export const PASSIVE_FRESHNESS_DECAY_STEP = 0.10;
export const PASSIVE_FRESHNESS_DECAY_MIN = 0.35;
export const PASSIVE_GUN_DAMAGE_STEP = 0.15;
export const PASSIVE_XP_GAIN_STEP = 0.15;
export const PASSIVE_COIN_DROP_STEP = 0.20;

export const PASSIVE_UPGRADES = [
  {
    id: 'startingCash',
    name: 'Starting Cash',
    description: '+$50 starting Cash each Run per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'carHealth',
    name: 'Car Health',
    description: '+15% Car max health per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'deliveryPay',
    name: 'Delivery Pay',
    description: '+12% Delivery Cash pay per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'freshnessDecay',
    name: 'Insulated Trunk',
    description: '10% slower Freshness decay per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'gunDamage',
    name: 'Gun Damage',
    description: '+15% Gun damage per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'xpGain',
    name: 'XP Gain',
    description: '+15% Driver Level XP per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'zombieCoinDrops',
    name: 'Zombie Cash Drops',
    description: '+20% Zombie Cash drop rate & value per rank',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
  {
    id: 'perkChoice',
    name: 'Fourth Perk Choice',
    description: 'Rank 5 unlocks a 4th Perk choice on level up',
    maxRank: PASSIVE_UPGRADE_MAX_RANK,
  },
];

const UPGRADE_BY_ID = new Map(PASSIVE_UPGRADES.map((u) => [u.id, u]));

export const META_SCHEMA_VERSION = 2;
export const META_STORAGE_KEY = 'orbit_eats_meta_v2';
export const LEGACY_META_STORAGE_KEY = 'blink_meta_progression_v1';

function sanitizeStringList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function createMetaState() {
  const upgrades = {};
  for (const u of PASSIVE_UPGRADES) upgrades[u.id] = 0;
  return {
    schemaVersion: META_SCHEMA_VERSION,
    stars: 0,
    upgrades,
    career: {
      totalDeliveries: 0,
      bestRunTime: 0,
      totalZombiesDestroyed: 0,
      totalDistanceDriven: 0,
      bestHotStreak: 0,
      bossesDefeated: 0,
      shiftsCompleted: 0,
      bestOvertimeTime: 0,
    },
    milestones: {
      claimed: [],
      unlockedCars: [],
      unlockedPerks: [],
    },
  };
}

export function normalizeMetaState(raw) {
  const base = createMetaState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.stars = Math.max(0, Math.floor(Number(raw.stars) || 0));
  if (raw.upgrades && typeof raw.upgrades === 'object') {
    for (const u of PASSIVE_UPGRADES) {
      const v = Math.floor(Number(raw.upgrades[u.id]) || 0);
      base.upgrades[u.id] = Math.max(0, Math.min(u.maxRank, v));
    }
  }
  if (raw.career && typeof raw.career === 'object') {
    base.career.totalDeliveries = Math.max(0, Math.floor(Number(raw.career.totalDeliveries) || 0));
    base.career.bestRunTime = Math.max(0, Number(raw.career.bestRunTime) || 0);
    base.career.totalZombiesDestroyed = Math.max(0, Math.floor(Number(raw.career.totalZombiesDestroyed) || 0));
    base.career.totalDistanceDriven = Math.max(0, Number(raw.career.totalDistanceDriven) || 0);
    base.career.bestHotStreak = Math.max(0, Math.floor(Number(raw.career.bestHotStreak) || 0));
    base.career.bossesDefeated = Math.max(0, Math.floor(Number(raw.career.bossesDefeated) || 0));
    base.career.shiftsCompleted = Math.max(0, Math.floor(Number(raw.career.shiftsCompleted) || 0));
    base.career.bestOvertimeTime = Math.max(0, Number(raw.career.bestOvertimeTime) || 0);
  }
  if (raw.milestones && typeof raw.milestones === 'object') {
    base.milestones.claimed = sanitizeStringList(raw.milestones.claimed);
    base.milestones.unlockedCars = sanitizeStringList(raw.milestones.unlockedCars);
    base.milestones.unlockedPerks = sanitizeStringList(raw.milestones.unlockedPerks);
  } else if (Array.isArray(raw.unlockedCars)) {
    base.milestones.unlockedCars = sanitizeStringList(raw.unlockedCars);
  }
  return base;
}

export function costForNextRank(currentRank) {
  const rank = Math.max(0, Math.floor(currentRank));
  if (rank >= PASSIVE_UPGRADE_MAX_RANK) return null;
  return PASSIVE_UPGRADE_COSTS[rank] ?? null;
}

export function getSpentStarsForRank(rank) {
  const clamped = Math.max(0, Math.min(PASSIVE_UPGRADE_MAX_RANK, Math.floor(Number(rank) || 0)));
  let sum = 0;
  for (let i = 0; i < clamped; i++) {
    sum += PASSIVE_UPGRADE_COSTS[i] ?? 0;
  }
  return sum;
}

export function getTotalSpentUpgradeStars(meta) {
  const upgrades = meta?.upgrades ?? {};
  let total = 0;
  for (const u of PASSIVE_UPGRADES) {
    total += getSpentStarsForRank(upgrades[u.id] ?? 0);
  }
  return total;
}

export function getPassiveUpgradeOffers(meta) {
  const stars = Math.max(0, Math.floor(meta?.stars ?? 0));
  const upgrades = meta?.upgrades ?? {};
  return PASSIVE_UPGRADES.map((u) => {
    const rank = Math.max(0, Math.min(u.maxRank, Math.floor(upgrades[u.id] ?? 0)));
    const maxed = rank >= u.maxRank;
    const cost = maxed ? null : costForNextRank(rank);
    return {
      id: u.id,
      name: u.name,
      description: u.description,
      rank,
      maxRank: u.maxRank,
      nextRank: maxed ? u.maxRank : rank + 1,
      cost,
      maxed,
      affordable: !maxed && cost !== null && stars >= cost,
    };
  });
}

function defaultStorage() {
  try {
    return globalThis?.localStorage ?? null;
  } catch {
    return null;
  }
}

export function saveMetaState(meta, storage = defaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const normalized = normalizeMetaState(meta);
    storage.setItem(META_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function loadMetaState(storage = defaultStorage()) {
  const base = createMetaState();
  if (!storage || typeof storage.getItem !== 'function') return base;
  try {
    const raw = storage.getItem(META_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
    if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== META_SCHEMA_VERSION) {
      return base;
    }
    return normalizeMetaState(parsed);
  } catch {
    return base;
  }
}

export function earnStars(meta, amount, storage = defaultStorage()) {
  const gain = Math.max(0, Math.floor(Number(amount) || 0));
  if (gain <= 0) return meta.stars;
  meta.stars = Math.max(0, Math.floor(meta.stars ?? 0)) + gain;
  saveMetaState(meta, storage);
  return meta.stars;
}

export function recordRunCareer(meta, runStats, storage = defaultStorage()) {
  if (!meta.career) {
    meta.career = createMetaState().career;
  }
  const deliveries = Math.max(0, Math.floor(Number(runStats?.deliveriesCompleted) || 0));
  const runTime = Math.max(0, Number(runStats?.runTime) || 0);
  const zombies = Math.max(0, Math.floor(Number(runStats?.zombiesDestroyed) || 0));
  const distance = Math.max(0, Number(runStats?.distanceDriven) || 0);
  const hotStreak = Math.max(0, Math.floor(Number(runStats?.bestHotStreak) || 0));
  const bosses = Math.max(0, Math.floor(Number(runStats?.bossesDefeated) || 0));
  const shifts = Math.max(0, Math.floor(Number(runStats?.shiftsCompleted) || 0));
  const overtime = Math.max(0, Number(runStats?.overtimeTime) || 0);
  meta.career.totalDeliveries = (meta.career.totalDeliveries ?? 0) + deliveries;
  if (runTime > (meta.career.bestRunTime ?? 0)) meta.career.bestRunTime = runTime;
  meta.career.totalZombiesDestroyed = (meta.career.totalZombiesDestroyed ?? 0) + zombies;
  meta.career.totalDistanceDriven = (meta.career.totalDistanceDriven ?? 0) + distance;
  if (hotStreak > (meta.career.bestHotStreak ?? 0)) meta.career.bestHotStreak = hotStreak;
  meta.career.bossesDefeated = (meta.career.bossesDefeated ?? 0) + bosses;
  meta.career.shiftsCompleted = (meta.career.shiftsCompleted ?? 0) + shifts;
  if (overtime > (meta.career.bestOvertimeTime ?? 0)) meta.career.bestOvertimeTime = overtime;
  saveMetaState(meta, storage);
  return meta.career;
}

export function evaluateAndClaimMilestones(meta, storage = defaultStorage()) {
  const result = evaluateMilestones(meta);
  if (result.changed) {
    saveMetaState(meta, storage);
  }
  return result;
}

export function formatRunDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatDistance(meters) {
  const m = Math.max(0, Number(meters) || 0);
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export function formatCauseOfDeath(cause) {
  if (cause === 'walker') return 'Overrun by a Walker';
  if (cause === 'runner') return 'Caught by a Runner';
  if (cause === 'spitter') return 'Melted by a Spitter';
  if (cause === 'bomber') return 'Blasted by a Bomber';
  if (cause === 'brute') return 'Crushed by a Brute';
  if (cause === 'boss') return 'Flattened by a Boss Zombie';
  if (cause === 'shiftComplete') return 'Shift Complete — Cashed Out';
  if (cause === 'abandoned') return 'Run abandoned';
  if (typeof cause === 'string' && cause.trim().length > 0) return cause.trim();
  return 'Overrun by Zombies';
}

export function formatCareerLine(meta) {
  const c = meta?.career ?? { totalDeliveries: 0, bestRunTime: 0, totalZombiesDestroyed: 0 };
  return `Total Deliveries: ${c.totalDeliveries} · Best Run: ${formatRunDuration(c.bestRunTime)} · Zombies Destroyed: ${c.totalZombiesDestroyed}`;
}

export function buildRunSummary(stats) {
  const deliveriesCompleted = Math.max(0, Math.floor(Number(stats?.deliveriesCompleted) || 0));
  const distanceDriven = Math.max(0, Number(stats?.distanceDriven) || 0);
  const zombiesDestroyed = Math.max(0, Math.floor(Number(stats?.zombiesDestroyed) || 0));
  const cashEarned = Math.max(0, Math.round(Number(stats?.cashEarned) || 0));
  const driverLevel = Math.max(1, Math.floor(Number(stats?.driverLevel) || 1));
  const starsEarned = Math.max(0, Math.floor(Number(stats?.starsEarned) || 0));
  const causeOfDeath = formatCauseOfDeath(stats?.causeOfDeath);

  const items = [
    { key: 'deliveriesCompleted', label: 'Deliveries Completed', value: String(deliveriesCompleted) },
    { key: 'distanceDriven', label: 'Distance Driven', value: formatDistance(distanceDriven) },
    { key: 'zombiesDestroyed', label: 'Zombies Destroyed', value: String(zombiesDestroyed) },
    { key: 'cashEarned', label: 'Cash Earned', value: `$${cashEarned}` },
    { key: 'driverLevel', label: 'Driver Level', value: String(driverLevel) },
    { key: 'starsEarned', label: 'Stars Earned', value: `★ ${starsEarned}` },
    { key: 'causeOfDeath', label: 'Cause of Death', value: causeOfDeath },
  ];
  const victory = Boolean(stats?.victory || stats?.causeOfDeath === 'shiftComplete');
  const shiftCompleted = Boolean(stats?.shiftCompleted || victory);
  const bestHotStreak = Math.max(0, Math.floor(Number(stats?.bestHotStreak) || 0));
  const bossesDefeated = Math.max(0, Math.floor(Number(stats?.bossesDefeated) || 0));
  const overtimeTime = Math.max(0, Number(stats?.overtimeTime) || 0);
  const newlyUnlockedMilestones = Array.isArray(stats?.newlyUnlockedMilestones)
    ? stats.newlyUnlockedMilestones.map((m) => ({ ...m }))
    : [];
  const milestoneStarsEarned = Math.max(
    0,
    Math.floor(Number(stats?.milestoneStarsEarned) || 0),
  );
  return {
    deliveriesCompleted,
    distanceDriven,
    zombiesDestroyed,
    cashEarned,
    driverLevel,
    starsEarned,
    milestoneStarsEarned,
    newlyUnlockedMilestones,
    causeOfDeath,
    victory,
    shiftCompleted,
    bestHotStreak,
    bossesDefeated,
    overtimeTime,
    items,
  };
}

export function buyPassiveUpgrade(meta, upgradeId, storage = defaultStorage()) {
  const def = UPGRADE_BY_ID.get(upgradeId);
  if (!def) return { bought: false, reason: 'unknown' };
  const currentRank = Math.max(0, Math.min(def.maxRank, Math.floor(meta.upgrades[upgradeId] ?? 0)));
  if (currentRank >= def.maxRank) {
    return { bought: false, reason: 'maxed' };
  }
  const cost = costForNextRank(currentRank);
  if ((meta.stars ?? 0) < cost) {
    return { bought: false, reason: 'unaffordable' };
  }
  meta.stars -= cost;
  meta.upgrades[upgradeId] = currentRank + 1;
  saveMetaState(meta, storage);
  return {
    bought: true,
    upgradeId,
    newRank: currentRank + 1,
    cost,
    starsRemaining: meta.stars,
  };
}

export function refundPassiveUpgrade(meta, upgradeId, storage = defaultStorage()) {
  const def = UPGRADE_BY_ID.get(upgradeId);
  if (!def || !meta?.upgrades) {
    return { refunded: 0, upgradeId, stars: Math.max(0, Math.floor(Number(meta?.stars) || 0)) };
  }
  const rank = Math.max(0, Math.min(def.maxRank, Math.floor(Number(meta.upgrades[upgradeId]) || 0)));
  const refunded = getSpentStarsForRank(rank);
  if (refunded <= 0) {
    return { refunded: 0, upgradeId, stars: Math.max(0, Math.floor(Number(meta.stars) || 0)) };
  }
  meta.upgrades[upgradeId] = 0;
  meta.stars = Math.max(0, Math.floor(Number(meta.stars) || 0)) + refunded;
  saveMetaState(meta, storage);
  return { refunded, upgradeId, stars: meta.stars };
}

export function refundPassiveUpgrades(meta, storage = defaultStorage()) {
  const currentStars = Math.max(0, Math.floor(Number(meta?.stars) || 0));
  if (!meta?.upgrades) {
    return { refunded: 0, stars: currentStars, upgradesReset: 0 };
  }
  const refunded = getTotalSpentUpgradeStars(meta);
  if (refunded <= 0) {
    return { refunded: 0, stars: currentStars, upgradesReset: 0 };
  }
  let upgradesReset = 0;
  for (const u of PASSIVE_UPGRADES) {
    if ((Number(meta.upgrades[u.id]) || 0) > 0) upgradesReset += 1;
    meta.upgrades[u.id] = 0;
  }
  meta.stars = currentStars + refunded;
  saveMetaState(meta, storage);
  return { refunded, stars: meta.stars, upgradesReset };
}

export function getPassiveModifiers(meta) {
  const upgrades = meta?.upgrades ?? {};
  const rank = (id) => Math.max(0, Math.min(PASSIVE_UPGRADE_MAX_RANK, Math.floor(upgrades[id] ?? 0)));
  return {
    startingCash: rank('startingCash') * PASSIVE_STARTING_CASH_STEP,
    carHealthMultiplier: 1 + rank('carHealth') * PASSIVE_CAR_HEALTH_STEP,
    deliveryPayMultiplier: 1 + rank('deliveryPay') * PASSIVE_DELIVERY_PAY_STEP,
    freshnessDecayMultiplier: Math.max(
      PASSIVE_FRESHNESS_DECAY_MIN,
      1 - rank('freshnessDecay') * PASSIVE_FRESHNESS_DECAY_STEP,
    ),
    gunDamageMultiplier: 1 + rank('gunDamage') * PASSIVE_GUN_DAMAGE_STEP,
    xpMultiplier: 1 + rank('xpGain') * PASSIVE_XP_GAIN_STEP,
    coinDropChanceMultiplier: 1 + rank('zombieCoinDrops') * PASSIVE_COIN_DROP_STEP,
    coinValueMultiplier: 1 + rank('zombieCoinDrops') * PASSIVE_COIN_DROP_STEP,
    perkOfferCount: rank('perkChoice') >= PASSIVE_UPGRADE_MAX_RANK ? 4 : 3,
  };
}
