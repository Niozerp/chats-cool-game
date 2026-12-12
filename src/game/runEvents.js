// Logic layer: Run pacing events — Dinner Rush surges, optional Boss Zombie
// cadence/rewards, Shift Complete milestone, escalating Overtime waves, and
// adaptive music-intensity signals (ticket #125). Pure, zero three.js or DOM.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';

// Dinner Rush constants
export const DINNER_RUSH_FIRST_AT = 120; // 2:00
export const DINNER_RUSH_DURATION = 25; // 25 s
export const DINNER_RUSH_INTERVAL_MIN = 180; // 3:00
export const DINNER_RUSH_INTERVAL_MAX = 240; // 4:00
export const DINNER_RUSH_SPAWN_MULTIPLIER = 1.6;
export const DINNER_RUSH_CASH_MULTIPLIER = 1.75;

// Optional Boss Zombie cadence & reward constants
export const BOSS_INTERVAL_MIN = 240; // 4:00
export const BOSS_INTERVAL_MAX = 300; // 5:00
export const BOSS_OVERTIME_INTERVAL = 180; // 3:00 in Overtime
export const BOSS_KILL_XP = 100;
export const BOSS_KILL_CASH = 120;
export const BOSS_KILL_STARS = 3;
export const BOSS_HUD_RANGE = 75; // meters engagement range for slim HUD HP bar

// Shift Complete & Overtime constants
export const SHIFT_COMPLETE_DELIVERIES = 10;
export const SHIFT_COMPLETE_SECONDS = 720; // 12:00
export const SHIFT_COMPLETE_BONUS_STARS = 5;
export const OVERTIME_WAVE_SECONDS = 120; // 2:00 per Overtime wave
export const OVERTIME_ZOMBIE_HP_STEP = 0.25; // +25% Zombie HP per wave
export const OVERTIME_DELIVERY_CASH_STEP = 0.25; // +0.25x Delivery Cash per wave
export const OVERTIME_STAR_EVERY_DELIVERIES = 2; // +1 Star every 2 Overtime Deliveries

const DINNER_SEED_SALT = 0x2c1b3c6d;
const BOSS_SEED_SALT = 0x4e6d5a3b;

function nextDinnerInterval(state) {
  state._dinnerRngCalls = (state._dinnerRngCalls ?? 0) + 1;
  const r = state._dinnerRand();
  return DINNER_RUSH_INTERVAL_MIN + r * (DINNER_RUSH_INTERVAL_MAX - DINNER_RUSH_INTERVAL_MIN);
}

function nextBossInterval(state) {
  if (state.overtime?.active) return BOSS_OVERTIME_INTERVAL;
  state._bossRngCalls = (state._bossRngCalls ?? 0) + 1;
  const r = state._bossRand();
  return BOSS_INTERVAL_MIN + r * (BOSS_INTERVAL_MAX - BOSS_INTERVAL_MIN);
}

/**
 * Create a freshly seeded Run Events state machine.
 * @param {number} [seed]
 */
export function createRunEventsState(seed = 1) {
  const normalizedSeed = Math.trunc(Number(seed)) >>> 0;
  const dinnerRand = mulberry32((normalizedSeed ^ DINNER_SEED_SALT) >>> 0);
  const bossRand = mulberry32((normalizedSeed ^ BOSS_SEED_SALT) >>> 0);
  const state = {
    seed: normalizedSeed,
    dinnerRush: {
      active: false,
      remaining: 0,
      nextAt: DINNER_RUSH_FIRST_AT,
      count: 0,
    },
    boss: {
      nextAt: BOSS_INTERVAL_MIN,
      spawnedCount: 0,
      defeatedCount: 0,
    },
    shiftComplete: {
      triggered: false,
      triggeredAt: null,
      triggerReason: null,
      choice: null,
      bonusStarsAwarded: false,
    },
    overtime: {
      active: false,
      startedAt: null,
      elapsed: 0,
      wave: 0,
      deliveriesCompleted: 0,
      bonusStarsEarned: 0,
    },
    _dinnerRand: dinnerRand,
    _bossRand: bossRand,
    _dinnerRngCalls: 0,
    _bossRngCalls: 0,
  };
  state.boss.nextAt = nextBossInterval(state);
  return state;
}

