// Logic layer: versioned Orbit Eats v2 save migration, JSON Export/Import
// validation, and Firefox-safe persistent storage helper (ADR-0010, ticket #115).
// Pure, zero Three.js or DOM dependencies; storage and navigator are injectable.

import { LEGACY_CONTROLS_SETTING_KEY } from '../input/input.js';
import {
  CHECKPOINT_SCHEMA_VERSION,
  CHECKPOINT_STORAGE_KEY,
  LEGACY_CHECKPOINT_STORAGE_KEY,
  clearCheckpoint,
  isValidCheckpoint,
  loadCheckpoint,
  normalizeCheckpoint,
  saveCheckpoint,
} from './checkpoint.js';
import {
  LEGACY_META_STORAGE_KEY,
  META_STORAGE_KEY,
  PASSIVE_UPGRADES,
  PASSIVE_UPGRADE_MAX_RANK,
  loadMetaState,
  normalizeMetaState,
  saveMetaState,
} from './metaProgression.js';
import {
  LEGACY_CAMERA_SHAKE_SETTING_KEY,
  LEGACY_SOUND_SETTING_KEY,
  MIGRATION_SENTINEL_KEY,
  SETTINGS_STORAGE_KEY,
  VALID_GRAPHICS_QUALITIES,
  VALID_SETTINGS_CONTROLS,
  VALID_TOUCH_SIZES,
  createDefaultSettings,
  loadSettings,
  normalizeSettings,
  saveSettings,
} from './settings.js';

export const SAVE_SCHEMA_VERSION = 2;
export const SAVE_GAME_ID = 'orbit-eats';
export const MAX_IMPORT_BYTES = 64 * 1024;
export const TARGET_SAVE_FOOTPRINT_BYTES = 5 * 1024;

export const V2_STORAGE_KEYS = Object.freeze([
  META_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  CHECKPOINT_STORAGE_KEY,
  MIGRATION_SENTINEL_KEY,
]);

const MAX_STARS = 1_000_000_000;
const MAX_STRING_LIST_ITEMS = 200;
const MAX_STRING_ITEM_LEN = 64;
const MAX_KEYBINDING_ENTRIES = 32;

const TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'game',
  'exportedAt',
  'meta',
  'settings',
  'checkpoint',
]);
const META_KEYS = new Set(['schemaVersion', 'stars', 'upgrades', 'career', 'milestones']);
const UPGRADE_IDS = new Set(PASSIVE_UPGRADES.map((u) => u.id));
const CAREER_INT_KEYS = new Set([
  'totalDeliveries',
  'totalZombiesDestroyed',
  'bestHotStreak',
  'bossesDefeated',
  'shiftsCompleted',
]);
const CAREER_FLOAT_KEYS = new Set(['bestRunTime', 'totalDistanceDriven', 'bestOvertimeTime']);
const MILESTONE_KEYS = new Set(['claimed', 'unlockedCars', 'unlockedPerks']);
const SETTINGS_KEYS = new Set([
  'schemaVersion',
  'controls',
  'sound',
  'cameraShake',
  'masterVolume',
  'sfxVolume',
  'musicVolume',
  'graphicsQuality',
  'reducedMotion',
  'perfHud',
  'keybindings',
  'onboardingHints',
  'gamepadDeadzone',
  'touchSize',
  'aimAssist',
  'rumble',
]);

const VALID_CONTROLS_SET = new Set(VALID_SETTINGS_CONTROLS);
const VALID_QUALITY_SET = new Set(VALID_GRAPHICS_QUALITIES);
const VALID_TOUCH_SIZE_SET = new Set(VALID_TOUCH_SIZES);

