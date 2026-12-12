// Mobile browser & PWA shell capability controllers (ticket #132):
// - Dismissible coarse-pointer portrait rotate prompt
// - Progressive Android-only fullscreen + landscape orientation lock (strictly skipped on iOS Safari)
// - Active-play Screen Wake Lock manager with visibilitychange re-acquisition
// - Zero-nag PWA install controller (#title-install-app revealed only on beforeinstallprompt)
import { bindHudButtonClick } from '../input/input.js';

/**
 * Detect iOS / iPadOS Safari devices where fullscreen & orientation lock must be omitted.
 * @param {{ userAgent?: string, platform?: string, maxTouchPoints?: number } | null} [nav]
 */
export function isIosDevice(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent ?? '');
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  const platform = String(nav?.platform ?? '');
  const touchPoints = Number(nav?.maxTouchPoints ?? 0);
  if ((/Macintosh|MacIntel/i.test(ua) || /MacIntel/i.test(platform)) && touchPoints > 1) {
    return true;
  }
  return false;
}

/**
 * Detect Android browsers that expose Element.requestFullscreen.
 * Strictly returns false on iOS/iPadOS Safari and desktop browsers.
 * @param {{ nav?: any, doc?: any, screen?: any }} [env]
 */
export function canUseAndroidFullscreenLandscape({
  nav = globalThis.navigator,
  doc = globalThis.document,
} = {}) {
  if (isIosDevice(nav)) return false;
  const ua = String(nav?.userAgent ?? '');
  if (!/Android/i.test(ua)) return false;
  return typeof doc?.documentElement?.requestFullscreen === 'function';
}

/**
 * Progressive Android-only fullscreen + landscape orientation lock triggered inside
 * a user gesture during Play. Strictly no-op on iOS Safari; swallows all rejections.
 * @param {{ nav?: any, doc?: any, screen?: any }} [env]
 */
export async function requestAndroidFullscreenLandscape({
  nav = globalThis.navigator,
  doc = globalThis.document,
  screen = globalThis.screen,
} = {}) {
  if (!canUseAndroidFullscreenLandscape({ nav, doc, screen })) {
    return { attempted: false, fullscreen: false, orientationLocked: false };
  }
  let fullscreen = Boolean(doc?.fullscreenElement);
  if (!fullscreen) {
    try {
      await doc.documentElement.requestFullscreen();
      fullscreen = true;
    } catch {
      fullscreen = false;
    }
  }
  let orientationLocked = false;
  if (typeof screen?.orientation?.lock === 'function') {
    try {
      await screen.orientation.lock('landscape');
      orientationLocked = true;
    } catch {
      orientationLocked = false;
    }
  }
  return { attempted: true, fullscreen, orientationLocked };
}

/**
 * Detect coarse-pointer portrait mobile viewports (never triggers on desktop fine-pointer).
 * @param {Window & typeof globalThis | any} [win]
 */