/**
 * Advance Run Events timers by `dt` seconds.
 * Emits semantic transition flags without mutating Deliveries or DOM.
 * @param {ReturnType<typeof createRunEventsState>} state
 * @param {number} dt seconds
 * @param {{
 *   runTime?: number,
 *   deliveriesCompleted?: number,
 *   hasActiveBoss?: boolean,
 * }} [ctx]
 */
export function stepRunEvents(state, dt, ctx = {}) {
  const result = {
    dinnerRushStarted: false,
    dinnerRushEnded: false,
    shouldSpawnBoss: false,
    shiftCompleted: false,
    shiftBonusStars: 0,
    shiftTriggerReason: null,
    overtimeWaveAdvanced: null,
  };
  if (!state) return result;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const runTime = Math.max(0, Number(ctx.runTime) || 0);
  const deliveriesCompleted = Math.max(0, Math.trunc(Number(ctx.deliveriesCompleted) || 0));
  const hasActiveBoss = Boolean(ctx.hasActiveBoss);

  // 1. Dinner Rush surges (first at 2:00, lasting 25 s, recurring every 3-4 min).
  if (state.dinnerRush.active) {
    state.dinnerRush.remaining = Math.max(0, state.dinnerRush.remaining - safeDt);
    if (state.dinnerRush.remaining <= 0) {
      state.dinnerRush.active = false;
      state.dinnerRush.remaining = 0;
      state.dinnerRush.nextAt = runTime + nextDinnerInterval(state);
      result.dinnerRushEnded = true;
    }
  } else if (runTime >= state.dinnerRush.nextAt) {
    state.dinnerRush.active = true;
    state.dinnerRush.remaining = DINNER_RUSH_DURATION;
    state.dinnerRush.count += 1;
    result.dinnerRushStarted = true;
  }

  // 2. Overtime clock & 2-minute escalating waves.
  if (state.overtime.active) {
    state.overtime.elapsed = Math.max(0, state.overtime.elapsed + safeDt);
    const nextWave = Math.floor(state.overtime.elapsed / OVERTIME_WAVE_SECONDS);
    if (nextWave > state.overtime.wave) {
      state.overtime.wave = nextWave;
      result.overtimeWaveAdvanced = nextWave;
    }
  }

  // 3. Shift Complete milestone (once per Run at 10 Deliveries OR 12:00 survival).
  if (
    !state.shiftComplete.triggered &&
    (deliveriesCompleted >= SHIFT_COMPLETE_DELIVERIES || runTime >= SHIFT_COMPLETE_SECONDS)
  ) {
    const reason = deliveriesCompleted >= SHIFT_COMPLETE_DELIVERIES ? 'deliveries' : 'time';
    state.shiftComplete.triggered = true;
    state.shiftComplete.triggeredAt = runTime;
    state.shiftComplete.triggerReason = reason;
    state.shiftComplete.bonusStarsAwarded = true;
    result.shiftCompleted = true;
    result.shiftBonusStars = SHIFT_COMPLETE_BONUS_STARS;
    result.shiftTriggerReason = reason;
  }

  // 4. Optional Boss Zombie cadence (4-5 min mid-Run, 3:00 in Overtime; max 1 active).
  if (!hasActiveBoss && !result.shiftCompleted && runTime >= state.boss.nextAt) {
    result.shouldSpawnBoss = true;
  }

  return result;
}

/**
 * Record that a Boss Zombie spawned at `runTime` and schedule the next one.
 */
export function markBossSpawned(state, runTime = 0) {
  if (!state) return;
  const now = Math.max(0, Number(runTime) || 0);
  state.boss.spawnedCount += 1;
  state.boss.nextAt = now + nextBossInterval(state);
}

/**
 * Record a Boss Zombie defeat and return its fixed base rewards ($120 + 3 Stars + 100 XP).
 */
export function recordBossDefeated(state) {
  if (state?.boss) {
    state.boss.defeatedCount += 1;
  }
  return {
    cash: BOSS_KILL_CASH,
    stars: BOSS_KILL_STARS,
    xp: BOSS_KILL_XP,
  };
}

/**
 * Player chooses Enter Overtime from the Shift Complete modal.
 */
