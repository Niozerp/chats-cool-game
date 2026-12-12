import { describe, expect, it } from 'vitest';
import {
  LEGACY_META_STORAGE_KEY,
  META_STORAGE_KEY,
  createMetaState,
  earnStars,
  loadMetaState,
  recordRunCareer,
  saveMetaState,
} from '../src/game/metaProgression.js';
import {
  LEGACY_CAMERA_SHAKE_SETTING_KEY,
  LEGACY_SOUND_SETTING_KEY,
  MIGRATION_SENTINEL_KEY,
  PROGRESS_STORAGE_KEYS,
  SETTINGS_STORAGE_KEY,
  createDefaultSettings,
  loadSettings,
  resetProgress,
  saveSettings,
  setCameraShakeEnabled,
  setSoundEnabled,
} from '../src/game/settings.js';
import {
  CHECKPOINT_SCHEMA_VERSION,
  CHECKPOINT_STORAGE_KEY,
  LEGACY_CHECKPOINT_STORAGE_KEY,
  clearCheckpoint,
  createCheckpointSnapshot,
  loadCheckpoint,
  saveCheckpoint,
} from '../src/game/checkpoint.js';
import {
  MAX_IMPORT_BYTES,
  SAVE_GAME_ID,
  SAVE_SCHEMA_VERSION,
  TARGET_SAVE_FOOTPRINT_BYTES,
  cancelSaveImport,
  confirmSaveImport,
  createImportConfirmation,
  exportSaveData,
  importSaveData,
  isFirefoxUserAgent,
  measureSaveFootprintBytes,
  migrateLegacySaves,
  requestPersistentStorage,
  serializeSaveExport,
  stageSaveImport,
  validateSaveImport,
} from '../src/game/saveData.js';
import { createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import {
  CONTROLS_SETTING_KEY,
  LEGACY_CONTROLS_SETTING_KEY,
  loadControlsSetting,
  saveControlsSetting,
} from '../src/input/input.js';

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    has: (k) => map.has(k),
    keys: () => Array.from(map.keys()),
    entries: () => Array.from(map.entries()),
  };
}

describe('Meta progression schema v2 (ticket #115)', () => {
  it('uses orbit_eats_meta_v2 with schemaVersion 2 and reserved career + milestones fields', () => {
    expect(META_STORAGE_KEY).toBe('orbit_eats_meta_v2');
    expect(LEGACY_META_STORAGE_KEY).toBe('blink_meta_progression_v1');

    const meta = createMetaState();
    expect(meta.schemaVersion).toBe(2);
    expect(meta.career).toEqual({
      totalDeliveries: 0,
      bestRunTime: 0,
      totalZombiesDestroyed: 0,
      totalDistanceDriven: 0,
      bestHotStreak: 0,
      bossesDefeated: 0,
      shiftsCompleted: 0,
      bestOvertimeTime: 0,
    });
    expect(meta.milestones).toEqual({
      claimed: [],
      unlockedCars: [],
      unlockedPerks: [],
    });
  });

  it('persists and restores v2 meta fields including milestones and extended career stats', () => {
    const storage = makeStorage();
    const meta = createMetaState();
    earnStars(meta, 25, storage);
    meta.milestones.claimed.push('deliveries-10');
    meta.milestones.unlockedCars.push('ram');
    meta.milestones.unlockedPerks.push('magnetBoost');
    recordRunCareer(
      meta,
      {
        deliveriesCompleted: 6,
        runTime: 210,
        zombiesDestroyed: 55,
        distanceDriven: 4200,
        bestHotStreak: 4,
        bossesDefeated: 1,
        shiftsCompleted: 1,
        overtimeTime: 45,
      },
      storage,
    );
    saveMetaState(meta, storage);

    const raw = JSON.parse(storage.getItem(META_STORAGE_KEY));
    expect(raw.schemaVersion).toBe(2);
    expect(raw.stars).toBe(25);
    expect(raw.milestones.unlockedCars).toEqual(['ram']);

    const loaded = loadMetaState(storage);
    expect(loaded.schemaVersion).toBe(2);
    expect(loaded.stars).toBe(25);
    expect(loaded.career.totalDeliveries).toBe(6);
    expect(loaded.career.totalDistanceDriven).toBe(4200);
    expect(loaded.career.bestHotStreak).toBe(4);
    expect(loaded.career.bossesDefeated).toBe(1);
    expect(loaded.career.shiftsCompleted).toBe(1);
    expect(loaded.career.bestOvertimeTime).toBe(45);
    expect(loaded.milestones).toEqual({
      claimed: ['deliveries-10'],
      unlockedCars: ['ram'],
      unlockedPerks: ['magnetBoost'],
    });
  });
});

