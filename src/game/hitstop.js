// Pure marquee-only micro-hitstop controller (ticket #120).
// Freezes fixed-timestep simulation for 25-50 ms strictly on Brute/Boss kills,
// multi-kill blasts (>= 3 kills in one tick), and Car Wreck — never on regular
// Walker/Runner kills. Resets cleanly on pause, modal open, Run Over, and reset.

export const HITSTOP_MIN_MS = 25;
export const HITSTOP_MAX_MS = 50;
export const HITSTOP_MULTI_KILL_MIN = 3;
export const HITSTOP_COOLDOWN_SECONDS = 0.25;
export const HITSTOP_MAX_FRAME_STEP = 0.05;

export const HITSTOP_DURATIONS_MS = Object.freeze({
  multiKill: 32,
  bruteKill: 36,
  carWreck: 42,
  bossKill: 48,
});

/**
 * Create a fresh micro-hitstop state container.
 * @returns {{ remaining: number, cooldown: number, lastReason: string | null, triggerCount: number }}
 */
export function createHitstopState() {
  return {
    remaining: 0,
    cooldown: 0,
    lastReason: null,
    triggerCount: 0,
  };
}

/**
 * Pure marquee gate: resolves whether an event qualifies for micro-hitstop
 * and returns its clamped duration in milliseconds (25-50 ms).
 * @param {string} reason
 * @param {{ zombie?: { type?: string } | null, batchSize?: number, killCount?: number }} [meta]
 * @returns {{ allowed: boolean, durationMs: number, reason: string | null }}
 */
export function resolveHitstopEvent(reason, meta = {}) {
  if (reason === 'carWreck') {
    return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.carWreck, reason: 'carWreck' };
  }
  if (reason === 'bossKill') {
    return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.bossKill, reason: 'bossKill' };
  }
  if (reason === 'bruteKill') {
    return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.bruteKill, reason: 'bruteKill' };
  }
  if (reason === 'multiKill') {
    const count = Number(meta.killCount ?? meta.batchSize ?? 0);
    if (count >= HITSTOP_MULTI_KILL_MIN) {
      return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.multiKill, reason: 'multiKill' };
    }
    return { allowed: false, durationMs: 0, reason: null };
  }
  if (reason === 'zombieKill') {
    const type = meta.zombie?.type;
    if (type === 'boss') {
      return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.bossKill, reason: 'bossKill' };
    }
    if (type === 'brute') {
      return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.bruteKill, reason: 'bruteKill' };
    }
    const count = Number(meta.killCount ?? meta.batchSize ?? 1);
    if (count >= HITSTOP_MULTI_KILL_MIN) {
      return { allowed: true, durationMs: HITSTOP_DURATIONS_MS.multiKill, reason: 'multiKill' };
    }
  }
  return { allowed: false, durationMs: 0, reason: null };
}

/**
 * Immediately clear any active micro-hitstop freeze and cooldown.
 * Call on pause, modal open, Run Over, Planet reset, and visibilitychange.
 * @param {ReturnType<typeof createHitstopState> | null | undefined} state
 */
export function resetHitstop(state) {
  if (!state) return state;
  state.remaining = 0;
  state.cooldown = 0;
  state.lastReason = null;
  return state;
}

/**
 * Request a marquee micro-hitstop freeze.
 * Suppressed under Reduced Motion, non-marquee events, or active cooldown.
 * @param {ReturnType<typeof createHitstopState>} state
 * @param {string} reason
 * @param {{
 *   zombie?: { type?: string } | null,
 *   batchSize?: number,
 *   killCount?: number,
 *   reducedMotion?: boolean,
 * }} [opts]
 * @returns {boolean} true if hitstop triggered or upgraded
 */
export function triggerHitstop(state, reason, opts = {}) {
  if (!state || opts.reducedMotion) return false;
  const resolved = resolveHitstopEvent(reason, opts);
  if (!resolved.allowed) return false;

  const clampedMs = Math.max(HITSTOP_MIN_MS, Math.min(HITSTOP_MAX_MS, resolved.durationMs));
  const durationSec = clampedMs / 1000;

  if (state.remaining > 0) {
    if (durationSec > state.remaining) {
      state.remaining = durationSec;
      state.lastReason = resolved.reason;
      return true;
    }
    return false;
  }

  if (state.cooldown > 0) return false;

  state.remaining = durationSec;
  state.cooldown = HITSTOP_COOLDOWN_SECONDS;
  state.lastReason = resolved.reason;
  state.triggerCount += 1;
  return true;
}

/**
 * Advance the hitstop timer by one real render frame.
 * While `frozen` is true, callers skip advancing fixed-step simulation `acc`
 * while continuing to render camera shake, hit-flash, and particles.
 * @param {ReturnType<typeof createHitstopState>} state
 * @param {number} elapsed seconds
 * @param {{ screen?: string, reducedMotion?: boolean }} [opts]
 * @returns {{ frozen: boolean, remaining: number }}
 */
export function stepHitstop(state, elapsed, opts = {}) {
  if (!state) return { frozen: false, remaining: 0 };
  if (opts.reducedMotion || (opts.screen && opts.screen !== 'playing')) {
    resetHitstop(state);
    return { frozen: false, remaining: 0 };
  }
  const dt = Math.min(HITSTOP_MAX_FRAME_STEP, Math.max(0, Number.isFinite(elapsed) ? elapsed : 0));
  if (state.remaining > 0) {
    state.remaining = Math.max(0, state.remaining - dt);
    return { frozen: true, remaining: state.remaining };
  }
  if (state.cooldown > 0) {
    state.cooldown = Math.max(0, state.cooldown - dt);
  }
  return { frozen: false, remaining: 0 };
}

/**
 * Semantic feedback router subscriber that drives micro-hitstop from
 * simulation marquee events and resets cleanly on screen changes.
 * @param {{
 *   hitstop: ReturnType<typeof createHitstopState>,
 *   getSettings?: () => { reducedMotion?: boolean } | null,
 * }} deps
 */
export function createHitstopFeedbackSubscriber({ hitstop, getSettings = () => null }) {
  const isReducedMotion = () => Boolean(getSettings?.()?.reducedMotion);
  return {
    onZombieKilled({ zombie, batchSize = 1 } = {}) {
      triggerHitstop(hitstop, 'zombieKill', {
        zombie,
        batchSize,
        reducedMotion: isReducedMotion(),
      });
    },
    onCarWreck() {
      triggerHitstop(hitstop, 'carWreck', {
        reducedMotion: isReducedMotion(),
      });
    },
    onScreenChange({ next } = {}) {
      if (next !== 'playing') {
        resetHitstop(hitstop);
      }
    },
  };
}