export function enterOvertime(state, runTime = 0) {
  if (!state) return state;
  const now = Math.max(0, Number(runTime) || 0);
  state.shiftComplete.triggered = true;
  state.shiftComplete.choice = 'overtime';
  if (!state.overtime.active) {
    state.overtime.active = true;
    state.overtime.startedAt = now;
    state.overtime.elapsed = 0;
    state.overtime.wave = 0;
    state.overtime.deliveriesCompleted = 0;
    state.overtime.bonusStarsEarned = 0;
  }
  // Shorten next Boss spawn to Overtime's 3:00 cadence immediately.
  if (state.boss.nextAt > now + BOSS_OVERTIME_INTERVAL) {
    state.boss.nextAt = now + BOSS_OVERTIME_INTERVAL;
  }
  return state;
}

/**
 * Player chooses Cash Out from the Shift Complete modal.
 */
export function cashOutShift(state) {
  if (!state) return state;
  state.shiftComplete.triggered = true;
  state.shiftComplete.choice = 'cashOut';
  return state;
}

/**
 * Track a Delivery completed during Overtime; awards +1 bonus Star every 2 Deliveries.
 */
export function recordOvertimeDelivery(state) {
  if (!state?.overtime?.active) {
    return { bonusStars: 0, overtimeDeliveries: 0 };
  }
  state.overtime.deliveriesCompleted += 1;
  const earnedBonus =
    state.overtime.deliveriesCompleted % OVERTIME_STAR_EVERY_DELIVERIES === 0 ? 1 : 0;
  if (earnedBonus > 0) {
    state.overtime.bonusStarsEarned += earnedBonus;
  }
  return {
    bonusStars: earnedBonus,
    overtimeDeliveries: state.overtime.deliveriesCompleted,
  };
}

/**
 * Resolve current Run Event gameplay multipliers for spawn pressure, Cash, and Zombie HP.
 */
export function getRunEventModifiers(state) {
  const dinnerRushActive = Boolean(state?.dinnerRush?.active);
  const overtimeActive = Boolean(state?.overtime?.active);
  const wave = overtimeActive ? Math.max(0, Math.floor(state.overtime.wave ?? 0)) : 0;
  const overtimeDeliveryCashMult = 1 + wave * OVERTIME_DELIVERY_CASH_STEP;
  const rushCashMult = dinnerRushActive ? DINNER_RUSH_CASH_MULTIPLIER : 1;
  return {
    dinnerRushActive,
    overtimeActive,
    overtimeWave: wave,
    spawnRateMultiplier: dinnerRushActive ? DINNER_RUSH_SPAWN_MULTIPLIER : 1,
    killCashMultiplier: rushCashMult,
    deliveryCashMultiplier: rushCashMult * overtimeDeliveryCashMult,
    overtimeDeliveryCashMultiplier: overtimeDeliveryCashMult,
    zombieHealthMultiplier: 1 + wave * OVERTIME_ZOMBIE_HP_STEP,
  };
}

/**
 * Clean music-intensity state signals consumed by ticket #128 (adaptive soundtrack).
 */
export function getMusicIntensitySignals(runEvents, swarm = null) {
  const zombies = swarm?.zombies ?? [];
  let activeBoss = false;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (z && z.type === 'boss' && z.health > 0) {
      activeBoss = true;
      break;
    }
  }
  return {
    isDinnerRushActive: Boolean(runEvents?.dinnerRush?.active),
    hasActiveBoss: activeBoss,
    inOvertime: Boolean(runEvents?.overtime?.active),
    shiftCompleted: Boolean(runEvents?.shiftComplete?.triggered),
  };
}

/**
 * Format the Dinner Rush / Overtime HUD banner.
 */
export function formatDinnerRushHud(runEvents) {
  if (runEvents?.dinnerRush?.active) {
    const remainingSec = Math.max(1, Math.ceil(runEvents.dinnerRush.remaining ?? 0));
    return {
      visible: true,
      mode: 'dinnerRush',
      label: 'DINNER RUSH!',
      detail: '1.75x CASH',
      remainingSec,
      text: `DINNER RUSH! · 1.75x CASH · ${remainingSec}s`,
    };
  }
  if (runEvents?.overtime?.active) {
    const wave = Math.max(0, Math.floor(runEvents.overtime.wave ?? 0));
    const elapsed = Math.max(0, Math.floor(runEvents.overtime.elapsed ?? 0));
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;
    const clock = `${mins}:${String(secs).padStart(2, '0')}`;
    const cashPct = Math.round((1 + wave * OVERTIME_DELIVERY_CASH_STEP) * 100);
    return {
      visible: true,
      mode: 'overtime',
      label: `OVERTIME W${wave + 1}`,
      detail: `${cashPct}% PAY`,
      remainingSec: 0,
      text: `OVERTIME W${wave + 1} · ${clock} · ${(1 + wave * OVERTIME_DELIVERY_CASH_STEP).toFixed(2)}x PAY`,
    };
  }
  return {
    visible: false,
    mode: 'none',
    label: '',
    detail: '',
    remainingSec: 0,
    text: '',
  };
}

