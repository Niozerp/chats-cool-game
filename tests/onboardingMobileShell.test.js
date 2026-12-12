import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRunState } from '../src/game/runState.js';
import { SETTINGS_STORAGE_KEY, loadSettings } from '../src/game/settings.js';
import { rebindAction, serializeKeybindingsForSettings } from '../src/input/keybindings.js';
import { createHud } from '../src/ui/hud.js';
import {
  canUseAndroidFullscreenLandscape,
  createMobileShell,
  createPwaInstallController,
  createRotatePromptController,
  createWakeLockController,
  isCoarsePortrait,
  isIosDevice,
  requestAndroidFullscreenLandscape,
} from '../src/ui/mobileShell.js';
import { createModals } from '../src/ui/modals.js';
import {
  ONBOARDING_HINT_IDS,
  evaluateOnboardingHint,
  resetOnboardingHints,
} from '../src/ui/onboardingHints.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
  };
}

describe('Contextual Run 1 onboarding hints (ticket #132)', () => {
  it('progresses through driving, Yard drop-off, and Drift Boost with auto-dismissal and persistence', () => {
    const storage = makeMemoryStorage();
    const settings = loadSettings(storage);
    expect(ONBOARDING_HINT_IDS).toEqual(['drive', 'yardDropoff', 'driftBoost']);

    // Non-playing screens never display hints
    const titleRes = evaluateOnboardingHint(
      {
        screen: 'title',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 200,
      },
      settings,
      { storage },
    );
    expect(titleRes.visible).toBe(false);
    expect(titleRes.stepId).toBeNull();

    // Step 1: Driving & picking up food on Grace / Delivery 1
    const step1 = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 180,
      },
      settings,
      { storage },
    );
    expect(step1.visible).toBe(true);
    expect(step1.stepId).toBe('drive');
    expect(step1.text).toContain('W/A/S/D');
    expect(step1.text).toContain('Mouse');

    // Driving >= 18m auto-dismisses step 1 and persists in orbit_eats_settings_v2
    const afterDrive = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 22,
        distanceToTarget: 120,
      },
      settings,
      { storage },
    );
    expect(afterDrive.newlyDismissed).toContain('drive');
    expect(settings.onboardingHints.dismissed).toContain('drive');
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)).onboardingHints.dismissed).toContain('drive');
    // Still in pickup phase on Delivery 1 -> wait until pickup completes before showing Drift Boost
    expect(afterDrive.visible).toBe(false);

    // After picking up food (dropoff phase, far from Customer Yard): Step 3 (Drift Boost) appears
    const driftStep = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 120,
        distanceToTarget: 260,
      },
      settings,
      { storage },
    );
    expect(driftStep.visible).toBe(true);
    expect(driftStep.stepId).toBe('driftBoost');
    expect(driftStep.text).toContain('[Space]');
    expect(driftStep.text).toContain('Drift Boost');

    // Approaching Customer Yard while driving prioritizes Step 2 (Yard drop-off On foot)
    const yardStep = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 350,
        distanceToTarget: 35,
      },
      settings,
      { storage },
    );
    expect(yardStep.visible).toBe(true);
    expect(yardStep.stepId).toBe('yardDropoff');
    expect(yardStep.text).toContain('[E]');
    expect(yardStep.text).toContain('On foot');

    // Exiting Car at the Yard auto-dismisses yardDropoff and persists
    const afterExit = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: false,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 350,
        distanceToTarget: 25,
      },
      settings,
      { storage },
    );
    expect(afterExit.newlyDismissed).toContain('yardDropoff');
    expect(settings.onboardingHints.dismissed).toContain('yardDropoff');
    expect(afterExit.visible).toBe(false);

    // Triggering a Drift Boost auto-dismisses driftBoost and persists
    const afterBoost = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 1,
        distanceDriven: 600,
        distanceToTarget: 200,
        driftBoostTriggered: true,
      },
      settings,
      { storage },
    );
    expect(afterBoost.newlyDismissed).toContain('driftBoost');
    expect(settings.onboardingHints.dismissed).toEqual(['drive', 'yardDropoff', 'driftBoost']);
    expect(afterBoost.visible).toBe(false);

    // Persisted across reload -> stays hidden
    const reloaded = loadSettings(storage);
    const reloadedRes = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 200,
      },
      reloaded,
      { storage },
    );
    expect(reloadedRes.visible).toBe(false);

    // Reset Hints clears dismissed list and persists so Run 1 hints replay
    resetOnboardingHints(reloaded, storage);
    expect(reloaded.onboardingHints).toEqual({ dismissed: [] });
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)).onboardingHints).toEqual({
      dismissed: [],
    });
    const replayed = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 200,
      },
      reloaded,
      { storage },
    );
    expect(replayed.visible).toBe(true);
    expect(replayed.stepId).toBe('drive');
  });

  it('adapts hint copy live to Desktop rebound keys, Gamepad ([LT]/[RT]/[X]/[LB]), and Touch', () => {
    const storage = makeMemoryStorage();
    const settings = loadSettings(storage);
    let kb = rebindAction(settings.keybindings, 'throttle', 0, 'KeyI', 'i').state;
    kb = rebindAction(kb, 'steerLeft', 0, 'KeyJ', 'j').state;
    kb = rebindAction(kb, 'brake', 0, 'KeyK', 'k').state;
    kb = rebindAction(kb, 'steerRight', 0, 'KeyL', 'l').state;
    kb = rebindAction(kb, 'action', 0, 'KeyF', 'f').state;
    kb = rebindAction(kb, 'handbrake', 0, 'ShiftLeft', 'Shift').state;
    settings.keybindings = serializeKeybindingsForSettings(kb);

    // Desktop with rebound keys
    const dDrive = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 150,
      },
      settings,
      { storage },
    );
    expect(dDrive.text).toContain('I/J/K/L');

    // Gamepad drive hint includes [RT] and [LT]
    const gDrive = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'gamepad',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 150,
      },
      settings,
      { storage },
    );
    expect(gDrive.text).toContain('[RT]');
    expect(gDrive.text).toContain('[LT]');

    // Touch drive hint
    const tDrive = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'touch',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 0,
        distanceDriven: 0,
        distanceToTarget: 150,
      },
      settings,
      { storage },
    );
    expect(tDrive.text).toMatch(/left stick/i);

    // Now dismiss drive and inspect yardDropoff + driftBoost across all 3 backends
    settings.onboardingHints = { dismissed: ['drive'] };

    const dYard = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 30,
      },
      settings,
      { storage },
    );
    expect(dYard.stepId).toBe('yardDropoff');
    expect(dYard.text).toContain('[F]');

    const gYard = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'gamepad',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 30,
      },
      settings,
      { storage },
    );
    expect(gYard.stepId).toBe('yardDropoff');
    expect(gYard.text).toContain('[X]');

    const tYard = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'touch',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 30,
      },
      settings,
      { storage },
    );
    expect(tYard.stepId).toBe('yardDropoff');
    expect(tYard.text).toContain('EXIT');

    const dDrift = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 220,
      },
      settings,
      { storage },
    );
    expect(dDrift.stepId).toBe('driftBoost');
    expect(dDrift.text).toContain('[L-Shift]');

    const gDrift = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'gamepad',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 220,
      },
      settings,
      { storage },
    );
    expect(gDrift.stepId).toBe('driftBoost');
    expect(gDrift.text).toContain('[LB]');

    const tDrift = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'touch',
        driving: true,
        deliveryPhase: 'dropoff',
        deliveriesCompleted: 0,
        distanceDriven: 200,
        distanceToTarget: 220,
      },
      settings,
      { storage },
    );
    expect(tDrift.stepId).toBe('driftBoost');
    expect(tDrift.text).toContain('DRIFT');
  });

  it('stops showing hints and auto-dismisses remaining steps once Delivery 2 completes', () => {
    const storage = makeMemoryStorage();
    const settings = loadSettings(storage);
    settings.onboardingHints = { dismissed: ['drive', 'yardDropoff'] };

    const res = evaluateOnboardingHint(
      {
        screen: 'playing',
        backend: 'desktop',
        driving: true,
        deliveryPhase: 'pickup',
        deliveriesCompleted: 2,
        distanceDriven: 900,
        distanceToTarget: 300,
      },
      settings,
      { storage },
    );
    expect(res.visible).toBe(false);
    expect(res.newlyDismissed).toContain('driftBoost');
    expect(settings.onboardingHints.dismissed).toContain('driftBoost');
  });
});