describe('Settings schema v2 and Reset Progress (ticket #115)', () => {
  it('stores all settings in orbit_eats_settings_v2 with schemaVersion 2 and additive defaults', () => {
    expect(SETTINGS_STORAGE_KEY).toBe('orbit_eats_settings_v2');
    expect(CONTROLS_SETTING_KEY).toBe('orbit_eats_settings_v2');
    expect(LEGACY_CONTROLS_SETTING_KEY).toBe('blink-controls-setting');
    expect(LEGACY_SOUND_SETTING_KEY).toBe('blink-sound-setting');
    expect(LEGACY_CAMERA_SHAKE_SETTING_KEY).toBe('blink-camera-shake-setting');

    const storage = makeStorage();
    const defaults = createDefaultSettings();
    expect(defaults.schemaVersion).toBe(2);
    expect(defaults).toMatchObject({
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
    });

    const settings = loadSettings(storage);
    setSoundEnabled(settings, false, storage);
    setCameraShakeEnabled(settings, false, storage);
    saveControlsSetting('desktop', storage);

    const stored = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY));
    expect(stored.schemaVersion).toBe(2);
    expect(stored.sound).toBe(false);
    expect(stored.cameraShake).toBe(false);
    expect(stored.controls).toBe('desktop');
    expect(loadControlsSetting(storage)).toBe('desktop');
    expect(loadSettings(storage)).toMatchObject({
      schemaVersion: 2,
      controls: 'desktop',
      sound: false,
      cameraShake: false,
    });
  });

  it('degrades corrupt settings storage gracefully to defaults', () => {
    const storage = makeStorage({
      [SETTINGS_STORAGE_KEY]: '{broken-json',
    });
    expect(loadSettings(storage)).toEqual(createDefaultSettings());
    expect(loadControlsSetting(storage)).toBe('auto');
  });

  it('clears both v2 and legacy progress keys on resetProgress while preserving settings and migration sentinel', () => {
    const storage = makeStorage({
      [META_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, stars: 50 }),
      [LEGACY_META_STORAGE_KEY]: JSON.stringify({ stars: 99 }),
      'blink-run-checkpoint': JSON.stringify({ version: 1, seed: 7 }),
      [MIGRATION_SENTINEL_KEY]: '1',
    });
    saveSettings({ ...createDefaultSettings(), controls: 'touch', sound: false }, storage);

    expect(PROGRESS_STORAGE_KEYS).toContain(META_STORAGE_KEY);
    expect(PROGRESS_STORAGE_KEYS).toContain(LEGACY_META_STORAGE_KEY);
    expect(PROGRESS_STORAGE_KEYS).toContain('blink-run-checkpoint');

    resetProgress(storage);

    expect(storage.has(META_STORAGE_KEY)).toBe(false);
    expect(storage.has(LEGACY_META_STORAGE_KEY)).toBe(false);
    expect(storage.has('blink-run-checkpoint')).toBe(false);
    expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('1');
    expect(loadSettings(storage)).toMatchObject({ controls: 'touch', sound: false });
  });
});

