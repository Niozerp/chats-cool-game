// Logic layer: 8 career Milestones, live progress formatting, and idempotent
// auto-claim evaluation (spec #111, ticket #126). Pure, zero three.js or DOM.

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * The 8 career Milestones from Orbit Eats spec #111 (ticket #126).
 * Auto-claimed once on completion; award one-time Stars and unlock specialty
 * Garage/Found Cars (`ram`, `turbo`) and Behavior Perks (`pitCrew`, `chainPop`).
 */
export const CAREER_MILESTONES = Object.freeze([
  Object.freeze({
    id: 'firstRoute',
    name: 'First Route',
    description: 'Complete 3 career Deliveries',
    statKey: 'totalDeliveries',
    target: 3,
    unit: 'count',
    stars: 5,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: null,
    unlockPerkName: null,
  }),
  Object.freeze({
    id: 'heavyDuty',
    name: 'Heavy Duty',
    description: 'Complete 10 career Deliveries',
    statKey: 'totalDeliveries',
    target: 10,
    unit: 'count',
    stars: 10,
    unlockCar: 'ram',
    unlockCarName: 'Ram Truck',
    unlockPerk: null,
    unlockPerkName: null,
  }),
  Object.freeze({
    id: 'hotHands',
    name: 'Hot Hands',
    description: 'Reach a 5x Hot Streak in one Run',
    statKey: 'bestHotStreak',
    target: 5,
    unit: 'streak',
    stars: 10,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: 'pitCrew',
    unlockPerkName: 'Pit Crew',
  }),
  Object.freeze({
    id: 'bigGameDriver',
    name: 'Big Game Driver',
    description: 'Defeat your first Boss Zombie',
    statKey: 'bossesDefeated',
    target: 1,
    unit: 'count',
    stars: 15,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: 'chainPop',
    unlockPerkName: 'Chain Pop',
  }),
  Object.freeze({
    id: 'shiftVeteran',
    name: 'Shift Veteran',
    description: 'Reach Shift Complete (10 Deliveries or 12 min)',
    statKey: 'shiftsCompleted',
    target: 1,
    unit: 'count',
    stars: 15,
    unlockCar: 'turbo',
    unlockCarName: 'Turbo Coupe',
    unlockPerk: null,
    unlockPerkName: null,
  }),
  Object.freeze({
    id: 'overtimeLegend',
    name: 'Overtime Legend',
    description: 'Survive 5 minutes into Overtime',
    statKey: 'bestOvertimeTime',
    target: 300,
    unit: 'duration',
    stars: 25,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: null,
    unlockPerkName: null,
  }),
  Object.freeze({
    id: 'crowdControl',
    name: 'Crowd Control',
    description: 'Destroy 500 career Zombies',
    statKey: 'totalZombiesDestroyed',
    target: 500,
    unit: 'count',
    stars: 10,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: null,
    unlockPerkName: null,
  }),
  Object.freeze({
    id: 'planetHopper',
    name: 'Planet Hopper',
    description: 'Drive 25 km career distance',
    statKey: 'totalDistanceDriven',
    target: 25000,
    unit: 'distance',
    stars: 10,
    unlockCar: null,
    unlockCarName: null,
    unlockPerk: null,
    unlockPerkName: null,
  }),
]);

const MILESTONE_BY_ID = new Map(CAREER_MILESTONES.map((m) => [m.id, m]));

export function getMilestoneById(id) {
  return MILESTONE_BY_ID.get(id) ?? null;
}

export function formatMilestoneProgress(milestone, rawValue) {
  if (!milestone) return '0 / 0';
  const current = Math.max(0, Number(rawValue) || 0);
  const capped = Math.min(current, milestone.target);
  if (milestone.unit === 'distance') {
    const curKm = (capped / 1000).toFixed(1);
    const targetKm = Math.round(milestone.target / 1000);
    return `${curKm} / ${targetKm} km`;
  }
  if (milestone.unit === 'duration') {
    return `${formatDuration(capped)} / ${formatDuration(milestone.target)}`;
  }
  if (milestone.unit === 'streak') {
    return `${Math.floor(capped)}x / ${milestone.target}x`;
  }
  return `${Math.floor(capped)} / ${milestone.target}`;
}

export function formatMilestoneReward(milestone) {
  if (!milestone) return '';
  const parts = [];
  if (milestone.unlockCarName) parts.push(`Unlocks ${milestone.unlockCarName}`);
  if (milestone.unlockPerkName) parts.push(`Unlocks ${milestone.unlockPerkName}`);
  if (milestone.stars > 0) parts.push(`+${milestone.stars} ★`);
  return parts.join(' · ');
}

export function formatMilestoneCallout(milestone) {
  if (!milestone) return '';
  return `${milestone.name} (${formatMilestoneReward(milestone)})`;
}