function defaultStorage() {
  try {
    return globalThis?.localStorage ?? null;
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegInt(value, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function isNonNegFinite(value, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

function utf8ByteLength(str) {
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
}

function safeGetItem(storage, key) {
  try {
    return storage?.getItem?.(key) ?? null;
  } catch {
    return null;
  }
}

function safeSetItem(storage, key, value) {
  try {
    storage?.setItem?.(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveItem(storage, key) {
  try {
    storage?.removeItem?.(key);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Measure the total UTF-8 byte footprint of all versioned `orbit_eats_*` keys.
 * @param {Storage | null} [storage]
 */
export function measureSaveFootprintBytes(storage = defaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return 0;
  let total = 0;
  for (const key of V2_STORAGE_KEYS) {
    const raw = safeGetItem(storage, key);
    if (typeof raw === 'string') total += utf8ByteLength(raw);
  }
  return total;
}

/**
 * Perform one-time idempotent migration from legacy `blink_*` / `blink-*`
 * localStorage keys to versioned `orbit_eats_*_v2` keys (`schemaVersion: 2`).
 * Each domain migrates independently so one corrupt key never blocks others.
 * @param {Storage | null} [storage]
 */
export function migrateLegacySaves(storage = defaultStorage()) {
  const result = {
    migrated: false,
    alreadyMigrated: false,
    domains: { meta: false, settings: false, checkpoint: false },
    warnings: [],
  };
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    return result;
  }
  if (safeGetItem(storage, MIGRATION_SENTINEL_KEY) === '1') {
    result.alreadyMigrated = true;
    return result;
  }

  // 1. Meta progression (Stars, Passive Upgrades, Career, unlocked Garage Cars)
  const existingMeta = safeGetItem(storage, META_STORAGE_KEY);
  const legacyMetaRaw = safeGetItem(storage, LEGACY_META_STORAGE_KEY);
  if (!existingMeta && legacyMetaRaw !== null) {
    try {
      const parsed = JSON.parse(legacyMetaRaw);
      if (isPlainObject(parsed)) {
        const normalized = normalizeMetaState(parsed);
        if (saveMetaState(normalized, storage)) {
          result.domains.meta = true;
        }
      } else {
        result.warnings.push('Legacy meta progression was not an object; skipped.');
      }
    } catch {
      result.warnings.push('Legacy meta progression was corrupt JSON; skipped.');
    }
  }

  // 2. Settings (Controls, Sound, Camera shake)
  const existingSettings = safeGetItem(storage, SETTINGS_STORAGE_KEY);
  const legacyControls = safeGetItem(storage, LEGACY_CONTROLS_SETTING_KEY);
  const legacySound = safeGetItem(storage, LEGACY_SOUND_SETTING_KEY);
  const legacyShake = safeGetItem(storage, LEGACY_CAMERA_SHAKE_SETTING_KEY);
  if (!existingSettings && (legacyControls !== null || legacySound !== null || legacyShake !== null)) {
    const nextSettings = createDefaultSettings();
    if (legacyControls !== null && VALID_CONTROLS_SET.has(legacyControls)) {
      nextSettings.controls = legacyControls;
    }
    if (legacySound === 'true') nextSettings.sound = true;
    else if (legacySound === 'false') nextSettings.sound = false;
    if (legacyShake === 'true') nextSettings.cameraShake = true;
    else if (legacyShake === 'false') nextSettings.cameraShake = false;
    if (saveSettings(nextSettings, storage)) {
      result.domains.settings = true;
    }
  }

  // 3. Active Run checkpoint (including Garage Car archetype & legacy gunIndex)
  const existingCp = safeGetItem(storage, CHECKPOINT_STORAGE_KEY);
  const legacyCpRaw = safeGetItem(storage, LEGACY_CHECKPOINT_STORAGE_KEY);
  if (!existingCp && legacyCpRaw !== null) {
    try {
      const parsed = JSON.parse(legacyCpRaw);
      const normalized = normalizeCheckpoint(parsed);
      if (normalized && saveCheckpoint(normalized, storage)) {
        result.domains.checkpoint = true;
      } else {
        result.warnings.push('Legacy checkpoint failed validation; skipped.');
      }
    } catch {
      result.warnings.push('Legacy checkpoint was corrupt JSON; skipped.');
    }
  }

  safeSetItem(storage, MIGRATION_SENTINEL_KEY, '1');
  result.migrated = result.domains.meta || result.domains.settings || result.domains.checkpoint;
  return result;
}

/**
 * Export all persisted v2 player data into a versioned bundle object.
 * @param {Storage | null} [storage]
 * @param {{ exportedAt?: string }} [opts]
 */
export function exportSaveData(storage = defaultStorage(), opts = {}) {
  const meta = loadMetaState(storage);
  const settings = loadSettings(storage);
  const checkpoint = loadCheckpoint(storage);
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    game: SAVE_GAME_ID,
    exportedAt: typeof opts.exportedAt === 'string' ? opts.exportedAt : new Date().toISOString(),
    meta,
    settings,
    checkpoint,
  };
}

/**
 * Serialize the player's save bundle to formatted JSON.
 * @param {Storage | null} [storage]
 * @param {{ exportedAt?: string, pretty?: boolean }} [opts]
 */
export function serializeSaveExport(storage = defaultStorage(), opts = {}) {
  const payload = exportSaveData(storage, opts);
  return opts.pretty === false ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
}

function validateStringArray(value, label, maxItems = MAX_STRING_LIST_ITEMS) {
  if (!Array.isArray(value)) return `${label} must be an array.`;
  if (value.length > maxItems) return `${label} exceeds max length (${maxItems}).`;
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.length > MAX_STRING_ITEM_LEN) {
      return `${label} contains an invalid entry.`;
    }
  }
  return null;
}

function validateMetaSection(meta) {
  if (!isPlainObject(meta)) return 'Save meta section is missing or invalid.';
  for (const key of Object.keys(meta)) {
    if (!META_KEYS.has(key)) return `Unknown meta field: ${key}.`;
  }
  if (meta.schemaVersion !== undefined && meta.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return 'Unsupported meta schemaVersion.';
  }
  if (!isNonNegInt(meta.stars, MAX_STARS)) {
    return 'Meta stars must be a non-negative integer.';
  }
  if (!isPlainObject(meta.upgrades)) {
    return 'Meta upgrades must be an object.';
  }
  for (const [id, rank] of Object.entries(meta.upgrades)) {
    if (!UPGRADE_IDS.has(id)) return `Unknown Passive Upgrade: ${id}.`;
    if (!isNonNegInt(rank, PASSIVE_UPGRADE_MAX_RANK)) {
      return `Passive Upgrade ${id} rank must be an integer 0..${PASSIVE_UPGRADE_MAX_RANK}.`;
    }
  }
  if (!isPlainObject(meta.career)) {
    return 'Meta career must be an object.';
  }
  for (const [key, val] of Object.entries(meta.career)) {
    if (CAREER_INT_KEYS.has(key)) {
      if (!isNonNegInt(val)) return `Career field ${key} must be a non-negative integer.`;
    } else if (CAREER_FLOAT_KEYS.has(key)) {
      if (!isNonNegFinite(val)) return `Career field ${key} must be a non-negative finite number.`;
    } else {
      return `Unknown career field: ${key}.`;
    }
  }
  if (meta.milestones !== undefined) {
    if (!isPlainObject(meta.milestones)) return 'Meta milestones must be an object.';
    for (const [key, val] of Object.entries(meta.milestones)) {
      if (!MILESTONE_KEYS.has(key)) return `Unknown milestones field: ${key}.`;
      const err = validateStringArray(val, `milestones.${key}`);
      if (err) return err;
    }
  }
  return null;
}

function validateKeybindings(kb) {
  if (!isPlainObject(kb)) return 'settings.keybindings must be an object.';
  const entries = Object.entries(kb);
  if (entries.length > MAX_KEYBINDING_ENTRIES) return 'settings.keybindings has too many entries.';
  for (const [action, binding] of entries) {
    if (!action.trim() || action.length > 32) return 'Invalid keybinding action name.';
    if (typeof binding === 'string') {
      if (!binding.trim() || binding.length > 32) return `Invalid keybinding code for ${action}.`;
    } else if (Array.isArray(binding)) {
      if (binding.length === 0 || binding.length > 4) {
        return `Invalid keybinding list for ${action}.`;
      }
      for (const code of binding) {
        if (typeof code !== 'string' || !code.trim() || code.length > 32) {
          return `Invalid keybinding code for ${action}.`;
        }
      }
    } else {
      return `Invalid keybinding value for ${action}.`;
    }
  }
  return null;
}

function validateSettingsSection(settings) {
  if (!isPlainObject(settings)) return 'Save settings section is missing or invalid.';
  for (const key of Object.keys(settings)) {
    if (!SETTINGS_KEYS.has(key)) return `Unknown settings field: ${key}.`;
  }
  if (settings.schemaVersion !== undefined && settings.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return 'Unsupported settings schemaVersion.';
  }
  if (!VALID_CONTROLS_SET.has(settings.controls)) {
    return 'Invalid settings.controls mode.';
  }
  if (typeof settings.sound !== 'boolean') return 'settings.sound must be a boolean.';
  if (typeof settings.cameraShake !== 'boolean') return 'settings.cameraShake must be a boolean.';
  for (const volKey of ['masterVolume', 'sfxVolume', 'musicVolume']) {
    if (settings[volKey] !== undefined) {
      const v = settings[volKey];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
        return `settings.${volKey} must be a number between 0 and 1.`;
      }
    }
  }
  if (settings.graphicsQuality !== undefined && !VALID_QUALITY_SET.has(settings.graphicsQuality)) {
    return 'Invalid settings.graphicsQuality value.';
  }
  for (const boolKey of ['reducedMotion', 'perfHud', 'aimAssist', 'rumble']) {
    if (settings[boolKey] !== undefined && typeof settings[boolKey] !== 'boolean') {
      return `settings.${boolKey} must be a boolean.`;
    }
  }
  if (settings.gamepadDeadzone !== undefined) {
    const dz = settings.gamepadDeadzone;
    if (typeof dz !== 'number' || !Number.isFinite(dz) || dz < 0.05 || dz > 0.5) {
      return 'settings.gamepadDeadzone must be between 0.05 and 0.5.';
    }
  }
  if (settings.touchSize !== undefined && !VALID_TOUCH_SIZE_SET.has(settings.touchSize)) {
    return 'Invalid settings.touchSize value.';
  }
  if (settings.keybindings !== undefined) {
    const err = validateKeybindings(settings.keybindings);
    if (err) return err;
  }
  if (settings.onboardingHints !== undefined) {
    if (!isPlainObject(settings.onboardingHints)) {
      return 'settings.onboardingHints must be an object.';
    }
    for (const key of Object.keys(settings.onboardingHints)) {
      if (key !== 'dismissed') return `Unknown onboardingHints field: ${key}.`;
    }
    if (settings.onboardingHints.dismissed !== undefined) {
      const err = validateStringArray(settings.onboardingHints.dismissed, 'onboardingHints.dismissed', 64);
      if (err) return err;
    }
  }
  return null;
}

function validateCheckpointSection(cp) {
  if (cp === null || cp === undefined) return null;
  if (!isPlainObject(cp)) return 'Save checkpoint must be an object or null.';
  if (cp.schemaVersion !== CHECKPOINT_SCHEMA_VERSION) {
    return 'Save checkpoint must have schemaVersion 2.';
  }
  if (!isValidCheckpoint(cp)) {
    return 'Save checkpoint is missing required Run fields.';
  }
  if (!isNonNegFinite(cp.player?.hearts, 100) || !isNonNegFinite(cp.player?.maxHearts, 100)) {
    return 'Save checkpoint has invalid player Hearts.';
  }
  if (!isNonNegFinite(cp.car?.health, 100000) || !isNonNegFinite(cp.car?.maxHealth, 100000)) {
    return 'Save checkpoint has invalid Car health.';
  }
  return null;
}

/**
 * Strictly validate a raw JSON string or parsed object save payload.
 * Never mutates storage or throws.
 * @param {string | Record<string, any>} raw
 */
export function validateSaveImport(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return { ok: false, error: 'Save JSON is empty.' };
    if (utf8ByteLength(raw) > MAX_IMPORT_BYTES) {
      return { ok: false, error: 'Save file exceeds the 64 KB size limit.' };
    }
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Save file is not valid JSON.' };
    }
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Save data must be a JSON object.' };
  }
  for (const key of Object.keys(parsed)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, error: `Unknown top-level field: ${key}.` };
    }
  }
  if (parsed.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported save schemaVersion (expected ${SAVE_SCHEMA_VERSION}).` };
  }
  if (parsed.game !== SAVE_GAME_ID) {
    return { ok: false, error: 'Save file is not an Orbit Eats save.' };
  }
  if (parsed.exportedAt !== undefined) {
    if (typeof parsed.exportedAt !== 'string' || parsed.exportedAt.length > 64) {
      return { ok: false, error: 'Invalid exportedAt timestamp.' };
    }
  }

  const metaErr = validateMetaSection(parsed.meta);
  if (metaErr) return { ok: false, error: metaErr };

  const settingsErr = validateSettingsSection(parsed.settings);
  if (settingsErr) return { ok: false, error: settingsErr };

  const cpErr = validateCheckpointSection(parsed.checkpoint);
  if (cpErr) return { ok: false, error: cpErr };

  const meta = normalizeMetaState(parsed.meta);
  const settings = normalizeSettings(parsed.settings);
  const checkpoint = parsed.checkpoint ? normalizeCheckpoint(parsed.checkpoint) : null;
  if (parsed.checkpoint && !checkpoint) {
    return { ok: false, error: 'Save checkpoint failed normalization.' };
  }

  let upgradeRanks = 0;
  for (const u of PASSIVE_UPGRADES) upgradeRanks += meta.upgrades[u.id] ?? 0;

  return {
    ok: true,
    data: {
      schemaVersion: SAVE_SCHEMA_VERSION,
      game: SAVE_GAME_ID,
      exportedAt: parsed.exportedAt ?? new Date().toISOString(),
      meta,
      settings,
      checkpoint,
    },
    summary: {
      stars: meta.stars,
      upgradeRanks,
      totalDeliveries: meta.career.totalDeliveries,
      hasCheckpoint: checkpoint !== null,
    },
  };
}

/**
 * Validate and atomically write an imported save payload to v2 storage.
 * Rejected payloads never touch existing storage.
 * @param {string | Record<string, any>} raw
 * @param {Storage | null} [storage]
 */
export function importSaveData(raw, storage = defaultStorage()) {
  const validated = validateSaveImport(raw);
  if (!validated.ok) return validated;
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, error: 'Storage is unavailable.' };
  }
  const { meta, settings, checkpoint } = validated.data;
  const metaSaved = saveMetaState(meta, storage);
  const settingsSaved = saveSettings(settings, storage);
  if (!metaSaved || !settingsSaved) {
    return { ok: false, error: 'Could not write save data to storage.' };
  }
  if (checkpoint) {
    if (!saveCheckpoint(checkpoint, storage)) {
      return { ok: false, error: 'Could not write Run checkpoint to storage.' };
    }
  } else {
    clearCheckpoint(storage);
  }
  safeRemoveItem(storage, LEGACY_META_STORAGE_KEY);
  safeSetItem(storage, MIGRATION_SENTINEL_KEY, '1');
  return validated;
}

/**
 * Two-step confirmation state for Save Import.
 */
export function createImportConfirmation() {
  return { pending: false, raw: null, summary: null, error: null };
}

/**
 * Step 1: validate a candidate save JSON and arm import confirmation.
 */
export function stageSaveImport(state, raw) {
  const res = validateSaveImport(raw);
  if (!res.ok) {
    state.pending = false;
    state.raw = null;
    state.summary = null;
    state.error = res.error;
    return { ok: false, error: res.error };
  }
  state.pending = true;
  state.raw = raw;
  state.summary = res.summary;
  state.error = null;
  return { ok: true, summary: res.summary };
}

/**
 * Cancel a pending save import confirmation.
 */
export function cancelSaveImport(state) {
  state.pending = false;
  state.raw = null;
  state.summary = null;
  state.error = null;
}

/**
 * Step 2: commit a staged save import only when confirmation is armed.
 */
export function confirmSaveImport(state, storage = defaultStorage(), onImported = null) {
  if (!state.pending || state.raw === null) {
    return { ok: false, error: 'No pending save import to confirm.' };
  }
  const raw = state.raw;
  cancelSaveImport(state);
  const res = importSaveData(raw, storage);
  if (res.ok && typeof onImported === 'function') {
    onImported(res.data);
  }
  return res;
}

/**
 * Return true when the user agent string identifies Firefox (desktop/Android/iOS).
 * @param {string} [userAgent]
 */
export function isFirefoxUserAgent(userAgent = globalThis?.navigator?.userAgent ?? '') {
  return typeof userAgent === 'string' && /firefox|fxios/i.test(userAgent);
}

/**
 * Opportunistically request persistent origin storage (`navigator.storage.persist()`).
 * Deferred automatically on Firefox unless `userInitiated: true` so Firefox never
 * displays a cold-start or background permission prompt (ADR-0010, ticket #115).
 * Safe no-op when `navigator.storage.persist` is unavailable or rejects.
 * @param {{
 *   navigatorObj?: Navigator | Record<string, any> | null,
 *   userInitiated?: boolean,
 * }} [opts]
 */
export async function requestPersistentStorage({
  navigatorObj = globalThis?.navigator ?? null,
  userInitiated = false,
} = {}) {
  const storageMgr = navigatorObj?.storage;
  if (!storageMgr || typeof storageMgr.persist !== 'function') {
    return { supported: false, persisted: false, deferred: false };
  }
  try {
    if (typeof storageMgr.persisted === 'function') {
      const already = await storageMgr.persisted();
      if (already) {
        return { supported: true, persisted: true, deferred: false, alreadyPersisted: true };
      }
    }
  } catch {
    // Ignore persisted() query errors and fall through safely.
  }
  if (!userInitiated && isFirefoxUserAgent(navigatorObj?.userAgent ?? '')) {
    return { supported: true, persisted: false, deferred: true };
  }
  try {
    const granted = Boolean(await storageMgr.persist());
    return { supported: true, persisted: granted, deferred: false };
  } catch {
    return { supported: true, persisted: false, deferred: false };
  }
}