describe('Checkpoint schema v2 (ticket #115)', () => {
  it('persists checkpoints under orbit_eats_checkpoint_v2 with schemaVersion 2 and clears legacy key', () => {
    expect(CHECKPOINT_STORAGE_KEY).toBe('orbit_eats_checkpoint_v2');
    expect(LEGACY_CHECKPOINT_STORAGE_KEY).toBe('blink-run-checkpoint');
    expect(CHECKPOINT_SCHEMA_VERSION).toBe(2);

    const storage = makeStorage({
      [LEGACY_CHECKPOINT_STORAGE_KEY]: JSON.stringify({ version: 1, seed: 1 }),
    });
    const snap = createCheckpointSnapshot({
      seed: 4242,
      runTime: 18,
      driving: true,
      player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 5, maxHearts: 5 },
      car: {
        id: 'garage-car-heavy-1',
        archetype: 'heavy',
        pos: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
        health: 120,
        maxHealth: 150,
        wrecked: false,
      },
      delivery: { sequence: 2, completedCount: 1, cash: 250, stars: 3, xp: 60, current: null },
    });
    expect(snap.schemaVersion).toBe(2);
    expect(saveCheckpoint(snap, storage)).toBe(true);

    const raw = JSON.parse(storage.getItem(CHECKPOINT_STORAGE_KEY));
    expect(raw.schemaVersion).toBe(2);
    expect(raw.car.archetype).toBe('heavy');

    const loaded = loadCheckpoint(storage);
    expect(loaded.schemaVersion).toBe(2);
    expect(loaded.car.archetype).toBe('heavy');

    clearCheckpoint(storage);
    expect(storage.has(CHECKPOINT_STORAGE_KEY)).toBe(false);
    expect(storage.has(LEGACY_CHECKPOINT_STORAGE_KEY)).toBe(false);
  });
});

