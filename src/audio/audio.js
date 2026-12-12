// Orbit Eats Web Audio engine: master bus + limiter, priority-capped SFX pool,
// 10 Gun recipes, zero-allocation procedural vehicle audio, optional CC0 clip
// fallback, and hardened iOS Safari / visibility lifecycle (ADR-0009, ticket #127).

import { createAudioBus } from './audioBus.js';
import { createMusicSequencer } from './musicSequencer.js';
import {
  VOICE_CAP_MOBILE,
  createCc0ClipRegistry,
  createSfxPlayer,
  voiceCapForQualityTier,
} from './sfxRecipes.js';
import { createVehicleAudio } from './vehicleAudio.js';

export const UNLOCK_GESTURE_EVENTS = Object.freeze([
  'pointerdown',
  'touchend',
  'click',
  'keydown',
]);

export const FREEZE_WATCHDOG_MS = 250;

function clampUnit(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

/**
 * Create the Orbit Eats Web Audio engine.
 * Exposes `getAudioContext()`, `getMusicBus()`, and `isUnlocked()` cleanly for
 * downstream ticket #128 (adaptive soundtrack).
 */
export function createSoundEngine(options = {}) {
  const injectedWin = options.win ?? null;
  const injectedDoc = options.doc ?? null;
  const injectedNav = options.nav ?? null;
  const rng = options.rng ?? Math.random;
  const cc0Clips = options.cc0Clips ?? createCc0ClipRegistry();

  const initialSettings = options.settings ?? {};
  let muted =
    typeof initialSettings.muted === 'boolean'
      ? initialSettings.muted
      : typeof initialSettings.sound === 'boolean'
        ? !initialSettings.sound
        : false;
  let masterVolume = clampUnit(initialSettings.masterVolume, 1);
  let sfxVolume = clampUnit(initialSettings.sfxVolume, 1);
  let musicVolume = clampUnit(initialSettings.musicVolume, 0.7);
  let qualityTier = options.qualityTier ?? 'medium';
  let maxVoices = voiceCapForQualityTier(qualityTier);

  let ctx = null;
  let bus = null;
  let sfxPlayer = null;
  let vehicleAudio = null;
  let musicSequencer = null;
  let desiredMusicState = options.initialMusicState ?? 'menu';
  let gestureListenersArmed = false;
  let visibilityListenerArmed = false;
  let watchdogRecoveryPending = false;
  let watchdogTimer = null;
  let disposed = false;

  function getWin() {
    if (injectedWin) return injectedWin;
    return typeof window !== 'undefined' ? window : null;
  }

  function getDoc() {
    if (injectedDoc) return injectedDoc;
    return typeof document !== 'undefined' ? document : null;
  }

  function getNav() {
    if (injectedNav) return injectedNav;
    return typeof navigator !== 'undefined' ? navigator : null;
  }

  function configureAmbientAudioSession() {
    const nav = getNav();
    if (nav && 'audioSession' in nav && nav.audioSession) {
      try {
        // Always preserve 'ambient' so we respect iOS silent switch and never
        // hijack background music/podcasts (ADR-0009).
        nav.audioSession.type = 'ambient';
      } catch {
        // Ignore read-only audioSession in restricted environments.
      }
    }
  }

  function clearWatchdog() {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function isTabHidden() {
    const doc = getDoc();
    return Boolean(doc && doc.visibilityState === 'hidden');
  }

  function shouldMusicRun() {
    return Boolean(
      !disposed &&
        ctx &&
        musicSequencer &&
        ctx.state === 'running' &&
        !muted &&
        masterVolume > 0 &&
        musicVolume > 0 &&
        !isTabHidden(),
    );
  }

  function syncMusicLifecycle() {
    if (!musicSequencer) return;
    if (shouldMusicRun()) {
      if (!musicSequencer.isRunning()) musicSequencer.resume();
    } else if (musicSequencer.isRunning()) {
      musicSequencer.suspend();
    }
  }

  function handleStateChange() {
    if (!ctx || disposed) return;
    if (ctx.state === 'running' && !watchdogRecoveryPending) {
      detachGestureListeners();
    } else if (ctx.state === 'interrupted') {
      musicSequencer?.suspend();
      armGestureListeners();
    }
    syncMusicLifecycle();
  }

  function ensureGraph({ allowWhenMuted = false } = {}) {
    if (disposed) return null;
    if (muted && !allowWhenMuted) return null;
    const win = getWin();
    const AC = options.AudioContextClass ?? win?.AudioContext ?? win?.webkitAudioContext;
    if (!AC) return null;

    if (!ctx) {
      configureAmbientAudioSession();
      ctx = new AC();
      bus = createAudioBus(ctx, {
        masterVolume,
        sfxVolume,
        musicVolume,
        muted,
        rng,
      });
      sfxPlayer = createSfxPlayer(bus, { maxVoices, rng, cc0Clips });
      vehicleAudio = createVehicleAudio(bus, {
        onBoostCue: (cue) => {
          if (muted) return;
          if (cue.kind === 'chargeTier') sfxPlayer.driftBoostChime(cue.tier);
          else if (cue.kind === 'release') sfxPlayer.driftBoostRelease(cue.tier);
        },
      });
      if (typeof ctx.createBiquadFilter === 'function') {
        musicSequencer = createMusicSequencer(bus, {
          initialState: desiredMusicState,
        });
      }
      ctx.addEventListener?.('statechange', handleStateChange);
    }
    return ctx;
  }

  function resumeContextIfNeeded(c) {
    if (!c) return Promise.resolve(false);
    if (c.state === 'running') {
      detachGestureListeners();
      syncMusicLifecycle();
      return Promise.resolve(true);
    }
    if (c.state === 'suspended' || c.state === 'interrupted') {
      if (typeof c.resume === 'function') {
        return Promise.resolve(c.resume())
          .then(() => {
            if (c.state === 'running') detachGestureListeners();
            syncMusicLifecycle();
            return c.state === 'running';
          })
          .catch(() => false);
      }
    }
    return Promise.resolve(c.state === 'running');
  }

  function onUserGesture() {
    watchdogRecoveryPending = false;
    void unlock();
  }

  function armGestureListeners() {
    if (gestureListenersArmed || disposed) return;
    const win = getWin();
    if (!win || typeof win.addEventListener !== 'function') return;
    gestureListenersArmed = true;
    // Deliberately NO { once: true } — listeners remain attached until ctx.state === 'running'
    // because iOS Safari can ignore the first touchstart/pointerdown gesture.
    for (const evt of UNLOCK_GESTURE_EVENTS) {
      win.addEventListener(evt, onUserGesture, { capture: true, passive: true });
    }
  }

  function detachGestureListeners() {
    if (!gestureListenersArmed) return;
    const win = getWin();
    gestureListenersArmed = false;
    if (!win || typeof win.removeEventListener !== 'function') return;
    for (const evt of UNLOCK_GESTURE_EVENTS) {
      win.removeEventListener(evt, onUserGesture, { capture: true });
    }
  }

  function scheduleFreezeWatchdog() {
    clearWatchdog();
    if (!ctx || disposed || muted) return;
    const snapshotTime = ctx.currentTime;
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null;
      if (disposed || !ctx || muted) return;
      const doc = getDoc();
      if (doc && doc.visibilityState === 'hidden') return;
      // WebKit Bug 276016: ctx.state reports 'running' while currentTime stays frozen.
      if (ctx.state === 'running' && ctx.currentTime === snapshotTime) {
        watchdogRecoveryPending = true;
        musicSequencer?.suspend();
        armGestureListeners();
        if (typeof ctx.suspend === 'function' && typeof ctx.resume === 'function') {
          Promise.resolve(ctx.suspend())
            .then(() => ctx && !disposed && ctx.resume())
            .then(() => syncMusicLifecycle())
            .catch(() => {});
        }
      } else if (ctx.state === 'running' && ctx.currentTime > snapshotTime) {
        watchdogRecoveryPending = false;
        detachGestureListeners();
        syncMusicLifecycle();
      }
    }, FREEZE_WATCHDOG_MS);
  }

  function onVisibilityChange() {
    const doc = getDoc();
    if (!doc || disposed) return;
    const hidden = doc.visibilityState === 'hidden';
    if (hidden) {
      clearWatchdog();
      musicSequencer?.suspend();
      vehicleAudio?.mute(ctx?.currentTime ?? 0);
      bus?.setBackgroundHidden(true);
      if (ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        Promise.resolve(ctx.suspend()).catch(() => {});
      }
      return;
    }

    bus?.setBackgroundHidden(false);
    if (!ctx || muted) return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      void resumeContextIfNeeded(ctx);
    } else {
      syncMusicLifecycle();
    }
    scheduleFreezeWatchdog();
  }

  function attachLifecycle() {
    configureAmbientAudioSession();
    armGestureListeners();
    const doc = getDoc();
    if (!visibilityListenerArmed && doc && typeof doc.addEventListener === 'function') {
      visibilityListenerArmed = true;
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function detachLifecycle() {
    clearWatchdog();
    detachGestureListeners();
    const doc = getDoc();
    if (visibilityListenerArmed && doc && typeof doc.removeEventListener === 'function') {
      visibilityListenerArmed = false;
      doc.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function unlock() {
    const c = ensureGraph({ allowWhenMuted: true });
    if (!c) return Promise.resolve(false);
    return resumeContextIfNeeded(c);
  }

  function setMuted(val) {
    muted = Boolean(val);
    bus?.setMuted(muted);
    sfxPlayer?.resetCooldowns();
    if (muted) {
      clearWatchdog();
      vehicleAudio?.mute(ctx?.currentTime ?? 0);
    }
    syncMusicLifecycle();
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function setMasterVolume(val) {
    masterVolume = clampUnit(val, masterVolume);
    bus?.setMasterVolume(masterVolume);
    syncMusicLifecycle();
    return masterVolume;
  }

  function setSfxVolume(val) {
    sfxVolume = clampUnit(val, sfxVolume);
    bus?.setSfxVolume(sfxVolume);
    return sfxVolume;
  }

  function setMusicVolume(val) {
    musicVolume = clampUnit(val, musicVolume);
    bus?.setMusicVolume(musicVolume);
    syncMusicLifecycle();
    return musicVolume;
  }

  function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    if (typeof settings.sound === 'boolean') muted = !settings.sound;
    if (typeof settings.muted === 'boolean') muted = settings.muted;
    if (settings.masterVolume !== undefined) {
      masterVolume = clampUnit(settings.masterVolume, masterVolume);
    }
    if (settings.sfxVolume !== undefined) {
      sfxVolume = clampUnit(settings.sfxVolume, sfxVolume);
    }
    if (settings.musicVolume !== undefined) {
      musicVolume = clampUnit(settings.musicVolume, musicVolume);
    }
    bus?.applySettings({ masterVolume, sfxVolume, musicVolume, muted });
    if (muted) {
      clearWatchdog();
      vehicleAudio?.mute(ctx?.currentTime ?? 0);
    }
    syncMusicLifecycle();
  }

  function setQualityTier(tier) {
    qualityTier = tier ?? 'medium';
    maxVoices = voiceCapForQualityTier(qualityTier);
    sfxPlayer?.setQualityTier(qualityTier);
    return maxVoices;
  }

  function withSfx(fn) {
    if (muted || disposed) return false;
    const c = ensureGraph();
    if (!c || !sfxPlayer) return false;
    if (c.state === 'suspended' || c.state === 'interrupted') {
      void resumeContextIfNeeded(c);
    }
    return fn(sfxPlayer);
  }

  function updateVehicle(telemetry) {
    if (disposed) return;
    if (muted) {
      vehicleAudio?.mute(ctx?.currentTime ?? 0);
      return;
    }
    // Only drive continuous vehicle audio once AudioContext has been unlocked/initialized.
    if (!ctx || !vehicleAudio) return;
    const doc = getDoc();
    const active = doc ? doc.visibilityState !== 'hidden' : true;
    vehicleAudio.update({
      ...telemetry,
      active: active && ctx.state === 'running' && telemetry?.active !== false,
    });
  }

  function setMusicState(nextState, opts) {
    if (disposed) return desiredMusicState;
    desiredMusicState = nextState ?? desiredMusicState;
    if (musicSequencer) {
      musicSequencer.setState(desiredMusicState, opts);
      syncMusicLifecycle();
      return musicSequencer.getState().activeState;
    }
    return desiredMusicState;
  }

  function playStinger(stingerId, opts) {
    if (disposed || muted || masterVolume <= 0 || musicVolume <= 0 || isTabHidden()) {
      return false;
    }
    const c = ensureGraph();
    if (!c || !musicSequencer) return false;
    if (c.state === 'suspended' || c.state === 'interrupted') {
      void resumeContextIfNeeded(c);
    }
    return musicSequencer.playStinger(stingerId, opts);
  }

  function dispose() {
    disposed = true;
    detachLifecycle();
    ctx?.removeEventListener?.('statechange', handleStateChange);
    sfxPlayer?.clearAll(ctx?.currentTime ?? 0);
    vehicleAudio?.dispose();
    musicSequencer?.dispose();
  }

  if (options.autoLifecycle !== false) {
    attachLifecycle();
  }

  return {
    // Lifecycle & downstream #128 adaptive soundtrack seams
    unlock,
    attachLifecycle,
    detachLifecycle,
    dispose,
    isUnlocked: () => Boolean(ctx && ctx.state === 'running'),
    getAudioContext: () => ctx,
    getBus: () => bus,
    getMusicBus: () => bus?.musicBus ?? null,
    getSfxBus: () => bus?.sfxBus ?? null,
    getVehicleBus: () => bus?.vehicleBus ?? null,
    cc0Clips,

    // Settings & quality scaling
    isMuted: () => muted,
    setMuted,
    toggleMute,
    setMasterVolume,
    setSfxVolume,
    setMusicVolume,
    applySettings,
    getVolumes: () => ({
      masterVolume,
      sfxVolume,
      musicVolume,
      muted,
    }),
    setQualityTier,
    getVoiceCap: () => sfxPlayer?.pool.getMaxVoices() ?? maxVoices ?? VOICE_CAP_MOBILE,
    getActiveVoiceCount: () => sfxPlayer?.pool.getActiveCount(ctx?.currentTime ?? 0) ?? 0,
    getVoiceStats: () => sfxPlayer?.pool.getStats() ?? null,

    // Adaptive 0 KB procedural soundtrack (ticket #128)
    setMusicState,
    playStinger,
    getMusicState: () =>
      musicSequencer?.getState() ?? {
        activeState: desiredMusicState,
        pendingState: null,
        currentStep: 0,
        nextNoteTime: 0,
        running: false,
        stepsScheduled: 0,
      },
    getMusicSequencer: () => musicSequencer,

    // Continuous vehicle audio
    updateVehicle,
    muteVehicle: () => vehicleAudio?.mute(ctx?.currentTime ?? 0),
    getVehicleDebugState: () => vehicleAudio?.getDebugState() ?? null,

    // One-shot SFX events (all sample-accurately scheduled on ctx.currentTime)
    shoot: (gunId = 'dart') => withSfx((p) => p.shoot(gunId)),
    hit: (step = 0) => withSfx((p) => p.hit(step)),
    zombiePop: () => withSfx((p) => p.zombiePop()),
    buzz: () => withSfx((p) => p.buzz()),
    heartLoss: () => withSfx((p) => p.heartLoss()),
    heartRefill: () => withSfx((p) => p.heartRefill()),
    smash: (intensity = 1) => withSfx((p) => p.smash(intensity)),
    collision: (speed = 8) => withSfx((p) => p.collision(speed)),
    scrape: (speed = 6) => withSfx((p) => p.scrape(speed)),
    explosion: (radius = 5) => withSfx((p) => p.explosion(radius)),
    wreck: () => withSfx((p) => p.wreck()),
    jump: () => withSfx((p) => p.jump()),
    land: () => withSfx((p) => p.land()),
    coin: () => withSfx((p) => p.coin()),
    pickup: () => withSfx((p) => p.pickup()),
    levelUp: () => withSfx((p) => p.levelUp()),
    gateOpen: () => withSfx((p) => p.gateOpen()),
    delivery: () => withSfx((p) => p.delivery()),
    levelComplete: () => withSfx((p) => p.levelComplete()),
    driftBoostChime: (tier = 1) => withSfx((p) => p.driftBoostChime(tier)),
    driftBoostRelease: (tier = 1) => withSfx((p) => p.driftBoostRelease(tier)),
    dinnerRush: () => withSfx((p) => p.dinnerRush()),
    shiftComplete: () => withSfx((p) => p.shiftComplete()),
  };
}
