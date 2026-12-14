// Pure contextual Run 1 onboarding hint state machine & backend-aware copy
// formatter (ticket #132). Zero DOM or Three.js dependencies.
import { saveSettings } from '../game/settings.js';
import { getPrimaryKeyLabel, normalizeKeybindings } from '../input/keybindings.js';

export const ONBOARDING_HINT_IDS = Object.freeze(['drive', 'yardDropoff', 'driftBoost']);

/** Minimum distance driven (meters) before the driving/pickup hint auto-dismisses. */
export const DRIVE_HINT_DISMISS_DISTANCE_M = 18;
/** Proximity (meters) to Customer Yard gate that triggers the On-foot drop-off hint. */
export const YARD_HINT_TRIGGER_DISTANCE_M = 55;
/** Hints only run during Grace period and Deliveries 1–2 (completedCount < 2). */
export const ONBOARDING_MAX_COMPLETED_DELIVERIES = 2;

let cachedRawKeybindings;
let cachedNormalizedKeybindings = null;

function getNormalizedKeybindings(keybindings) {
  if (keybindings === cachedRawKeybindings && cachedNormalizedKeybindings) {
    return cachedNormalizedKeybindings;
  }
  cachedRawKeybindings = keybindings;
  cachedNormalizedKeybindings = normalizeKeybindings(keybindings);
  return cachedNormalizedKeybindings;
}

function areAllHintsDismissed(rawDismissed) {
  if (!Array.isArray(rawDismissed) || rawDismissed.length < ONBOARDING_HINT_IDS.length) {
    return false;
  }
  for (let i = 0; i < ONBOARDING_HINT_IDS.length; i++) {
    if (!rawDismissed.includes(ONBOARDING_HINT_IDS[i])) return false;
  }
  return true;
}

function ensureHintState(settings) {
  if (!settings || typeof settings !== 'object') return [];
  const raw = settings.onboardingHints;
  const list = Array.isArray(raw?.dismissed) ? raw.dismissed : [];
  const seen = new Set();
  const cleaned = [];
  for (const id of list) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  settings.onboardingHints = { dismissed: cleaned };
  return cleaned;
}

/**
 * Reset persisted onboarding hints so Run 1 hints replay on the next eligible
 * Grace / Delivery 1–2 window.
 * @param {Record<string, any>} settings
 * @param {Storage | null} [storage]
 */
export function resetOnboardingHints(settings, storage = globalThis.localStorage) {
  if (!settings || typeof settings !== 'object') return { dismissed: [] };
  settings.onboardingHints = { dismissed: [] };
  saveSettings(settings, storage);
  return settings.onboardingHints;
}

/**
 * Format a single-line contextual onboarding hint tailored live to the active
 * Input backend (Desktop with custom rebound keys, Gamepad, or Touch).
 * @param {'drive' | 'yardDropoff' | 'driftBoost'} stepId
 * @param {'desktop' | 'gamepad' | 'touch'} backend
 * @param {Record<string, any> | null} [keybindings]
 * @returns {string}
 */
export function formatOnboardingHintText(stepId, backend = 'desktop', keybindings = null) {
  if (backend === 'gamepad') {
    if (stepId === 'drive') {
      return 'Hold [RT] to drive to the Restaurant · [LT] brake · Left Stick to steer';
    }
    if (stepId === 'yardDropoff') {
      return 'Park at the Yard gate · Press [X] to exit On foot and drop off food';
    }
    if (stepId === 'driftBoost') {
      return 'Hold [LB] while turning to charge a Drift Boost';
    }
    return '';
  }

  if (backend === 'touch') {
    if (stepId === 'drive') {
      return 'Drag left stick to drive to the Restaurant · Drag right side to aim';
    }
    if (stepId === 'yardDropoff') {
      return 'Park at the Yard gate · Tap EXIT to deliver On foot';
    }
    if (stepId === 'driftBoost') {
      return 'Hold DRIFT while turning to charge a Drift Boost';
    }
    return '';
  }

  const kb = getNormalizedKeybindings(keybindings);
  if (stepId === 'drive') {
    const t = getPrimaryKeyLabel(kb, 'throttle') || 'W';
    const l = getPrimaryKeyLabel(kb, 'steerLeft') || 'A';
    const b = getPrimaryKeyLabel(kb, 'brake') || 'S';
    const r = getPrimaryKeyLabel(kb, 'steerRight') || 'D';
    return `Drive with [${t}/${l}/${b}/${r}] to pick up food · Aim with Mouse`;
  }
  if (stepId === 'yardDropoff') {
    const action = getPrimaryKeyLabel(kb, 'action') || 'E';
    return `Park at the Yard gate · Press [${action}] to exit On foot and drop off`;
  }
  if (stepId === 'driftBoost') {
    const handbrake = getPrimaryKeyLabel(kb, 'handbrake') || 'Space';
    return `Hold [${handbrake}] while turning to charge a Drift Boost`;
  }
  return '';
}

