// Logic layer: persistent Settings (Controls, Sound, Camera shake), camera
// shake state, and confirmed Reset progress (ticket #56). Pure - no three.js
// and no DOM.

import { loadControlsSetting, saveControlsSetting } from './input.js';
import { META_STORAGE_KEY } from './metaProgression.js';
import { CHECKPOINT_STORAGE_KEY } from './checkpoint.js';

export const SOUND_SETTING_KEY = 'blink-sound-setting';
export const CAMERA_SHAKE_SETTING_KEY = 'blink-camera-shake-setting';

/**
 * Storage keys cleared by Reset progress (Stars, Passive Upgrades, career
 * line, and checkpoint). Settings keys are intentionally excluded.
 */
export const PROGRESS_STORAGE_KEYS = {
  meta: 'blink-meta-progress',
  metaProgression: META_STORAGE_KEY,
  stars: 'blink-stars',
  passiveUpgrades: 'blink-passive-upgrades',
  career: 'blink-career',
  checkpoint: 'blink-checkpoint',
  runCheckpoint: CHECKPOINT_STORAGE_KEY,
};

function readBool(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeBool(storage, key, value) {
  try {
    storage?.setItem?.(key, value ? 'true' : 'false');
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

/**
 * Load all persisted Settings with safe defaults.
 * @param {Storage | null} [storage]
 * @returns {{ controls: 'auto' | 'touch' | 'desktop', sound: boolean, cameraShake: boolean }}
 */
export function loadSettings(storage = globalThis.localStorage) {
  return {
    controls: loadControlsSetting(storage),
    sound: readBool(storage, SOUND_SETTING_KEY, true),
    cameraShake: readBool(storage, CAMERA_SHAKE_SETTING_KEY, true),
  };
}

/**
 * Persist all Settings to storage.
 * @param {{ controls?: string, sound: boolean, cameraShake: boolean }} settings
 * @param {Storage | null} [storage]
 */
export function saveSettings(settings, storage = globalThis.localStorage) {
  if (settings.controls) saveControlsSetting(settings.controls, storage);
  writeBool(storage, SOUND_SETTING_KEY, Boolean(settings.sound));
  writeBool(storage, CAMERA_SHAKE_SETTING_KEY, Boolean(settings.cameraShake));
}

/**
 * Toggle Sound setting and persist.
 * @param {{ sound: boolean }} settings
 * @param {boolean} enabled
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function setSoundEnabled(settings, enabled, storage = globalThis.localStorage) {
  settings.sound = Boolean(enabled);
  writeBool(storage, SOUND_SETTING_KEY, settings.sound);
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
  settings.cameraShake = Boolean(enabled);
  writeBool(storage, CAMERA_SHAKE_SETTING_KEY, settings.cameraShake);
  return settings.cameraShake;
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
 * Clear Stars, Passive Upgrades, career line, and checkpoint from storage
 * while preserving user Settings.
 * @param {Storage | null} [storage]
 * @param {Function} [onReset]
 */
export function resetProgress(storage = globalThis.localStorage, onReset = null) {
  try {
    for (const key of Object.values(PROGRESS_STORAGE_KEYS)) {
      storage?.removeItem?.(key);
    }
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