/**
 * Format the slim HUD Boss health bar (visible ONLY within BOSS_HUD_RANGE = 75 m).
 */
export function formatBossHud(swarm, focusPos, radius = PLANET_RADIUS, range = BOSS_HUD_RANGE) {
  const zombies = swarm?.zombies ?? [];
  if (!focusPos || zombies.length === 0) {
    return { visible: false, name: '', health: 0, maxHealth: 0, fraction: 0, distance: Infinity, text: '' };
  }
  let nearest = null;
  let nearestDist = Infinity;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (!z || z.type !== 'boss' || z.health <= 0 || !z.pos) continue;
    const d = greatCircleDistance(focusPos, z.pos, radius);
    if (d < nearestDist) {
      nearestDist = d;
      nearest = z;
    }
  }
  if (!nearest || nearestDist > range) {
    return { visible: false, name: '', health: 0, maxHealth: 0, fraction: 0, distance: nearestDist, text: '' };
  }
  const maxHealth = Math.max(1, Math.ceil(nearest.maxHealth ?? 90));
  const health = Math.max(0, Math.ceil(nearest.health ?? 0));
  const fraction = Math.max(0, Math.min(1, health / maxHealth));
  return {
    visible: true,
    name: 'BOSS ZOMBIE',
    health,
    maxHealth,
    fraction,
    distance: nearestDist,
    attackState: nearest.bossState ?? 'chase',
    text: `${health} / ${maxHealth}`,
  };
}

/**
 * Serialize Run Events state into a plain JSON-safe object for checkpoint.js.
 */
export function serializeRunEvents(state) {
  if (!state) return null;
  return {
    dinnerRush: {
      active: Boolean(state.dinnerRush?.active),
      remaining: Math.max(0, Number(state.dinnerRush?.remaining) || 0),
      nextAt: Math.max(0, Number(state.dinnerRush?.nextAt) || DINNER_RUSH_FIRST_AT),
      count: Math.max(0, Math.trunc(Number(state.dinnerRush?.count) || 0)),
    },
    boss: {
      nextAt: Math.max(0, Number(state.boss?.nextAt) || BOSS_INTERVAL_MIN),
      spawnedCount: Math.max(0, Math.trunc(Number(state.boss?.spawnedCount) || 0)),
      defeatedCount: Math.max(0, Math.trunc(Number(state.boss?.defeatedCount) || 0)),
    },
    shiftComplete: {
      triggered: Boolean(state.shiftComplete?.triggered),
      triggeredAt:
        state.shiftComplete?.triggeredAt != null && Number.isFinite(Number(state.shiftComplete.triggeredAt))
          ? Math.max(0, Number(state.shiftComplete.triggeredAt))
          : null,
      triggerReason:
        state.shiftComplete?.triggerReason === 'deliveries' || state.shiftComplete?.triggerReason === 'time'
          ? state.shiftComplete.triggerReason
          : null,
      choice:
        state.shiftComplete?.choice === 'overtime' || state.shiftComplete?.choice === 'cashOut'
          ? state.shiftComplete.choice
          : null,
      bonusStarsAwarded: Boolean(state.shiftComplete?.bonusStarsAwarded),
    },
    overtime: {
      active: Boolean(state.overtime?.active),
      startedAt:
        state.overtime?.startedAt != null && Number.isFinite(Number(state.overtime.startedAt))
          ? Math.max(0, Number(state.overtime.startedAt))
          : null,
      elapsed: Math.max(0, Number(state.overtime?.elapsed) || 0),
      wave: Math.max(0, Math.trunc(Number(state.overtime?.wave) || 0)),
      deliveriesCompleted: Math.max(0, Math.trunc(Number(state.overtime?.deliveriesCompleted) || 0)),
      bonusStarsEarned: Math.max(0, Math.trunc(Number(state.overtime?.bonusStarsEarned) || 0)),
    },
    dinnerRngCalls: Math.max(0, Math.trunc(Number(state._dinnerRngCalls) || 0)),
    bossRngCalls: Math.max(0, Math.trunc(Number(state._bossRngCalls) || 0)),
  };
}

