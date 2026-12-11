import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  pause,
  resume,
  abandonRun,
  openSettings,
  closeSettings,
} from '../src/menus.js';
import {
  SOUND_SETTING_KEY,
  CAMERA_SHAKE_SETTING_KEY,
  PROGRESS_STORAGE_KEYS,
  loadSettings,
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
} from '../src/settings.js';
import { CONTROLS_SETTING_KEY } from '../src/input.js';
import { createSoundEngine } from '../src/audio.js';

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

describe('Settings persistence (ticket #56)', () => {
  it('loads sensible defaults when storage is empty', () => {
    const storage = createMemoryStorage();
    expect(loadSettings(storage)).toEqual({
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

    expect(storage.getItem(SOUND_SETTING_KEY)).toBe('false');
    expect(storage.getItem(CAMERA_SHAKE_SETTING_KEY)).toBe('false');
    expect(loadSettings(storage)).toEqual({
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

describe('Reset progress with confirmation (ticket #56)', () => {
  it('requires confirmation before clearing Stars, Passive Upgrades, career, and checkpoint', () => {
    const storage = createMemoryStorage({
      [CONTROLS_SETTING_KEY]: 'desktop',
      [SOUND_SETTING_KEY]: 'false',
      [CAMERA_SHAKE_SETTING_KEY]: 'false',
      [PROGRESS_STORAGE_KEYS.meta]: JSON.stringify({ stars: 42, upgrades: { speed: 2 } }),
      [PROGRESS_STORAGE_KEYS.checkpoint]: JSON.stringify({ seed: 123 }),
    });

    const confirm = createResetConfirmation();
    expect(confirm.pending).toBe(false);

    // Confirming without requesting first is a no-op
    expect(confirmReset(confirm, storage)).toBe(false);
    expect(storage.has(PROGRESS_STORAGE_KEYS.meta)).toBe(true);

    // Requesting then cancelling leaves progress untouched
    requestReset(confirm);
    expect(confirm.pending).toBe(true);
    cancelReset(confirm);
    expect(confirm.pending).toBe(false);
    expect(storage.has(PROGRESS_STORAGE_KEYS.meta)).toBe(true);

    // Requesting then confirming clears progress while preserving Settings
    requestReset(confirm);
    let callbackCalled = false;
    expect(confirmReset(confirm, storage, () => { callbackCalled = true; })).toBe(true);
    expect(confirm.pending).toBe(false);
    expect(callbackCalled).toBe(true);
    expect(storage.has(PROGRESS_STORAGE_KEYS.meta)).toBe(false);
    expect(storage.has(PROGRESS_STORAGE_KEYS.checkpoint)).toBe(false);
    expect(storage.getItem(CONTROLS_SETTING_KEY)).toBe('desktop');
    expect(storage.getItem(SOUND_SETTING_KEY)).toBe('false');
    expect(storage.getItem(CAMERA_SHAKE_SETTING_KEY)).toBe('false');
  });

  it('clears all known progress storage keys via resetProgress', () => {
    const storage = createMemoryStorage({
      'blink-meta-progress': '1',
      'blink-stars': '10',
      'blink-passive-upgrades': '{}',
      'blink-career': '{}',
      'blink-checkpoint': '{}',
      [SOUND_SETTING_KEY]: 'true',
    });
    resetProgress(storage);
    expect(storage.has('blink-meta-progress')).toBe(false);
    expect(storage.has('blink-stars')).toBe(false);
    expect(storage.has('blink-passive-upgrades')).toBe(false);
    expect(storage.has('blink-career')).toBe(false);
    expect(storage.has('blink-checkpoint')).toBe(false);
    expect(storage.getItem(SOUND_SETTING_KEY)).toBe('true');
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