describe('One-time idempotent blink_* -> orbit_eats_* v2 migration (ticket #115)', () => {
  const LEGACY_CHECKPOINT = {
    version: 1,
    seed: 9001,
    runTime: 64,
    killedCount: 19,
    runDistanceDriven: 1850,
    runCashEarned: 520,
    driving: true,
    player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 4, maxHearts: 5 },
    car: {
      id: 'garage-car-fast-1',
      archetype: 'fast',
      pos: { x: 0, y: 1, z: 0 },
      forward: { x: 0, y: 0, z: 1 },
      health: 70,
      maxHealth: 80,
      wrecked: false,
    },
    delivery: { sequence: 3, completedCount: 2, cash: 340, stars: 5, xp: 120, current: null },
    shop: { gunIndex: 2, gear: { engine: 2, tires: 1, armor: 0, cateringBag: 1 } },
  };

  it('migrates all 5 legacy keys into schemaVersion 2 without data loss', () => {
    expect(SAVE_SCHEMA_VERSION).toBe(2);
    expect(SAVE_GAME_ID).toBe('orbit-eats');
    const storage = makeStorage({
      [LEGACY_META_STORAGE_KEY]: JSON.stringify({
        stars: 37,
        upgrades: { startingCash: 2, gunDamage: 3, perkChoice: 5 },
        career: { totalDeliveries: 14, bestRunTime: 320, totalZombiesDestroyed: 188 },
        unlockedCars: ['ram'],
      }),
      [LEGACY_CHECKPOINT_STORAGE_KEY]: JSON.stringify(LEGACY_CHECKPOINT),
      [LEGACY_CONTROLS_SETTING_KEY]: 'desktop',
      [LEGACY_SOUND_SETTING_KEY]: 'false',
      [LEGACY_CAMERA_SHAKE_SETTING_KEY]: 'false',
    });

    const res = migrateLegacySaves(storage);
    expect(res.migrated).toBe(true);
    expect(res.alreadyMigrated).toBe(false);
    expect(res.domains).toEqual({ meta: true, settings: true, checkpoint: true });
    expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('1');

    const meta = loadMetaState(storage);
    expect(meta.schemaVersion).toBe(2);
    expect(meta.stars).toBe(37);
    expect(meta.upgrades.startingCash).toBe(2);
    expect(meta.upgrades.gunDamage).toBe(3);
    expect(meta.upgrades.perkChoice).toBe(5);
    expect(meta.career.totalDeliveries).toBe(14);
    expect(meta.career.bestRunTime).toBe(320);
    expect(meta.career.totalZombiesDestroyed).toBe(188);
    expect(meta.milestones.unlockedCars).toEqual(['ram']);

    const settings = loadSettings(storage);
    expect(settings.schemaVersion).toBe(2);
    expect(settings.controls).toBe('desktop');
    expect(settings.sound).toBe(false);
    expect(settings.cameraShake).toBe(false);

    const cp = loadCheckpoint(storage);
    expect(cp).not.toBeNull();
    expect(cp.schemaVersion).toBe(2);
    expect(cp.seed).toBe(9001);
    expect(cp.car.archetype).toBe('fast');
    expect(cp.shop.gunId).toBe('scatter');
    expect(cp.shop.gunIndex).toBeUndefined();
  });

  it('is strictly idempotent and never resurrects old Stars after Reset Progress + reload', () => {
    const storage = makeStorage({
      [LEGACY_META_STORAGE_KEY]: JSON.stringify({ stars: 80, upgrades: { carHealth: 4 } }),
      [LEGACY_CHECKPOINT_STORAGE_KEY]: JSON.stringify(LEGACY_CHECKPOINT),
      [LEGACY_SOUND_SETTING_KEY]: 'false',
    });

    expect(migrateLegacySaves(storage).migrated).toBe(true);
    expect(loadMetaState(storage).stars).toBe(80);

    // Subsequent v2 changes survive a second migration call
    const meta = loadMetaState(storage);
    earnStars(meta, 10, storage);
    const second = migrateLegacySaves(storage);
    expect(second.migrated).toBe(false);
    expect(second.alreadyMigrated).toBe(true);
    expect(loadMetaState(storage).stars).toBe(90);

    // Reset Progress clears both v2 & legacy progress while keeping sentinel and settings
    resetProgress(storage);
    const afterResetReload = migrateLegacySaves(storage);
    expect(afterResetReload.migrated).toBe(false);
    expect(afterResetReload.alreadyMigrated).toBe(true);
    expect(loadMetaState(storage).stars).toBe(0);
    expect(loadCheckpoint(storage)).toBeNull();
    expect(loadSettings(storage).sound).toBe(false);
  });

  it('migrates valid domains independently when another legacy key is corrupt', () => {
    const storage = makeStorage({
      [LEGACY_META_STORAGE_KEY]: '{corrupt-json',
      [LEGACY_CHECKPOINT_STORAGE_KEY]: 'not-valid-json',
      [LEGACY_CONTROLS_SETTING_KEY]: 'touch',
      [LEGACY_SOUND_SETTING_KEY]: 'false',
    });

    const res = migrateLegacySaves(storage);
    expect(res.migrated).toBe(true);
    expect(res.domains).toEqual({ meta: false, settings: true, checkpoint: false });
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
    expect(loadMetaState(storage)).toEqual(createMetaState());
    expect(loadCheckpoint(storage)).toBeNull();
    expect(loadSettings(storage)).toMatchObject({ controls: 'touch', sound: false, cameraShake: true });
  });

  it('never overwrites pre-existing v2 data even when sentinel is absent', () => {
    const storage = makeStorage({
      [LEGACY_META_STORAGE_KEY]: JSON.stringify({ stars: 5 }),
      [META_STORAGE_KEY]: JSON.stringify({ ...createMetaState(), stars: 100 }),
      [LEGACY_SOUND_SETTING_KEY]: 'false',
    });
    const res = migrateLegacySaves(storage);
    expect(res.domains.meta).toBe(false);
    expect(res.domains.settings).toBe(true);
    expect(loadMetaState(storage).stars).toBe(100);
    expect(loadSettings(storage).sound).toBe(false);
  });
});