/**
 * Evaluate active Run 1 contextual onboarding hint, auto-dismissing completed
 * steps and persisting changes into `settings.onboardingHints`.
 * @param {{
 *   screen?: string,
 *   backend?: 'desktop' | 'gamepad' | 'touch',
 *   driving?: boolean,
 *   deliveryPhase?: 'pickup' | 'dropoff' | null,
 *   deliveriesCompleted?: number,
 *   distanceDriven?: number,
 *   distanceToTarget?: number,
 *   driftBoostTriggered?: boolean,
 * }} ctx
 * @param {Record<string, any> | null} settings
 * @param {{ storage?: Storage | null }} [opts]
 */
export function evaluateOnboardingHint(ctx = {}, settings = null, opts = {}) {
  if (ctx.screen !== 'playing') {
    return { visible: false, stepId: null, text: '', newlyDismissed: [] };
  }
  const rawDismissed = settings?.onboardingHints?.dismissed;
  if (areAllHintsDismissed(rawDismissed)) {
    return { visible: false, stepId: null, text: '', newlyDismissed: [] };
  }
  const deliveriesCompleted = Math.max(0, Number(ctx.deliveriesCompleted) || 0);
  if (!settings && deliveriesCompleted >= ONBOARDING_MAX_COMPLETED_DELIVERIES) {
    return { visible: false, stepId: null, text: '', newlyDismissed: [] };
  }
  const storage = opts?.storage === undefined ? globalThis.localStorage : opts.storage;
  const dismissedList = ensureHintState(settings);
  const dismissedSet = new Set(dismissedList);
  const newlyDismissed = [];

  const markDismissed = (id) => {
    if (dismissedSet.has(id)) return;
    dismissedSet.add(id);
    dismissedList.push(id);
    newlyDismissed.push(id);
  };

  const deliveryPhase = ctx.deliveryPhase ?? null;
  const driving = Boolean(ctx.driving);
  const distanceDriven = Math.max(0, Number(ctx.distanceDriven) || 0);
  const distanceToTarget = Number.isFinite(ctx.distanceToTarget) ? ctx.distanceToTarget : Infinity;
  const driftBoostTriggered = Boolean(ctx.driftBoostTriggered);

  // Auto-dismiss rules: each hint dismisses as soon as the player performs the action
  // or advances past the Run 1 Delivery 1–2 window.
  if (deliveriesCompleted >= ONBOARDING_MAX_COMPLETED_DELIVERIES) {
    for (const id of ONBOARDING_HINT_IDS) markDismissed(id);
  } else {
    if (
      distanceDriven >= DRIVE_HINT_DISMISS_DISTANCE_M ||
      deliveryPhase === 'dropoff' ||
      deliveriesCompleted >= 1
    ) {
      markDismissed('drive');
    }
    if (
      (!driving && deliveryPhase === 'dropoff' && distanceToTarget <= YARD_HINT_TRIGGER_DISTANCE_M) ||
      deliveriesCompleted >= 1
    ) {
      markDismissed('yardDropoff');
    }
    if (driftBoostTriggered) {
      markDismissed('driftBoost');
    }
  }

  if (newlyDismissed.length > 0 && settings) {
    settings.onboardingHints = { dismissed: [...dismissedList] };
    saveSettings(settings, storage);
  }

  if (deliveriesCompleted >= ONBOARDING_MAX_COMPLETED_DELIVERIES) {
    return { visible: false, stepId: null, text: '', newlyDismissed };
  }

  let activeStepId = null;
  if (!dismissedSet.has('drive')) {
    activeStepId = 'drive';
  } else if (
    !dismissedSet.has('yardDropoff') &&
    driving &&
    deliveryPhase === 'dropoff' &&
    distanceToTarget <= YARD_HINT_TRIGGER_DISTANCE_M
  ) {
    activeStepId = 'yardDropoff';
  } else if (
    !dismissedSet.has('driftBoost') &&
    driving &&
    (deliveryPhase === 'dropoff' || deliveriesCompleted >= 1)
  ) {
    activeStepId = 'driftBoost';
  }

  if (!activeStepId) {
    return { visible: false, stepId: null, text: '', newlyDismissed };
  }

  const text = formatOnboardingHintText(
    activeStepId,
    ctx.backend ?? 'desktop',
    settings?.keybindings ?? null,
  );
  return { visible: Boolean(text), stepId: activeStepId, text, newlyDismissed };
}
