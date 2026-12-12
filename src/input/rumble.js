// Progressive haptic rumble & mobile vibration helper (ADR-0007, ticket #129).
// Strictly progressive enhancement: uses Gamepad `vibrationActuator.playEffect('dual-rumble')`
// and Android `navigator.vibrate(durationMs)`, never deprecated `hapticActuators`.
// Gated by `settings.rumble` and zeroed when `settings.reducedMotion` is true.

import { selectConnectedGamepad } from './gamepadControls.js';

const MAX_DURATION_MS = 250;
const SHOT_THROTTLE_MS = 75;

export const RUMBLE_PRESETS = Object.freeze({
  shot: Object.freeze({ strong: 0.12, weak: 0.2, durationMs: 35, vibrateMs: 12 }),
  carCollision: Object.freeze({ strong: 0.45, weak: 0.55, durationMs: 95, vibrateMs: 28 }),
  explosion: Object.freeze({ strong: 0.7, weak: 0.85, durationMs: 140, vibrateMs: 40 }),
  heartLoss: Object.freeze({ strong: 0.65, weak: 0.5, durationMs: 130, vibrateMs: 35 }),
  carWreck: Object.freeze({ strong: 0.95, weak: 0.9, durationMs: 180, vibrateMs: 60 }),
  delivery: Object.freeze({ strong: 0.25, weak: 0.45, durationMs: 85, vibrateMs: 20 }),
});

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function clampDuration(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_DURATION_MS, Math.round(n));
}

/**
 * Trigger a progressive haptic pulse on the active Gamepad (`dual-rumble`)
 * or Touch device (`navigator.vibrate`). Fails silently when unsupported or
 * when disabled by `enabled === false` or `reducedMotion === true`.
 * @param {{
 *   strong?: number,
 *   weak?: number,
 *   durationMs?: number,
 *   vibrateMs?: number,
 *   enabled?: boolean,
 *   reducedMotion?: boolean,
 *   activeBackend?: string,
 *   activeIndex?: number | null,
 *   getGamepads?: () => ArrayLike<Gamepad | null | undefined>,
 *   navigatorObj?: Navigator | Record<string, any> | null,
 * }} opts
 * @returns {boolean} true if a haptic command was dispatched
 */
export function triggerRumble(opts = {}) {
  if (opts.enabled === false || opts.reducedMotion === true) return false;
  const duration = clampDuration(opts.durationMs);
  const strongMagnitude = clamp01(opts.strong);
  const weakMagnitude = clamp01(opts.weak);
  if (duration <= 0 && clampDuration(opts.vibrateMs) <= 0) return false;

  if (opts.activeBackend === 'gamepad') {
    if (duration <= 0 || (strongMagnitude <= 0 && weakMagnitude <= 0)) return false;
    const nav = opts.navigatorObj ?? globalThis.navigator;
    const pads =
      typeof opts.getGamepads === 'function'
        ? opts.getGamepads()
        : typeof nav?.getGamepads === 'function'
          ? nav.getGamepads()
          : [];
    const gp = selectConnectedGamepad(pads, opts.activeIndex ?? null);
    const actuator = gp?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return false;
    try {
      const promise = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude,
        weakMagnitude,
      });
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  if (opts.activeBackend === 'touch') {
    const vibrateMs = clampDuration(opts.vibrateMs ?? opts.durationMs);
    if (vibrateMs <= 0) return false;
    const nav = opts.navigatorObj ?? globalThis.navigator;
    if (typeof nav?.vibrate !== 'function') return false;
    try {
      nav.vibrate(vibrateMs);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Create a semantic `feedback` router subscriber for progressive haptic rumble.
 * @param {{
 *   getSettings: () => { rumble?: boolean, reducedMotion?: boolean } | null,
 *   getActiveBackend: () => string,
 *   getGamepadIndex: () => number | null,
 *   getGamepads?: () => ArrayLike<Gamepad | null | undefined>,
 *   navigatorObj?: Navigator | Record<string, any> | null,
 *   now?: () => number,
 * }} deps
 */
export function createRumbleFeedbackSubscriber({
  getSettings,
  getActiveBackend,
  getGamepadIndex,
  getGamepads,
  navigatorObj = globalThis.navigator,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
}) {
  let lastShotAt = -Infinity;

  function firePreset(preset, scale = 1) {
    const settings = getSettings?.();
    return triggerRumble({
      strong: preset.strong * scale,
      weak: preset.weak * scale,
      durationMs: preset.durationMs,
      vibrateMs: preset.vibrateMs,
      enabled: settings?.rumble !== false,
      reducedMotion: Boolean(settings?.reducedMotion),
      activeBackend: getActiveBackend?.(),
      activeIndex: getGamepadIndex?.() ?? null,
      getGamepads,
      navigatorObj,
    });
  }

  return {
    onShot() {
      const t = now();
      if (t - lastShotAt < SHOT_THROTTLE_MS) return;
      lastShotAt = t;
      firePreset(RUMBLE_PRESETS.shot);
    },
    onCarCollision(payload) {
      const speed = Number(payload?.speed ?? 0);
      const scale = Number.isFinite(speed) && speed > 0 ? Math.max(0.35, Math.min(1, speed / 18)) : 0.7;
      firePreset(RUMBLE_PRESETS.carCollision, scale);
    },
    onExplosion() {
      firePreset(RUMBLE_PRESETS.explosion);
    },
    onHeartLoss() {
      firePreset(RUMBLE_PRESETS.heartLoss);
    },
    onCarWreck() {
      firePreset(RUMBLE_PRESETS.carWreck);
    },
    onDeliveryEvent(payload) {
      if (payload?.event === 'completed' || payload?.event === 'stop1') {
        firePreset(RUMBLE_PRESETS.delivery);
      }
    },
  };
}
