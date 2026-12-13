// Logic layer: persistent Settings (schemaVersion 2), camera shake state,
// and confirmed Reset progress (tickets #56, #115). Pure - no three.js or DOM.

import { CHECKPOINT_STORAGE_KEY, LEGACY_CHECKPOINT_STORAGE_KEY } from './checkpoint.js';
import { LEGACY_META_STORAGE_KEY, META_STORAGE_KEY } from './metaProgression.js';

export const SETTINGS_SCHEMA_VERSION = 2;
export const SETTINGS_STORAGE_KEY = 'orbit_eats_settings_v2';
export const MIGRATION_SENTINEL_KEY = 'orbit_eats_migrated_v2';

export const LEGACY_SOUND_SETTING_KEY = 'blink-sound-setting';
export const LEGACY_CAMERA_SHAKE_SETTING_KEY = 'blink-camera-shake-setting';

export const VALID_SETTINGS_CONTROLS = Object.freeze(['auto', 'touch', 'desktop', 'gamepad']);
export const VALID_GRAPHICS_QUALITIES = Object.freeze(['auto', 'low', 'medium', 'high', 'ultra']);
export const VALID_TOUCH_SIZES = Object.freeze(['small', 'medium', 'large']);

const CONTROLS_SET = new Set(VALID_SETTINGS_CONTROLS);
const QUALITY_SET = new Set(VALID_GRAPHICS_QUALITIES);
const TOUCH_SIZE_SET = new Set(VALID_TOUCH_SIZES);

/**
 * Storage keys cleared by Reset progress (Stars, Passive Upgrades, career
 * line, Milestones, and checkpoint — both v2 and legacy v1). Settings keys
 * and the migration sentinel are intentionally preserved.
 */
export const PROGRESS_STORAGE_KEYS = [
  META_STORAGE_KEY,
  CHECKPOINT_STORAGE_KEY,
  LEGACY_META_STORAGE_KEY,
  LEGACY_CHECKPOINT_STORAGE_KEY,
];

function clampUnit(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function clampRange(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeKeybindings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [action, binding] of Object.entries(raw)) {
    if (typeof action !== 'string' || !action.trim()) continue;
    if (typeof binding === 'string' && binding.trim()) {
      out[action.trim()] = binding.trim();
    } else if (Array.isArray(binding)) {
      const codes = binding
        .filter((c) => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim());
      if (codes.length > 0) out[action.trim()] = codes;
    }
  }
  return out;
}

function sanitizeOnboardingHints(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { dismissed: [] };
  }
  const list = Array.isArray(raw.dismissed) ? raw.dismissed : [];
  const seen = new Set();
  const dismissed = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    dismissed.push(trimmed);
  }
  return { dismissed };
}

/**
 * Create a fresh v2 Settings object with all reserved additive fields.
 */
export function createDefaultSettings() {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    controls: 'auto',
    sound: true,
    cameraShake: true,
    masterVolume: 1,
    sfxVolume: 1,
    musicVolume: 0.7,
    graphicsQuality: 'auto',
    reducedMotion: false,
    perfHud: false,
    keybindings: {},
    onboardingHints: { dismissed: [] },
    gamepadDeadzone: 0.15,
    touchSize: 'medium',
    aimAssist: true,
    rumble: true,
  };
}

/**
 * Normalize a raw settings object into a complete v2 Settings shape.
 */
export function normalizeSettings(raw) {
  const base = createDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  if (CONTROLS_SET.has(raw.controls)) base.controls = raw.controls;
  if (typeof raw.sound === 'boolean') base.sound = raw.sound;
  if (typeof raw.cameraShake === 'boolean') base.cameraShake = raw.cameraShake;
  base.masterVolume = clampUnit(raw.masterVolume, base.masterVolume);
  base.sfxVolume = clampUnit(raw.sfxVolume, base.sfxVolume);
  base.musicVolume = clampUnit(raw.musicVolume, base.musicVolume);
  if (QUALITY_SET.has(raw.graphicsQuality)) base.graphicsQuality = raw.graphicsQuality;
  if (typeof raw.reducedMotion === 'boolean') base.reducedMotion = raw.reducedMotion;
  if (typeof raw.perfHud === 'boolean') base.perfHud = raw.perfHud;
  base.keybindings = sanitizeKeybindings(raw.keybindings);
  base.onboardingHints = sanitizeOnboardingHints(raw.onboardingHints);
  base.gamepadDeadzone = clampRange(raw.gamepadDeadzone, 0.05, 0.5, base.gamepadDeadzone);
  if (TOUCH_SIZE_SET.has(raw.touchSize)) base.touchSize = raw.touchSize;
  if (typeof raw.aimAssist === 'boolean') base.aimAssist = raw.aimAssist;
  if (typeof raw.rumble === 'boolean') base.rumble = raw.rumble;
  return base;
}

/**
 * Detect the user's OS/browser prefers-reduced-motion preference safely.
 * @param {Window & typeof globalThis | { matchMedia?: Function } | null} [win]
 * @returns {boolean}
 */