export function isCoarsePortrait(win = globalThis) {
  if (!win) return false;
  try {
    if (typeof win.matchMedia === 'function') {
      const combined = win.matchMedia('(pointer: coarse) and (orientation: portrait)');
      if (combined?.matches) return true;
      const coarse = Boolean(win.matchMedia('(pointer: coarse)')?.matches);
      if (!coarse) return false;
      if (win.matchMedia('(orientation: portrait)')?.matches) return true;
      if (Number(win.innerWidth) > 0 && Number(win.innerHeight) > 0) {
        return win.innerHeight > win.innerWidth;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Dismissible coarse-pointer portrait rotate prompt controller.
 * Session-persistent dismissal ensures it never nags once dismissed.
 */
export function createRotatePromptController({
  win = globalThis,
  promptEl = null,
  dismissBtnEl = null,
} = {}) {
  let dismissed = false;

  function sync() {
    const shouldShow = !dismissed && isCoarsePortrait(win);
    if (promptEl) promptEl.hidden = !shouldShow;
    return shouldShow;
  }

  const onViewportChange = () => sync();
  const mql =
    typeof win?.matchMedia === 'function'
      ? win.matchMedia('(pointer: coarse) and (orientation: portrait)')
      : null;
  mql?.addEventListener?.('change', onViewportChange);
  win?.addEventListener?.('resize', onViewportChange);
  win?.addEventListener?.('orientationchange', onViewportChange);

  if (dismissBtnEl) {
    bindHudButtonClick(dismissBtnEl, () => {
      dismissed = true;
      sync();
    });
  }

  sync();

  return {
    sync,
    dismiss() {
      dismissed = true;
      sync();
    },
    isDismissed() {
      return dismissed;
    },
    dispose() {
      mql?.removeEventListener?.('change', onViewportChange);
      win?.removeEventListener?.('resize', onViewportChange);
      win?.removeEventListener?.('orientationchange', onViewportChange);
    },
  };
}

/**
 * Active-play Screen Wake Lock manager: acquires during 'playing', releases when
 * leaving 'playing', and re-acquires cleanly on visibilitychange when returning visible.
 */
export function createWakeLockController({
  nav = globalThis.navigator,
  doc = globalThis.document,
} = {}) {
  let active = false;
  let sentinel = null;
  let pending = false;
  let disposed = false;

  const isSupported = () => typeof nav?.wakeLock?.request === 'function';

  async function release() {
    const prev = sentinel;
    sentinel = null;
    if (!prev || typeof prev.release !== 'function') return false;
    try {
      await prev.release();
      return true;
    } catch {
      return false;
    }
  }

  async function acquire() {
    if (disposed || !active || !isSupported()) return false;
    if (doc?.visibilityState === 'hidden') return false;
    if (sentinel || pending) return Boolean(sentinel);
    pending = true;
    try {
      const next = await nav.wakeLock.request('screen');
      pending = false;
      if (!next) return false;
      if (disposed || !active || doc?.visibilityState === 'hidden') {
        try {
          await next.release?.();
        } catch {
          // Ignore release failures during teardown.
        }
        return false;
      }
      sentinel = next;
      next.addEventListener?.('release', () => {
        if (sentinel === next) sentinel = null;
      });
      return true;
    } catch {
      pending = false;
      return false;
    }
  }

  function setPlaying(isPlaying) {
    active = Boolean(isPlaying);
    return active ? acquire() : release();
  }

  function setScreen(screen) {
    return setPlaying(screen === 'playing');
  }

  const onVisibilityChange = () => {
    if (disposed) return;
    if (doc?.visibilityState === 'visible') {
      if (active && !sentinel) void acquire();
    } else if (sentinel) {
      void release();
    }
  };
  doc?.addEventListener?.('visibilitychange', onVisibilityChange);

  return {
    acquire,
    release,
    setPlaying,
    setScreen,
    isActive() {
      return active;
    },
    isHeld() {
      return Boolean(sentinel && !sentinel.released);
    },
    isSupported,
    dispose() {
      disposed = true;
      active = false;
      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      void release();
    },
  };
}

/**
 * Zero-nag PWA install button controller: stays hidden by default, reveals ONLY
 * when `beforeinstallprompt` fires, invokes `prompt()` on click, and hides on
 * `appinstalled` or prompt dismissal.
 */
export function createPwaInstallController({
  win = globalThis,
  buttonEl = null,
} = {}) {
  let deferredPrompt = null;

  function sync() {
    const available = Boolean(deferredPrompt);
    if (buttonEl) buttonEl.hidden = !available;
    return available;
  }

  const onBeforeInstallPrompt = (e) => {
    e?.preventDefault?.();
    deferredPrompt = e ?? null;
    sync();
  };
  const onAppInstalled = () => {
    deferredPrompt = null;
    sync();
  };

  win?.addEventListener?.('beforeinstallprompt', onBeforeInstallPrompt);
  win?.addEventListener?.('appinstalled', onAppInstalled);

  async function promptInstall() {
    const ev = deferredPrompt;
    if (!ev || typeof ev.prompt !== 'function') {
      sync();
      return { prompted: false, outcome: null };
    }
    deferredPrompt = null;
    sync();
    try {
      await ev.prompt();
      const choice = await ev.userChoice;
      return { prompted: true, outcome: choice?.outcome ?? 'dismissed' };
    } catch {
      return { prompted: true, outcome: 'dismissed' };
    }
  }

  if (buttonEl) {
    bindHudButtonClick(buttonEl, () => {
      void promptInstall();
    });
  }

  sync();

  return {
    canInstall() {
      return Boolean(deferredPrompt);
    },
    promptInstall,
    sync,
    dispose() {
      deferredPrompt = null;
      win?.removeEventListener?.('beforeinstallprompt', onBeforeInstallPrompt);
      win?.removeEventListener?.('appinstalled', onAppInstalled);
    },
  };
}

/**
 * Compose all four mobile browser & PWA shell capabilities into one compact lifecycle handle.
 */
export function createMobileShell({
  win = globalThis,
  doc = globalThis.document,
  nav = win?.navigator ?? globalThis.navigator,
  screen = win?.screen ?? globalThis.screen,
} = {}) {
  const rotatePrompt = createRotatePromptController({
    win,
    promptEl: doc?.getElementById?.('rotate-prompt') ?? null,
    dismissBtnEl: doc?.getElementById?.('rotate-dismiss') ?? null,
  });
  const wakeLock = createWakeLockController({ nav, doc });
  const pwaInstall = createPwaInstallController({
    win,
    buttonEl: doc?.getElementById?.('title-install-app') ?? null,
  });

  return {
    rotatePrompt,
    wakeLock,
    pwaInstall,
    setScreen(screenName) {
      return wakeLock.setScreen(screenName);
    },
    onPlayGesture() {
      return requestAndroidFullscreenLandscape({ nav, doc, screen });
    },
    dispose() {
      rotatePrompt.dispose();
      wakeLock.dispose();
      pwaInstall.dispose();
    },
  };
}
