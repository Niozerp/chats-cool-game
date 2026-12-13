import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  pause,
  resume,
  abandonRun,
  openSettings,
  closeSettings,
} from '../src/ui/menus.js';
import {
  SETTINGS_STORAGE_KEY,
  MIGRATION_SENTINEL_KEY,
  PROGRESS_STORAGE_KEYS,
  createDefaultSettings,
  loadSettings,
  saveSettings,
  setSoundEnabled,
  setCameraShakeEnabled,
  createCameraShake,
  triggerCameraShake,
  stepCameraShake,
  createResetConfirmation,
  requestReset,
  cancelReset,
  confirmReset,
  resetProgress,
} from '../src/game/settings.js';
import { LEGACY_META_STORAGE_KEY, META_STORAGE_KEY } from '../src/game/metaProgression.js';
import { CHECKPOINT_STORAGE_KEY } from '../src/game/checkpoint.js';
import { createSoundEngine } from '../src/audio/audio.js';

describe('Pause and Settings menu transitions (ticket #56)', () => {
  it('pauses from playing and resumes back to playing', () => {
    const playing = play();
    const paused = pause(playing);
    expect(paused.screen).toBe('paused');
    const resumed = resume(paused);
    expect(resumed.screen).toBe('playing');
  });

  it('ignores pause when not playing and ignores resume when not paused', () => {
    const title = createMenuState();
    expect(pause(title).screen).toBe('title');
    expect(resume(title).screen).toBe('title');
  });

  it('abandons a Run from paused to runOver', () => {
    const paused = pause(play());
    const ended = abandonRun(paused);
    expect(ended.screen).toBe('runOver');
  });

  it('opens Settings from paused and returns to paused on close', () => {
    const paused = pause(play());
    const inSettings = openSettings(paused);
    expect(inSettings.screen).toBe('settings');
    expect(closeSettings(inSettings).screen).toBe('paused');
  });

  it('opens Settings from title and returns to title on close', () => {
    const title = createMenuState();
    const inSettings = openSettings(title);
    expect(inSettings.screen).toBe('settings');
    expect(closeSettings(inSettings).screen).toBe('title');
  });
});

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    has: (k) => map.has(k),
  };
}

describe('Settings persistence (ticket #56, #115)', () => {
  it('loads sensible defaults when storage is empty', () => {
    const storage = createMemoryStorage();
    expect(loadSettings(storage)).toMatchObject({
      schemaVersion: 2,
      controls: 'auto',
      sound: true,
      cameraShake: true,
    });
  });

  it('persists Sound and Camera shake toggles across reloads', () => {
    const storage = createMemoryStorage();
    const settings = loadSettings(storage);

    setSoundEnabled(settings, false, storage);
    setCameraShakeEnabled(settings, false, storage);

    const stored = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY));
    expect(stored.schemaVersion).toBe(2);
    expect(stored.sound).toBe(false);
    expect(stored.cameraShake).toBe(false);
    expect(loadSettings(storage)).toMatchObject({
      schemaVersion: 2,
      controls: 'auto',
      sound: false,
      cameraShake: false,
    });
  });

  it('produces non-zero camera shake offset when enabled and zero when disabled', () => {
    const shake = createCameraShake();
    triggerCameraShake(shake, 0.6, 0.25);
    const active = stepCameraShake(shake, 0.05, true);
    expect(Math.hypot(active.x, active.y)).toBeGreaterThan(0);

    const disabled = stepCameraShake(shake, 0.05, false);
    expect(disabled).toEqual({ x: 0, y: 0 });
  });
});

describe('Reset progress with confirmation (ticket #56, #115)', () => {
  it('requires confirmation before clearing Stars, Passive Upgrades, career, and checkpoint', () => {
    const storage = createMemoryStorage({
      [META_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, stars: 42, upgrades: { carHealth: 2 } }),
      [CHECKPOINT_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, version: 2, seed: 123 }),
    });
    saveSettings({ ...createDefaultSettings(), controls: 'desktop', sound: false, cameraShake: false }, storage);

    const confirm = createResetConfirmation();
    expect(confirm.pending).toBe(false);

    // Confirming without requesting first is a no-op
    expect(confirmReset(confirm, storage)).toBe(false);
    expect(storage.has(META_STORAGE_KEY)).toBe(true);

    // Requesting then cancelling leaves progress untouched
    requestReset(confirm);
    expect(confirm.pending).toBe(true);
    cancelReset(confirm);
    expect(confirm.pending).toBe(false);
    expect(storage.has(META_STORAGE_KEY)).toBe(true);

    // Requesting then confirming clears progress while preserving Settings
    requestReset(confirm);
    let callbackCalled = false;
    expect(confirmReset(confirm, storage, () => { callbackCalled = true; })).toBe(true);
    expect(confirm.pending).toBe(false);
    expect(callbackCalled).toBe(true);
    expect(storage.has(META_STORAGE_KEY)).toBe(false);
    expect(storage.has(CHECKPOINT_STORAGE_KEY)).toBe(false);
    expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('1');
    expect(loadSettings(storage)).toMatchObject({
      controls: 'desktop',
      sound: false,
      cameraShake: false,
    });
  });

  it('clears v2 and legacy progress storage keys via resetProgress while preserving Settings', () => {
    expect(PROGRESS_STORAGE_KEYS).toContain(META_STORAGE_KEY);
    expect(PROGRESS_STORAGE_KEYS).toContain(CHECKPOINT_STORAGE_KEY);
    expect(PROGRESS_STORAGE_KEYS).toContain(LEGACY_META_STORAGE_KEY);
    const storage = createMemoryStorage({
      [META_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, stars: 10 }),
      [CHECKPOINT_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, version: 2, seed: 1 }),
      [LEGACY_META_STORAGE_KEY]: JSON.stringify({ stars: 99 }),
    });
    saveSettings({ ...createDefaultSettings(), sound: true }, storage);
    resetProgress(storage);
    expect(storage.has(META_STORAGE_KEY)).toBe(false);
    expect(storage.has(CHECKPOINT_STORAGE_KEY)).toBe(false);
    expect(storage.has(LEGACY_META_STORAGE_KEY)).toBe(false);
    expect(loadSettings(storage).sound).toBe(true);
  });
});

describe('Sound engine setMuted (ticket #56)', () => {
  it('sets mute state directly so Settings and HUD mute stay in sync', () => {
    const sfx = createSoundEngine();
    expect(sfx.isMuted()).toBe(false);
    expect(sfx.setMuted(true)).toBe(true);
    expect(sfx.isMuted()).toBe(true);
    expect(sfx.setMuted(false)).toBe(false);
    expect(sfx.isMuted()).toBe(false);
  });
});