/**
 * Restore a live Run Events state machine from serialized checkpoint data.
 */
export function restoreRunEvents(saved, seed = 1) {
  const base = createRunEventsState(seed);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  const normalizedSeed = Math.trunc(Number(seed)) >>> 0;
  const dinnerRand = mulberry32((normalizedSeed ^ DINNER_SEED_SALT) >>> 0);
  const bossRand = mulberry32((normalizedSeed ^ BOSS_SEED_SALT) >>> 0);
  const dinnerCalls = Math.min(1000, Math.max(0, Math.trunc(Number(saved.dinnerRngCalls) || 0)));
  const bossCalls = Math.min(1000, Math.max(0, Math.trunc(Number(saved.bossRngCalls) || 0)));
  for (let i = 0; i < dinnerCalls; i++) dinnerRand();
  for (let i = 0; i < bossCalls; i++) bossRand();
  base._dinnerRand = dinnerRand;
  base._bossRand = bossRand;
  base._dinnerRngCalls = dinnerCalls;
  base._bossRngCalls = bossCalls;

  if (saved.dinnerRush && typeof saved.dinnerRush === 'object') {
    base.dinnerRush.active = Boolean(saved.dinnerRush.active);
    base.dinnerRush.remaining = Math.max(0, Number(saved.dinnerRush.remaining) || 0);
    base.dinnerRush.nextAt = Math.max(0, Number(saved.dinnerRush.nextAt) || DINNER_RUSH_FIRST_AT);
    base.dinnerRush.count = Math.max(0, Math.trunc(Number(saved.dinnerRush.count) || 0));
  }
  if (saved.boss && typeof saved.boss === 'object') {
    base.boss.nextAt = Math.max(0, Number(saved.boss.nextAt) || base.boss.nextAt);
    base.boss.spawnedCount = Math.max(0, Math.trunc(Number(saved.boss.spawnedCount) || 0));
    base.boss.defeatedCount = Math.max(0, Math.trunc(Number(saved.boss.defeatedCount) || 0));
  }
  if (saved.shiftComplete && typeof saved.shiftComplete === 'object') {
    base.shiftComplete.triggered = Boolean(saved.shiftComplete.triggered);
    base.shiftComplete.triggeredAt =
      saved.shiftComplete.triggeredAt != null && Number.isFinite(Number(saved.shiftComplete.triggeredAt))
        ? Math.max(0, Number(saved.shiftComplete.triggeredAt))
        : null;
    base.shiftComplete.triggerReason =
      saved.shiftComplete.triggerReason === 'deliveries' || saved.shiftComplete.triggerReason === 'time'
        ? saved.shiftComplete.triggerReason
        : null;
    base.shiftComplete.choice =
      saved.shiftComplete.choice === 'overtime' || saved.shiftComplete.choice === 'cashOut'
        ? saved.shiftComplete.choice
        : null;
    base.shiftComplete.bonusStarsAwarded = Boolean(saved.shiftComplete.bonusStarsAwarded);
  }
  if (saved.overtime && typeof saved.overtime === 'object') {
    base.overtime.active = Boolean(saved.overtime.active);
    base.overtime.startedAt =
      saved.overtime.startedAt != null && Number.isFinite(Number(saved.overtime.startedAt))
        ? Math.max(0, Number(saved.overtime.startedAt))
        : null;
    base.overtime.elapsed = Math.max(0, Number(saved.overtime.elapsed) || 0);
    base.overtime.wave = Math.max(0, Math.trunc(Number(saved.overtime.wave) || 0));
    base.overtime.deliveriesCompleted = Math.max(
      0,
      Math.trunc(Number(saved.overtime.deliveriesCompleted) || 0),
    );
    base.overtime.bonusStarsEarned = Math.max(
      0,
      Math.trunc(Number(saved.overtime.bonusStarsEarned) || 0),
    );
  }
  return base;
}