export function detectSystemReducedMotion(win = globalThis) {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * Load all persisted Settings from `orbit_eats_settings_v2` with safe defaults.
 * When `reducedMotion` is not explicitly saved in storage, auto-defaults from
 * `prefers-reduced-motion: reduce`.
 * @param {Storage | null} [storage]
 * @param {{ win?: any }} [opts]
 */
export function loadSettings(storage = globalThis.localStorage, opts = {}) {
  const base = createDefaultSettings();
  const sysReduced = detectSystemReducedMotion(opts?.win ?? globalThis);
  base.reducedMotion = sysReduced;
  try {
    const raw = storage?.getItem?.(SETTINGS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
    if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== SETTINGS_SCHEMA_VERSION) {
      return base;
    }
    const normalized = normalizeSettings(parsed);
    if (typeof parsed.reducedMotion !== 'boolean') {
      normalized.reducedMotion = sysReduced;
    }
    return normalized;
  } catch {
    return base;
  }
}

/**
 * Persist all Settings to `orbit_eats_settings_v2`.
 * @param {Record<string, any>} settings
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function saveSettings(settings, storage = globalThis.localStorage) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const normalized = normalizeSettings(settings);
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

function mergeAndSaveSetting(settings, patch, storage) {
  const current = loadSettings(storage);
  const merged = normalizeSettings({ ...current, ...settings, ...patch });
  Object.assign(settings, patch);
  saveSettings(merged, storage);
  return merged;
}

/**
 * Toggle Sound setting and persist.
 * @param {{ sound: boolean }} settings
 * @param {boolean} enabled
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function setSoundEnabled(settings, enabled, storage = globalThis.localStorage) {
  const next = Boolean(enabled);
  mergeAndSaveSetting(settings, { sound: next }, storage);
  return settings.sound;
}

/**
 * Toggle Camera shake setting and persist.
 * @param {{ cameraShake: boolean }} settings
 * @param {boolean} enabled
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function setCameraShakeEnabled(settings, enabled, storage = globalThis.localStorage) {
  const next = Boolean(enabled);
  mergeAndSaveSetting(settings, { cameraShake: next }, storage);
  return settings.cameraShake;
}

/**
 * Toggle Reduced Motion setting and persist.
 * @param {{ reducedMotion: boolean }} settings
 * @param {boolean} enabled
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function setReducedMotionEnabled(settings, enabled, storage = globalThis.localStorage) {
  const next = Boolean(enabled);
  mergeAndSaveSetting(settings, { reducedMotion: next }, storage);
  return settings.reducedMotion;
}

/**
 * Create camera shake state.
 * @returns {{ intensity: number, remaining: number, duration: number, phase: number }}
 */
export function createCameraShake() {
  return { intensity: 0, remaining: 0, duration: 0, phase: 0 };
}

/**
 * Trigger a camera shake impulse (keeps the stronger/longer impulse if already shaking).
 * @param {{ intensity: number, remaining: number, duration: number, phase: number }} shake
 * @param {number} intensity
 * @param {number} duration
 */
export function triggerCameraShake(shake, intensity, duration) {
  if (intensity <= 0 || duration <= 0) return;
  shake.intensity = Math.max(shake.intensity, intensity);
  shake.remaining = Math.max(shake.remaining, duration);
  shake.duration = Math.max(shake.duration, duration);
}

/**
 * Step camera shake and return a 2D local-plane offset `{ x, y }`.
 * Returns `{ x: 0, y: 0 }` whenever Camera shake is disabled or inactive.
 * @param {{ intensity: number, remaining: number, duration: number, phase: number }} shake
 * @param {number} dt
 * @param {boolean} enabled
 * @returns {{ x: number, y: number }}
 */
export function stepCameraShake(shake, dt, enabled) {
  if (!enabled || shake.remaining <= 0 || shake.duration <= 0) {
    shake.remaining = Math.max(0, shake.remaining - dt);
    if (shake.remaining <= 0) {
      shake.intensity = 0;
      shake.duration = 0;
    }
    return { x: 0, y: 0 };
  }
  shake.remaining = Math.max(0, shake.remaining - dt);
  shake.phase += dt * 47;
  const falloff = shake.remaining / shake.duration;
  const amp = shake.intensity * falloff;
  if (shake.remaining <= 0) {
    shake.intensity = 0;
    shake.duration = 0;
  }
  return {
    x: Math.sin(shake.phase) * amp,
    y: Math.cos(shake.phase * 1.37) * amp,
  };
}

/**
 * Clear Stars, Passive Upgrades, career line, Milestones, and checkpoint from
 * storage (v2 and legacy v1 keys) while preserving user Settings and keeping
 * the migration sentinel so reload never resurrects legacy Stars.
 * @param {Storage | null} [storage]
 * @param {Function} [onReset]
 */
export function resetProgress(storage = globalThis.localStorage, onReset = null) {
  try {
    for (const key of PROGRESS_STORAGE_KEYS) {
      storage?.removeItem?.(key);
    }
    storage?.setItem?.(MIGRATION_SENTINEL_KEY, '1');
  } catch {
    // Ignore storage errors.
  }
  if (typeof onReset === 'function') onReset();
}

/**
 * Two-step confirmation state for Reset progress.
 * @returns {{ pending: boolean }}
 */
export function createResetConfirmation() {
  return { pending: false };
}

/**
 * Step 1: arm the confirmation prompt.
 * @param {{ pending: boolean }} state
 */
export function requestReset(state) {
  state.pending = true;
}

/**
 * Cancel a pending reset confirmation.
 * @param {{ pending: boolean }} state
 */
export function cancelReset(state) {
  state.pending = false;
}

/**
 * Step 2: execute Reset progress only if confirmation is armed.
 * @param {{ pending: boolean }} state
 * @param {Storage | null} [storage]
 * @param {Function} [onReset]
 * @returns {boolean} true if progress was reset
 */
export function confirmReset(state, storage = globalThis.localStorage, onReset = null) {
  if (!state.pending) return false;
  state.pending = false;
  resetProgress(storage, onReset);
  return true;
}