describe('JSON Save Export, footprint budget, and strict Import validation (ticket #115)', () => {
  function seedFullV2Storage() {
    const storage = makeStorage({ [MIGRATION_SENTINEL_KEY]: '1' });
    const meta = createMetaState();
    meta.stars = 64;
    meta.upgrades.startingCash = 3;
    meta.upgrades.gunDamage = 4;
    meta.upgrades.perkChoice = 5;
    meta.career.totalDeliveries = 22;
    meta.career.bestRunTime = 415;
    meta.career.totalZombiesDestroyed = 310;
    meta.career.bestHotStreak = 5;
    meta.milestones.claimed = ['deliveries-10', 'shift-1'];
    meta.milestones.unlockedCars = ['ram', 'turbo'];
    meta.milestones.unlockedPerks = ['chainPop'];
    saveMetaState(meta, storage);

    const settings = {
      ...createDefaultSettings(),
      controls: 'desktop',
      sound: false,
      cameraShake: false,
      masterVolume: 0.8,
      sfxVolume: 0.9,
      musicVolume: 0.4,
      graphicsQuality: 'high',
      reducedMotion: true,
      perfHud: true,
      keybindings: { throttle: 'KeyW', handbrake: 'Space', action: 'KeyE' },
      onboardingHints: { dismissed: ['drive', 'yard'] },
      gamepadDeadzone: 0.2,
      touchSize: 'large',
      aimAssist: false,
      rumble: false,
    };
    saveSettings(settings, storage);

    const cp = createCheckpointSnapshot({
      seed: 77777,
      runTime: 95,
      killedCount: 28,
      runDistanceDriven: 2600,
      runCashEarned: 880,
      driving: true,
      player: { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, hearts: 4, maxHearts: 5 },
      car: {
        id: 'garage-car-ram-1',
        archetype: 'ram',
        pos: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
        health: 150,
        maxHealth: 175,
        wrecked: false,
      },
      delivery: { sequence: 4, completedCount: 3, cash: 490, stars: 8, xp: 240, current: null },
      progression: { level: 3, xp: 40, totalXp: 340, xpToNext: 300, pendingLevels: 0, perks: { gunDamage: 2 } },
      shop: { gunId: 'sniper', gear: { engine: 2, tires: 1, armor: 1, cateringBag: 1 } },
    });
    saveCheckpoint(cp, storage);
    return storage;
  }

  it('keeps total localStorage v2 save footprint strictly under 5 KB', () => {
    const storage = seedFullV2Storage();
    const bytes = measureSaveFootprintBytes(storage);
    expect(bytes).toBeGreaterThan(200);
    expect(bytes).toBeLessThan(TARGET_SAVE_FOOTPRINT_BYTES);
  });

  it('round-trips full meta, settings, keybindings, milestones, and checkpoint via Export and Import', () => {
    const src = seedFullV2Storage();
    const json = serializeSaveExport(src, { exportedAt: '2026-12-12T12:00:00.000Z' });
    const exported = JSON.parse(json);
    expect(exported.schemaVersion).toBe(2);
    expect(exported.game).toBe('orbit-eats');
    expect(exported.exportedAt).toBe('2026-12-12T12:00:00.000Z');

    const dst = makeStorage();
    const imported = importSaveData(json, dst);
    expect(imported.ok).toBe(true);
    expect(imported.summary).toEqual({
      stars: 64,
      upgradeRanks: 12,
      totalDeliveries: 22,
      hasCheckpoint: true,
    });

    expect(loadMetaState(dst)).toEqual(loadMetaState(src));
    expect(loadSettings(dst)).toEqual(loadSettings(src));
    expect(loadCheckpoint(dst)).toEqual(loadCheckpoint(src));
    expect(dst.getItem(MIGRATION_SENTINEL_KEY)).toBe('1');
  });

  it('clears destination checkpoint when importing a save with checkpoint: null', () => {
    const dst = seedFullV2Storage();
    expect(loadCheckpoint(dst)).not.toBeNull();

    const payload = exportSaveData(makeStorage());
    payload.meta.stars = 15;
    payload.checkpoint = null;
    const res = importSaveData(JSON.stringify(payload), dst);
    expect(res.ok).toBe(true);
    expect(loadMetaState(dst).stars).toBe(15);
    expect(loadCheckpoint(dst)).toBeNull();
  });

  it('rejects malformed, wrong-version, out-of-bounds, and unknown-field payloads without mutating existing saves', () => {
    const existing = seedFullV2Storage();
    const beforeSnapshot = existing.entries();
    const validBase = exportSaveData(existing);

    const badPayloads = [
      '',
      '{not-json',
      '[]',
      'null',
      'x'.repeat(MAX_IMPORT_BYTES + 10),
      JSON.stringify({ ...validBase, schemaVersion: 1 }),
      JSON.stringify({ ...validBase, schemaVersion: 99 }),
      JSON.stringify({ ...validBase, schemaVersion: '2' }),
      JSON.stringify({ ...validBase, game: 'wrong-game' }),
      JSON.stringify({ ...validBase, unexpectedTopKey: true }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, stars: -5 } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, stars: 1.5 } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, upgrades: { ...validBase.meta.upgrades, fakeUpgrade: 1 } } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, upgrades: { ...validBase.meta.upgrades, gunDamage: 9 } } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, career: { ...validBase.meta.career, totalDeliveries: -1 } } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, career: { ...validBase.meta.career, bogusStat: 1 } } }),
      JSON.stringify({ ...validBase, meta: { ...validBase.meta, milestones: { claimed: [123], unlockedCars: [], unlockedPerks: [] } } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, controls: 'joystick' } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, sound: 'yes' } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, masterVolume: 1.5 } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, graphicsQuality: 'potato' } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, gamepadDeadzone: 0.9 } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, touchSize: 'giant' } }),
      JSON.stringify({ ...validBase, settings: { ...validBase.settings, unknownSetting: true } }),
      JSON.stringify({ ...validBase, checkpoint: { schemaVersion: 2, version: 2, seed: 1 } }),
    ];

    for (const bad of badPayloads) {
      const v = validateSaveImport(bad);
      expect(v.ok).toBe(false);
      expect(typeof v.error).toBe('string');
      expect(v.error.length).toBeGreaterThan(0);

      const imp = importSaveData(bad, existing);
      expect(imp.ok).toBe(false);
    }

    expect(existing.entries()).toEqual(beforeSnapshot);
  });

  it('requires two-step confirmation before overwriting storage on Import', () => {
    const src = seedFullV2Storage();
    const exportedJson = serializeSaveExport(src);
    const dst = makeStorage();
    const meta = createMetaState();
    earnStars(meta, 5, dst);

    const confirm = createImportConfirmation();
    expect(confirm.pending).toBe(false);
    expect(confirmSaveImport(confirm, dst).ok).toBe(false);

    const badStage = stageSaveImport(confirm, '{bad');
    expect(badStage.ok).toBe(false);
    expect(confirm.pending).toBe(false);
    expect(confirm.error).toBeTruthy();

    const staged = stageSaveImport(confirm, exportedJson);
    expect(staged.ok).toBe(true);
    expect(confirm.pending).toBe(true);
    expect(confirm.summary.stars).toBe(64);
    // Storage not mutated yet
    expect(loadMetaState(dst).stars).toBe(5);

    // Cancelling leaves storage untouched
    cancelSaveImport(confirm);
    expect(confirm.pending).toBe(false);
    expect(loadMetaState(dst).stars).toBe(5);

    // Re-stage and confirm writes storage and calls callback
    stageSaveImport(confirm, exportedJson);
    let callbackData = null;
    const applied = confirmSaveImport(confirm, dst, (data) => {
      callbackData = data;
    });
    expect(applied.ok).toBe(true);
    expect(confirm.pending).toBe(false);
    expect(callbackData?.meta?.stars).toBe(64);
    expect(loadMetaState(dst).stars).toBe(64);
  });
});