export function getMilestoneStatuses(meta) {
  const career = meta?.career ?? {};
  const claimedList = Array.isArray(meta?.milestones?.claimed) ? meta.milestones.claimed : [];
  const claimedSet = new Set(claimedList);
  return CAREER_MILESTONES.map((m) => {    const raw = Math.max(0, Number(career[m.statKey]) || 0);
    const claimed = claimedSet.has(m.id);
    const current = claimed ? Math.max(raw, m.target) : raw;
    const progress = m.target > 0 ? Math.max(0, Math.min(1, current / m.target)) : 1;
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      statKey: m.statKey,
      current,
      target: m.target,
      progress,
      progressText: formatMilestoneProgress(m, current),
      rewardText: formatMilestoneReward(m),
      stars: m.stars,
      unlockCar: m.unlockCar,
      unlockCarName: m.unlockCarName,
      unlockPerk: m.unlockPerk,
      unlockPerkName: m.unlockPerkName,
      completed: claimed || raw >= m.target,
      claimed,
    };
  });
}

/**
 * Evaluate all 8 career Milestones against `meta.career` and auto-claim any
 * newly completed Milestone exactly once. Credits one-time Milestone Stars and
 * populates `meta.milestones.unlockedCars` / `meta.milestones.unlockedPerks`.
 * Pure state update; persistence is handled by the caller (`metaProgression.js`).
 */
export function evaluateMilestones(meta) {
  if (!meta || typeof meta !== 'object') {
    return {
      newlyClaimed: [],
      starsAwarded: 0,
      unlockedCars: [],
      unlockedPerks: [],
      changed: false,
    };
  }
  if (!meta.career || typeof meta.career !== 'object') {
    meta.career = {};
  }
  if (!meta.milestones || typeof meta.milestones !== 'object') {
    meta.milestones = { claimed: [], unlockedCars: [], unlockedPerks: [] };
  }
  if (!Array.isArray(meta.milestones.claimed)) meta.milestones.claimed = [];
  if (!Array.isArray(meta.milestones.unlockedCars)) meta.milestones.unlockedCars = [];
  if (!Array.isArray(meta.milestones.unlockedPerks)) meta.milestones.unlockedPerks = [];

  const claimedSet = new Set(meta.milestones.claimed);
  const unlockedCarsSet = new Set(meta.milestones.unlockedCars);
  const unlockedPerksSet = new Set(meta.milestones.unlockedPerks);
  const newlyClaimed = [];
  const newlyUnlockedCars = [];
  const newlyUnlockedPerks = [];
  let starsAwarded = 0;
  let changed = false;

  for (const m of CAREER_MILESTONES) {
    const current = Math.max(0, Number(meta.career[m.statKey]) || 0);
    const alreadyClaimed = claimedSet.has(m.id);
    if (alreadyClaimed) {
      // Keep unlock arrays synchronized if a save had claimed IDs without unlock entries.
      if (m.unlockCar && !unlockedCarsSet.has(m.unlockCar)) {
        meta.milestones.unlockedCars.push(m.unlockCar);
        unlockedCarsSet.add(m.unlockCar);
        changed = true;
      }
      if (m.unlockPerk && !unlockedPerksSet.has(m.unlockPerk)) {
        meta.milestones.unlockedPerks.push(m.unlockPerk);
        unlockedPerksSet.add(m.unlockPerk);
        changed = true;
      }
      continue;
    }
    if (current < m.target) continue;

    meta.milestones.claimed.push(m.id);
    claimedSet.add(m.id);
    if (m.stars > 0) {
      meta.stars = Math.max(0, Math.floor(Number(meta.stars) || 0)) + m.stars;
      starsAwarded += m.stars;
    }
    if (m.unlockCar && !unlockedCarsSet.has(m.unlockCar)) {
      meta.milestones.unlockedCars.push(m.unlockCar);
      unlockedCarsSet.add(m.unlockCar);
      newlyUnlockedCars.push(m.unlockCar);
    }
    if (m.unlockPerk && !unlockedPerksSet.has(m.unlockPerk)) {
      meta.milestones.unlockedPerks.push(m.unlockPerk);
      unlockedPerksSet.add(m.unlockPerk);
      newlyUnlockedPerks.push(m.unlockPerk);
    }
    newlyClaimed.push({
      id: m.id,
      name: m.name,
      stars: m.stars,
      unlockCar: m.unlockCar,
      unlockCarName: m.unlockCarName,
      unlockPerk: m.unlockPerk,
      unlockPerkName: m.unlockPerkName,
      rewardText: formatMilestoneReward(m),
      callout: formatMilestoneCallout(m),
    });
    changed = true;
  }

  return {
    newlyClaimed,
    starsAwarded,
    unlockedCars: newlyUnlockedCars,
    unlockedPerks: newlyUnlockedPerks,
    changed,
  };
}