function createFakeTarget(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    hidden: false,
    textContent: '',
    dataset: {},
    style: {},
    blurred: 0,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of [...(listeners.get(evt.type) ?? [])]) fn(evt);
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    click() {
      this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    blur() {
      this.blurred += 1;
    },
  };
}

function makeFakeViewportWin({ coarse = false, portrait = false } = {}) {
  const win = createFakeTarget('window');
  let isCoarse = coarse;
  let isPortrait = portrait;
  const mqlListeners = new Set();
  win.innerWidth = portrait ? 390 : 844;
  win.innerHeight = portrait ? 844 : 390;
  win.matchMedia = (query) => {
    const evalMatches = () => {
      if (query.includes('pointer: coarse') && query.includes('orientation: portrait')) {
        return isCoarse && isPortrait;
      }
      if (query.includes('pointer: coarse')) return isCoarse;
      if (query.includes('orientation: portrait')) return isPortrait;
      return false;
    };
    return {
      get matches() {
        return evalMatches();
      },
      addEventListener(type, fn) {
        if (type === 'change') mqlListeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'change') mqlListeners.delete(fn);
      },
    };
  };
  win.setViewport = ({ coarse: nextCoarse = isCoarse, portrait: nextPortrait = isPortrait }) => {
    isCoarse = nextCoarse;
    isPortrait = nextPortrait;
    win.innerWidth = isPortrait ? 390 : 844;
    win.innerHeight = isPortrait ? 844 : 390;
    for (const fn of [...mqlListeners]) fn({ type: 'change' });
    win.dispatchEvent({ type: 'resize' });
  };
  return win;
}