describe('Opportunistic Firefox-safe navigator.storage.persist() (ticket #115)', () => {
  it('detects Firefox user agents accurately', () => {
    expect(isFirefoxUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0')).toBe(true);
    expect(isFirefoxUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) FxiOS/132.0')).toBe(true);
    expect(isFirefoxUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')).toBe(false);
    expect(isFirefoxUserAgent('')).toBe(false);
  });

  it('safely returns unsupported when navigator.storage.persist is unavailable', async () => {
    expect(await requestPersistentStorage({ navigatorObj: null })).toEqual({
      supported: false,
      persisted: false,
      deferred: false,
    });
    expect(await requestPersistentStorage({ navigatorObj: {} })).toEqual({
      supported: false,
      persisted: false,
      deferred: false,
    });
  });

  it('defers automatic persist() calls on Firefox and allows explicit user-initiated calls', async () => {
    let persistCalls = 0;
    const firefoxNav = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
      storage: {
        persisted: async () => false,
        persist: async () => {
          persistCalls++;
          return true;
        },
      },
    };

    const autoRes = await requestPersistentStorage({ navigatorObj: firefoxNav, userInitiated: false });
    expect(autoRes).toEqual({ supported: true, persisted: false, deferred: true });
    expect(persistCalls).toBe(0);

    const explicitRes = await requestPersistentStorage({ navigatorObj: firefoxNav, userInitiated: true });
    expect(explicitRes).toEqual({ supported: true, persisted: true, deferred: false });
    expect(persistCalls).toBe(1);
  });

  it('requests persist() on Chromium/Safari and catches rejections cleanly', async () => {
    let persistCalls = 0;
    const chromeNav = {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      storage: {
        persisted: async () => false,
        persist: async () => {
          persistCalls++;
          return true;
        },
      },
    };
    expect(await requestPersistentStorage({ navigatorObj: chromeNav })).toEqual({
      supported: true,
      persisted: true,
      deferred: false,
    });
    expect(persistCalls).toBe(1);

    // Already persisted skips persist()
    let alreadyCalls = 0;
    const persistedNav = {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0',
      storage: {
        persisted: async () => true,
        persist: async () => {
          alreadyCalls++;
          return true;
        },
      },
    };
    expect(await requestPersistentStorage({ navigatorObj: persistedNav })).toMatchObject({
      supported: true,
      persisted: true,
      alreadyPersisted: true,
    });
    expect(alreadyCalls).toBe(0);

    // Rejected promise never throws
    const throwingNav = {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0',
      storage: {
        persisted: async () => false,
        persist: async () => {
          throw new Error('denied');
        },
      },
    };
    expect(await requestPersistentStorage({ navigatorObj: throwingNav })).toMatchObject({
      supported: true,
      persisted: false,
      deferred: false,
    });
  });
});

describe('Simulation live save import reload and reset seam (ticket #115)', () => {
  it('reloads in-memory metaState and settings in place on confirmed import and clears milestones on reset', () => {
    const storage = makeStorage();
    const srcStorage = makeStorage();
    const srcMeta = createMetaState();
    srcMeta.stars = 55;
    srcMeta.upgrades.gunDamage = 3;
    srcMeta.milestones.unlockedCars = ['ram'];
    saveMetaState(srcMeta, srcStorage);
    saveSettings({ ...createDefaultSettings(), controls: 'desktop', sound: false, cameraShake: false }, srcStorage);
    const exportedJson = serializeSaveExport(srcStorage);

    const state = createRunState({
      seed: 1111,
      settings: createDefaultSettings(),
      metaState: createMetaState(),
    });
    const refreshes = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onUiRefresh(payload) {
            refreshes.push(payload.kind);
          },
        },
      ]),
      storage,
    });

    expect(state.importConfirm).toBeDefined();
    const staged = stageSaveImport(state.importConfirm, exportedJson);
    expect(staged.ok).toBe(true);

    const res = sim.confirmImportedSave();
    expect(res.ok).toBe(true);
    expect(state.metaState.stars).toBe(55);
    expect(state.metaState.upgrades.gunDamage).toBe(3);
    expect(state.metaState.milestones.unlockedCars).toEqual(['ram']);
    expect(state.settings.controls).toBe('desktop');
    expect(state.settings.sound).toBe(false);
    expect(state.settings.cameraShake).toBe(false);
    expect(refreshes).toContain('settings');
    expect(refreshes).toContain('spendStars');
    expect(refreshes).toContain('hud');

    // Reset clears stars, upgrades, career, AND milestones
    state.resetConfirm.pending = true;
    sim.resetAllProgress();
    expect(state.metaState.stars).toBe(0);
    expect(state.metaState.upgrades.gunDamage).toBe(0);
    expect(state.metaState.milestones.unlockedCars).toEqual([]);
    expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('1');
  });
});