describe('Mobile browser & PWA shell polish (ticket #132)', () => {
  it('shows dismissible coarse-pointer portrait rotate prompt and persists session dismissal', () => {
    const desktopWin = makeFakeViewportWin({ coarse: false, portrait: true });
    expect(isCoarsePortrait(desktopWin)).toBe(false);

    const mobileWin = makeFakeViewportWin({ coarse: true, portrait: true });
    expect(isCoarsePortrait(mobileWin)).toBe(true);

    const promptEl = createFakeTarget('rotate-prompt');
    promptEl.hidden = true;
    const dismissBtn = createFakeTarget('rotate-dismiss');

    const desktopCtrl = createRotatePromptController({
      win: desktopWin,
      promptEl,
      dismissBtnEl: dismissBtn,
    });
    expect(promptEl.hidden).toBe(true);
    desktopCtrl.dispose();

    const mobileCtrl = createRotatePromptController({
      win: mobileWin,
      promptEl,
      dismissBtnEl: dismissBtn,
    });
    expect(promptEl.hidden).toBe(false);

    // Rotating to landscape hides prompt
    mobileWin.setViewport({ portrait: false });
    expect(promptEl.hidden).toBe(true);

    // Rotating back to portrait before dismissal shows it again
    mobileWin.setViewport({ portrait: true });
    expect(promptEl.hidden).toBe(false);

    // Clicking Play Portrait dismisses for the entire session (never nags again)
    dismissBtn.click();
    expect(promptEl.hidden).toBe(true);
    expect(dismissBtn.blurred).toBeGreaterThan(0);
    expect(mobileCtrl.isDismissed()).toBe(true);

    mobileWin.setViewport({ portrait: false });
    mobileWin.setViewport({ portrait: true });
    expect(promptEl.hidden).toBe(true);
    mobileCtrl.dispose();
  });

  it('enables progressive fullscreen + landscape lock on Android and strictly skips iOS Safari', async () => {
    const iosIphoneNav = {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
    };
    const iosIpadNav = {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15',
      maxTouchPoints: 5,
    };
    const androidNav = {
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
    };
    const desktopNav = {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      maxTouchPoints: 0,
    };

    expect(isIosDevice(iosIphoneNav)).toBe(true);
    expect(isIosDevice(iosIpadNav)).toBe(true);
    expect(isIosDevice(androidNav)).toBe(false);
    expect(isIosDevice(desktopNav)).toBe(false);

    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const lockOrientation = vi.fn().mockResolvedValue(undefined);
    const doc = { fullscreenElement: null, documentElement: { requestFullscreen } };
    const screen = { orientation: { lock: lockOrientation } };

    // Strictly no-op on iPhone, iPad, and Desktop
    expect(canUseAndroidFullscreenLandscape({ nav: iosIphoneNav, doc, screen })).toBe(false);
    expect(canUseAndroidFullscreenLandscape({ nav: iosIpadNav, doc, screen })).toBe(false);
    expect(canUseAndroidFullscreenLandscape({ nav: desktopNav, doc, screen })).toBe(false);

    const iosRes = await requestAndroidFullscreenLandscape({ nav: iosIphoneNav, doc, screen });
    expect(iosRes).toEqual({ attempted: false, fullscreen: false, orientationLocked: false });
    expect(requestFullscreen).not.toHaveBeenCalled();
    expect(lockOrientation).not.toHaveBeenCalled();

    // Android calls fullscreen + landscape lock
    expect(canUseAndroidFullscreenLandscape({ nav: androidNav, doc, screen })).toBe(true);
    const androidRes = await requestAndroidFullscreenLandscape({ nav: androidNav, doc, screen });
    expect(androidRes).toEqual({ attempted: true, fullscreen: true, orientationLocked: true });
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(lockOrientation).toHaveBeenCalledWith('landscape');

    // Rejections are swallowed cleanly
    const failingDoc = {
      fullscreenElement: null,
      documentElement: { requestFullscreen: vi.fn().mockRejectedValue(new Error('NotAllowedError')) },
    };
    const failingScreen = {
      orientation: { lock: vi.fn().mockRejectedValue(new Error('NotSupportedError')) },
    };
    const failRes = await requestAndroidFullscreenLandscape({
      nav: androidNav,
      doc: failingDoc,
      screen: failingScreen,
    });
    expect(failRes).toEqual({ attempted: true, fullscreen: false, orientationLocked: false });
  });

  it('acquires Screen Wake Lock during active play, releases on pause/menu, and re-acquires on visibilitychange', async () => {
    const sentinels = [];
    const request = vi.fn().mockImplementation(async () => {
      const s = createFakeTarget('sentinel');
      s.released = false;
      s.release = vi.fn().mockImplementation(async () => {
        if (s.released) return;
        s.released = true;
        s.dispatchEvent({ type: 'release' });
      });
      sentinels.push(s);
      return s;
    });
    const nav = { wakeLock: { request } };
    const doc = createFakeTarget('document');
    doc.visibilityState = 'visible';

    const wl = createWakeLockController({ nav, doc });

    // Title screen does not acquire
    await wl.setScreen('title');
    expect(request).not.toHaveBeenCalled();
    expect(wl.isHeld()).toBe(false);

    // Entering playing acquires screen wake lock
    await wl.setScreen('playing');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
    expect(wl.isHeld()).toBe(true);

    // Tab goes hidden -> OS releases sentinel; returning visible re-acquires automatically
    doc.visibilityState = 'hidden';
    await sentinels[0].release();
    doc.dispatchEvent({ type: 'visibilitychange' });
    expect(wl.isHeld()).toBe(false);

    doc.visibilityState = 'visible';
    doc.dispatchEvent({ type: 'visibilitychange' });
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    expect(wl.isHeld()).toBe(true);

    // Leaving playing (paused / title / runOver / shop) releases cleanly
    await wl.setScreen('paused');
    expect(sentinels[1].release).toHaveBeenCalledTimes(1);
    expect(wl.isHeld()).toBe(false);

    // Visibility change while paused does NOT re-acquire
    doc.dispatchEvent({ type: 'visibilitychange' });
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);

    wl.dispose();

    // Race guard: leaving playing while request() is in flight immediately releases the acquired sentinel
    let resolvePending;
    const raceRelease = vi.fn().mockResolvedValue(undefined);
    const raceNav = {
      wakeLock: {
        request: vi.fn().mockImplementation(
          () =>
            new Promise((r) => {
              resolvePending = r;
            }),
        ),
      },
    };
    const raceWl = createWakeLockController({ nav: raceNav, doc });
    const reqPromise = raceWl.setScreen('playing');
    await raceWl.setScreen('paused');
    resolvePending({ released: false, release: raceRelease, addEventListener() {} });
    await reqPromise;
    expect(raceRelease).toHaveBeenCalledTimes(1);
    expect(raceWl.isHeld()).toBe(false);
    raceWl.dispose();

    // Unsupported browser / rejection is safely ignored
    const unsupportedWl = createWakeLockController({ nav: {}, doc });
    expect(await unsupportedWl.setScreen('playing')).toBe(false);
    unsupportedWl.dispose();
  });

  it('keeps #title-install-app hidden until beforeinstallprompt, prompts on click, and hides on appinstalled', async () => {
    const win = createFakeTarget('window');
    const installBtn = createFakeTarget('title-install-app');
    installBtn.hidden = false; // controller must force hidden initially

    const pwa = createPwaInstallController({ win, buttonEl: installBtn });
    expect(installBtn.hidden).toBe(true);
    expect(pwa.canInstall()).toBe(false);

    // Browser fires beforeinstallprompt
    let prevented = false;
    const promptFn = vi.fn().mockResolvedValue(undefined);
    const deferredEvent = {
      type: 'beforeinstallprompt',
      preventDefault() {
        prevented = true;
      },
      prompt: promptFn,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    };
    win.dispatchEvent(deferredEvent);
    expect(prevented).toBe(true);
    expect(pwa.canInstall()).toBe(true);
    expect(installBtn.hidden).toBe(false);

    // Clicking Install App invokes prompt() and hides button
    installBtn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(promptFn).toHaveBeenCalledTimes(1);
    expect(installBtn.hidden).toBe(true);
    expect(pwa.canInstall()).toBe(false);

    // Second beforeinstallprompt followed by appinstalled hides cleanly
    win.dispatchEvent({
      type: 'beforeinstallprompt',
      preventDefault() {},
      prompt: vi.fn(),
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    expect(installBtn.hidden).toBe(false);
    win.dispatchEvent({ type: 'appinstalled' });
    expect(installBtn.hidden).toBe(true);
    expect(pwa.canInstall()).toBe(false);

    pwa.dispose();
  });

  it('wires all four mobile shell capabilities cleanly via createMobileShell', async () => {
    const win = makeFakeViewportWin({ coarse: true, portrait: true });
    const doc = createFakeTarget('document');
    doc.visibilityState = 'visible';
    const promptEl = createFakeTarget('rotate-prompt');
    const dismissBtn = createFakeTarget('rotate-dismiss');
    const installBtn = createFakeTarget('title-install-app');
    doc.getElementById = (id) =>
      id === 'rotate-prompt'
        ? promptEl
        : id === 'rotate-dismiss'
          ? dismissBtn
          : id === 'title-install-app'
            ? installBtn
            : null;
    const shell = createMobileShell({ win, doc, nav: { userAgent: 'iPhone', maxTouchPoints: 5 }, screen: {} });
    expect(promptEl.hidden).toBe(false);
    expect(installBtn.hidden).toBe(true);
    const fsRes = await shell.onPlayGesture();
    expect(fsRes.attempted).toBe(false);
    shell.dispose();
  });
});

describe('HUD + Modals wiring and safe-area HTML/CSS shell audit (ticket #132)', () => {
  it('renders live #onboarding-hint in HUD and resets hints via #setting-reset-hints in Settings', async () => {
    const storage = makeMemoryStorage();
    const els = new Map();
    for (const id of [
      'onboarding-hint',
      'title-screen',
      'play',
      'title-install-app',
      'rotate-prompt',
      'rotate-dismiss',
      'pause-screen',
      'settings-screen',
      'settings-hints-slot',
      'setting-reset-hints',
      'hints-reset-notice',
    ]) {
      const el = createFakeTarget(id);
      el.classList = {
        add() {},
        remove() {},
        toggle() {},
        contains: () => false,
      };
      els.set(id, el);
    }
    els.get('onboarding-hint').hidden = true;
    els.get('hints-reset-notice').hidden = true;
    els.get('title-install-app').hidden = true;
    els.get('rotate-prompt').hidden = true;

    const wakeLockRelease = vi.fn().mockResolvedValue(undefined);
    const wakeLockRequest = vi.fn().mockResolvedValue({
      released: false,
      release: wakeLockRelease,
      addEventListener() {},
    });
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const lockOrientation = vi.fn().mockResolvedValue(undefined);

    const win = makeFakeViewportWin({ coarse: true, portrait: true });
    win.navigator = {
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/134.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
      wakeLock: { request: wakeLockRequest },
    };
    win.screen = { orientation: { lock: lockOrientation } };

    const doc = createFakeTarget('document');
    doc.visibilityState = 'visible';
    doc.fullscreenElement = null;
    doc.documentElement = { requestFullscreen };
    doc.body = { dataset: {} };
    doc.getElementById = (id) => els.get(id) ?? null;
    doc.querySelectorAll = () => [];
    doc.createElement = () => createFakeTarget();

    const state = createRunState({
      seed: 13201,
      settings: loadSettings(storage),
    });
    state.menu.screen = 'playing';
    state.driving = true;
    state.runDistanceDriven = 0;
    state.deliveryState = {
      completedCount: 0,
      current: {
        phase: 'pickup',
        restaurant: { pickupPos: { x: 0, y: 1, z: 0 } },
        customer: { doorPos: { x: 0, y: 0, z: 1 } },
      },
    };

    const hud = createHud({ doc, win, storage });
    const backend = { showActionButton: false };
    const touchState = { moveX: 0, moveZ: 0 };

    // Step 1 shows on Run 1 playing
    hud.updatePromptsAndTouchHud(state, backend, 'desktop', touchState);
    expect(els.get('onboarding-hint').hidden).toBe(false);
    expect(els.get('onboarding-hint').dataset.hintStep).toBe('drive');
    expect(els.get('onboarding-hint').textContent).toContain('W/A/S/D');

    // Live switch to Gamepad updates pill copy immediately
    hud.updatePromptsAndTouchHud(state, backend, 'gamepad', touchState);
    expect(els.get('onboarding-hint').textContent).toContain('[RT]');
    expect(els.get('onboarding-hint').textContent).toContain('[LT]');

    // Driving >= 18m auto-dismisses step 1 and persists
    state.runDistanceDriven = 25;
    hud.updatePromptsAndTouchHud(state, backend, 'desktop', touchState);
    expect(state.settings.onboardingHints.dismissed).toContain('drive');
    expect(els.get('onboarding-hint').hidden).toBe(true);

    // Now mount modals with Reset Hints + mobileShell wiring
    let startedFresh = 0;
    const actions = {
      startFreshRun() {
        startedFresh += 1;
      },
    };
    const modals = createModals({
      state,
      getActions: () => actions,
      getActiveBackend: () => 'desktop',
      sfx: { applySettings() {}, setMuted() {} },
      onPwaReload: () => {},
      storage,
      doc,
      win,
    });

    // Rotate prompt visible on coarse portrait and dismisses on click
    expect(els.get('rotate-prompt').hidden).toBe(false);
    els.get('rotate-dismiss').click();
    expect(els.get('rotate-prompt').hidden).toBe(true);

    // Playing screen acquires Wake Lock; switching to paused releases it
    state.menu.screen = 'playing';
    modals.renderMenu();
    await Promise.resolve();
    expect(wakeLockRequest).toHaveBeenCalledWith('screen');

    state.menu.screen = 'paused';
    modals.renderMenu();
    await Promise.resolve();
    expect(wakeLockRelease).toHaveBeenCalledTimes(1);

    // Play button on Android triggers progressive fullscreen + orientation lock
    els.get('play').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(startedFresh).toBe(1);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(lockOrientation).toHaveBeenCalledWith('landscape');

    // Reset Hints button clears persisted dismissed list, blurs button, shows notice
    state.menu.screen = 'settings';
    modals.renderMenu();
    els.get('setting-reset-hints').click();
    expect(els.get('setting-reset-hints').blurred).toBeGreaterThan(0);
    expect(state.settings.onboardingHints).toEqual({ dismissed: [] });
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)).onboardingHints).toEqual({
      dismissed: [],
    });
    expect(els.get('hints-reset-notice').hidden).toBe(false);
    expect(els.get('hints-reset-notice').textContent).toMatch(/reset/i);

    // Leaving Settings clears the feedback notice
    state.menu.screen = 'playing';
    modals.renderMenu();
    expect(els.get('hints-reset-notice').hidden).toBe(true);

    // Re-running HUD with distance 0 replays step 1
    state.runDistanceDriven = 0;
    hud.updatePromptsAndTouchHud(state, backend, 'desktop', touchState);
    expect(els.get('onboarding-hint').hidden).toBe(false);
    expect(els.get('onboarding-hint').dataset.hintStep).toBe('drive');

    modals.mobileShell?.dispose();
  });

  it('ships viewport-fit=cover, 100dvh, safe-area insets, #onboarding-hint, Reset Hints, and #rotate-prompt in index.html & brand.css', () => {
    const html = readFileSync(resolve('index.html'), 'utf8');
    const brandCss = readFileSync(resolve('src/ui/brand.css'), 'utf8');
    const combinedCss = `${html}
${brandCss}`;

    // Viewport safe-area & PWA meta tags
    expect(html).toMatch(/<meta[^>]*name="viewport"[^>]*viewport-fit=cover/);
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('apple-mobile-web-app-status-bar-style');

    // 100dvh and env(safe-area-inset-*) across all 4 edges with max()
    expect(combinedCss).toContain('100dvh');
    expect(combinedCss).toContain('env(safe-area-inset-top');
    expect(combinedCss).toContain('env(safe-area-inset-right');
    expect(combinedCss).toContain('env(safe-area-inset-bottom');
    expect(combinedCss).toContain('env(safe-area-inset-left');
    expect(combinedCss).toMatch(/max\([^)]*env\(safe-area-inset-top/);
    expect(combinedCss).toMatch(/max\([^)]*env\(safe-area-inset-bottom/);
    expect(combinedCss).toMatch(/max\([^)]*env\(safe-area-inset-left/);
    expect(combinedCss).toMatch(/max\([^)]*env\(safe-area-inset-right/);

    // #onboarding-hint DOM & non-playing hide selector + >=14px
    expect(html).toContain('id="onboarding-hint"');
    expect(html).toMatch(/body:not\(\[data-screen="playing"\]\)\s+#onboarding-hint/);

    // Reset Hints button inside #settings-hints-slot (not hidden)
    expect(html).toContain('id="settings-hints-slot"');
    expect(html).not.toMatch(/id="settings-hints-slot"[^>]*\bhidden\b/);
    expect(html).toContain('id="setting-reset-hints"');
    expect(html).toContain('Reset Hints');
    expect(html).toContain('id="hints-reset-notice"');

    // Dismissible #rotate-prompt with Play Portrait button
    expect(html).toContain('id="rotate-prompt"');
    expect(html).toContain('id="rotate-dismiss"');
    expect(html).toContain('Play Portrait');

    // Keep src/main.js strictly under 400 lines
    const mainLines = readFileSync(resolve('src/main.js'), 'utf8').split('\n').length;
    expect(mainLines).toBeLessThan(400);
  });
});
