// Input coordinator & backend registry (ADR-0007, tickets #114, #129).
// Owns the keyed inputBackends / inputResetters registries, Desktop + Touch +
// Gamepad bindings, 3-backend Auto hot-swap, and formatActionHint so #130 (key
// rebinding) plugs in cleanly without touching src/game/ or src/render/.
import * as THREE from 'three';
import { intersectSphereRay, normalize } from '../game/sphere.js';
import { sampleTerrainHeight } from '../game/terrain.js';
import { aimStickBackend } from './aimStick.js';
import {
  createDesktopState,
  desktopBackend,
  desktopToCommands,
  resetDesktopState,
  stepDesktopState,
} from './desktopControls.js';
import {
  clampGamepadDeadzone,
  createGamepadState,
  gamepadBackend,
  gamepadToCommands,
  resetGamepadState,
} from './gamepadControls.js';
import {
  CONTROLS_MODES,
  activeBackend as resolveActiveBackend,
  bindHudButtonClick,
  createInputSelector,
  loadControlsSetting,
  recordInputAndResetInactive,
  saveControlsSetting,
  setControlsSettingAndResetInactive,
  syncInputForMenuTransition,
} from './input.js';
import {
  enrichKeybindingLabelsFromLayout,
  formatControlsHint,
  getPrimaryKeyLabel,
  normalizeKeybindings,
} from './keybindings.js';
import {
  createTouchState,
  handbrakeButtonBackend,
  resetTouchState,
  touchBackend,
  touchToCommands,
} from './touchControls.js';

export const PARKED_CAR_INPUT = Object.freeze({ throttle: 0, steer: 0, handbrake: false });

const SCREEN_CONTAINER_IDS = Object.freeze({
  title: 'title-screen',
  paused: 'pause-screen',
  settings: 'settings-screen',
  levelUp: 'perk-screen',
  shop: 'shop-screen',
  runOver: 'run-over-screen',
  spendStars: 'spend-stars-screen',
});

/**
 * Apply discrete Gamepad menu navigation (D-pad / Left Stick focus movement,
 * range slider stepping, A confirm, B back/cancel) to the active menu screen.
 * @param {Document | any} doc
 * @param {string} screen
 * @param {{ dx: number, dy: number, confirm: boolean, cancel: boolean }} nav
 * @param {Record<string, Function>} [actions]
 */
export function applyGamepadMenuNav(doc, screen, nav, actions = {}) {
  if (!doc || !nav) return false;
  if (nav.cancel) {
    if (screen === 'paused') {
      actions?.resumeFromPause?.();
      return true;
    }
    if (screen === 'settings') {
      actions?.closeSettingsMenu?.();
      return true;
    }
    if (screen === 'shop') {
      actions?.closeGunShop?.();
      return true;
    }
    if (screen === 'spendStars') {
      actions?.closeSpendStarsScreen?.();
      return true;
    }
    return false;
  }
  const containerId = SCREEN_CONTAINER_IDS[screen];
  const container = containerId ? doc.getElementById?.(containerId) : null;
  if (!container || container.hidden) return false;
  const candidates = Array.from(
    container.querySelectorAll?.('button, input:not([type="hidden"]), select, textarea') ?? [],
  ).filter((el) => {
    if (!el || el.hidden || el.disabled) return false;
    if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
    return true;
  });
  if (candidates.length === 0) return false;

  const active = doc.activeElement;
  const currentIdx = candidates.indexOf(active);

  // Horizontal input on a focused range slider adjusts its value directly.
  if (
    nav.dx !== 0 &&
    currentIdx >= 0 &&
    active?.tagName === 'INPUT' &&
    active?.type === 'range'
  ) {
    const step = Number(active.step) || 1;
    const min = active.min !== '' && active.min !== undefined ? Number(active.min) : -Infinity;
    const max = active.max !== '' && active.max !== undefined ? Number(active.max) : Infinity;
    const cur = Number(active.value) || 0;
    const next = Math.max(min, Math.min(max, cur + nav.dx * step));
    if (next !== cur) {
      active.value = String(next);
      const evt = typeof Event === 'function' ? new Event('input', { bubbles: true }) : { type: 'input' };
      active.dispatchEvent?.(evt);
    }
    return true;
  }

  const delta = nav.dy !== 0 ? nav.dy : nav.dx;
  if (delta !== 0) {
    const nextIdx =
      currentIdx < 0
        ? delta > 0
          ? 0
          : candidates.length - 1
        : (currentIdx + delta + candidates.length) % candidates.length;
    candidates[nextIdx]?.focus?.();
    return true;
  }

  if (nav.confirm) {
    const target = currentIdx >= 0 ? candidates[currentIdx] : candidates[0];
    target?.focus?.();
    target?.click?.();
    return true;
  }
  return false;
}

/**
 * Format a contextual action prompt or button hint for the active Input backend.
 * Single seam for #129 (Gamepad glyphs) and #130 (rebound Desktop key labels).
 * @param {'enterCar' | 'swapGun' | 'leaveShop' | 'shopChoice' | 'handbrake' | 'pause' | 'action' | 'controlsHint' | string} action
 * @param {string} activeBackend
 * @param {{ index?: number, name?: string, keybindings?: any, actionLabel?: string }} [ctx]
 */
export function formatActionHint(action, activeBackend, ctx = {}) {
  const isDesktop = activeBackend === 'desktop';
  const isGamepad = activeBackend === 'gamepad';
  if (action === 'controlsHint') {
    return formatControlsHint(activeBackend, ctx.keybindings);
  }
  if (action === 'enterCar') {
    if (isDesktop) {
      const keyLabel = ctx.actionLabel ?? getPrimaryKeyLabel(ctx.keybindings, 'action');
      return keyLabel ? `[${keyLabel}] Enter` : 'Enter';
    }
    if (isGamepad) return '[X] Enter';
    return '';
  }
  if (action === 'swapGun') {
    if (isDesktop) {
      const keyLabel = ctx.actionLabel ?? getPrimaryKeyLabel(ctx.keybindings, 'action');
      return keyLabel ? `[${keyLabel}] Swap` : 'Swap';
    }
    if (isGamepad) return '[X] Swap';
    return '';
  }
  if (action === 'handbrake') {
    if (isDesktop) {
      const keyLabel = getPrimaryKeyLabel(ctx.keybindings, 'handbrake');
      return keyLabel ? `[${keyLabel}]` : '';
    }
    if (isGamepad) return '[LB]';
    return 'DRIFT';
  }
  if (action === 'action') {
    if (isDesktop) {
      const keyLabel = ctx.actionLabel ?? getPrimaryKeyLabel(ctx.keybindings, 'action');
      return keyLabel ? `[${keyLabel}]` : '';
    }
    if (isGamepad) return '[X]';
    return 'ACTION';
  }
  if (action === 'pause') {
    if (isDesktop) {
      const pauseLabel = getPrimaryKeyLabel(ctx.keybindings, 'pause');
      return pauseLabel ? `[${pauseLabel}/Esc]` : '[Esc]';
    }
    if (isGamepad) return '[Start]';
    return 'Pause';
  }
  if (action === 'leaveShop') {
    if (isDesktop) return 'Leave Shop (Esc)';
    if (isGamepad) return 'Leave Shop (B)';
    return 'Leave Shop';
  }
  if (action === 'shopChoice') {
    const name = ctx.name ?? '';
    return isDesktop && ctx.index != null ? `[${ctx.index}] ${name}` : name;
  }
  return '';
}

/**
 * Create the input manager wiring Desktop, Touch, and Gamepad backends.
 * @param {{
 *   state: ReturnType<import('../game/runState.js').createRunState>,
 *   domElement: HTMLElement,
 *   camera: THREE.Camera,
 *   win?: Window & typeof globalThis,
 *   doc?: Document,
 *   onGamepadPause?: () => void,
 *   onGamepadDisconnect?: (info: { index: number | null, id: string, wasActive: boolean, shouldAutoPause: boolean }) => void,
 *   onGamepadMenuNav?: (nav: { dx: number, dy: number, confirm: boolean, cancel: boolean }) => void,
 *   onGamepadStatusChange?: (status: { connected: boolean, nonStandard: boolean, id: string }) => void,
 * }} options
 */
export function createInputManager({
  state,
  domElement,
  camera,
  win = globalThis,
  doc = document,
  onGamepadPause = null,
  onGamepadDisconnect = null,
  onGamepadMenuNav = null,
  onGamepadStatusChange = null,
}) {
  const desktopState = createDesktopState();
  const touchState = createTouchState();
  const gamepadState = createGamepadState();
  const initialControlsSetting = state?.settings?.controls ?? loadControlsSetting();
  const inputSelector = createInputSelector({
    initialCoarse: win.matchMedia?.('(pointer: coarse)')?.matches ?? false,
    setting: initialControlsSetting,
  });
  let activeBackend = resolveActiveBackend(inputSelector);
  const controlsOptionEls = Array.from(doc.querySelectorAll('[data-controls-mode]'));
  const controlsHintEl = doc.getElementById('controls-hint');

  const callbacks = {
    onGamepadPause,
    onGamepadDisconnect,
    onGamepadMenuNav,
    onGamepadStatusChange,
  };

  let keybindCaptureActive = false;
  let layoutLabels = {};

  function getEffectiveKeybindings() {
    const kb = normalizeKeybindings(state?.settings?.keybindings);
    if (Object.keys(layoutLabels).length === 0) return kb;
    return {
      bindings: kb.bindings,
      labels: { ...layoutLabels, ...kb.labels },
    };
  }

  function setKeybindCaptureActive(active) {
    keybindCaptureActive = Boolean(active);
    if (keybindCaptureActive) {
      desktopHandle?.suspend?.();
    }
  }

  /** @type {Record<string, () => void>} */
  const inputResetters = {
    desktop: () => {},
    touch: () => {},
    gamepad: () => {},
  };

  let desktopHandle = null;
  let touchStickHandle = null;
  let handbrakeHandle = null;
  let aimStickHandle = null;
  let gamepadHandle = null;

  function getTouchSize() {
    return state?.settings?.touchSize === 'large' ? 'large' : 'medium';
  }

  function syncBackendUi() {
    activeBackend = resolveActiveBackend(inputSelector);
    doc.body.dataset.inputBackend = activeBackend;
    doc.body.dataset.controlsSetting = inputSelector.setting;
    doc.body.dataset.touchSize = getTouchSize();
    if (controlsHintEl) {
      const hintText = formatControlsHint(activeBackend, getEffectiveKeybindings());
      controlsHintEl.textContent = hintText;
    }
    for (const btn of controlsOptionEls) {
      const selected = btn.dataset.controlsMode === inputSelector.setting;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }
  }

  function onInputActivity(kind, opts = {}) {
    recordInputAndResetInactive(inputSelector, kind, inputResetters, {
      ...opts,
      hasActiveDesktopKeys: desktopHandle?.hasHeldDrivingKeys?.() ?? false,
    });
    syncBackendUi();
  }

  function applyControlsSetting(mode) {
    setControlsSettingAndResetInactive(inputSelector, mode, inputResetters);
    if (state?.settings) state.settings.controls = inputSelector.setting;
    saveControlsSetting(inputSelector.setting);
    syncBackendUi();
  }

  // In Auto mode, mouse clicks on touch controls belong to Desktop (switching
  // backends cleanly without mutating touchState); forced Touch accepts mouse.
  function acceptTouchPointer(e) {
    return !e.pointerType || e.pointerType !== 'mouse' || inputSelector.setting === 'touch';
  }

  syncBackendUi();

  for (const btn of controlsOptionEls) {
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    bindHudButtonClick(btn, () => applyControlsSetting(btn.dataset.controlsMode));
  }

  // Allow touch on the viewport to switch back to Touch even while Desktop hides touch overlays,
  // without letting stray touches wipe actively held Desktop driving keys (ticket #85).
  win.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') onInputActivity('touch', { intentional: false });
  });

  desktopHandle = desktopBackend(desktopState, domElement, win, {
    document: doc,
    isPlaying: () => state.menu.screen === 'playing',
    getKeybindings: () => state?.settings?.keybindings,
    isCapturingKeybind: () => keybindCaptureActive,
    onActivity: () => onInputActivity('desktop'),
  });

  // Optional Chromium progressive enhancement for non-QWERTY default labels
  // without overwriting persisted user-captured labels (Firefox/Safari safe).
  void enrichKeybindingLabelsFromLayout(null, win.navigator).then((res) => {
    if (res?.updated) {
      layoutLabels = { ...res.state.labels };
      syncBackendUi();
    }
  });

  gamepadHandle = gamepadBackend(gamepadState, win, {
    document: doc,
    onActivity: () => onInputActivity('gamepad'),
    onStatusChange: (status) => callbacks.onGamepadStatusChange?.(status),
    onDisconnect: (info) => {
      const shouldAutoPause = activeBackend === 'gamepad' && state.menu.screen === 'playing';
      callbacks.onGamepadDisconnect?.({ ...info, shouldAutoPause });
    },
  });

  const stickEl = doc.getElementById('stick');
  if (stickEl) {
    touchStickHandle = touchBackend(touchState, stickEl, win, {
      document: doc,
      acceptPointer: acceptTouchPointer,
      onActivity: () => onInputActivity('touch'),
    });
  }

  const driftEl = doc.getElementById('drift');
  if (driftEl) {
    handbrakeHandle = handbrakeButtonBackend(touchState, driftEl, win, {
      document: doc,
      acceptPointer: acceptTouchPointer,
      onActivity: () => onInputActivity('touch'),
      onChange: (active) => driftEl.classList.toggle('active', active),
    });
  }

  const actionEl = doc.getElementById('action');
  if (actionEl) {
    actionEl.addEventListener('pointerdown', (e) => {
      if (!acceptTouchPointer(e)) return;
      e.preventDefault();
      if (e.pointerType === 'mouse') e.stopPropagation();
      onInputActivity('touch');
      touchState.action = true;
    });
  }

  const jumpEl = doc.getElementById('jump');
  if (jumpEl) {
    jumpEl.addEventListener('pointerdown', (e) => {
      if (!acceptTouchPointer(e)) return;
      e.preventDefault();
      if (e.pointerType === 'mouse') e.stopPropagation();
      onInputActivity('touch');
      touchState.jump = true;
    });
  }

  const aimZoneEl = doc.getElementById('aim-zone');
  const aimBaseEl = doc.getElementById('aim-base');
  const aimKnobEl = doc.getElementById('aim-knob');
  if (aimZoneEl) {
    aimStickHandle = aimStickBackend(touchState, aimZoneEl, win, {
      document: doc,
      acceptPointer: acceptTouchPointer,
      onActivity: () => onInputActivity('touch'),
      onPlace(x, y) {
        if (aimBaseEl) {
          const half = getTouchSize() === 'large' ? 74 : 62;
          aimBaseEl.style.left = `${x - half}px`;
          aimBaseEl.style.top = `${y - half}px`;
          aimBaseEl.style.display = 'block';
        }
        if (aimKnobEl) aimKnobEl.style.transform = 'translate(0px, 0px)';
      },
      onMove(dx, dy) {
        if (aimKnobEl) aimKnobEl.style.transform = `translate(${dx}px, ${dy}px)`;
      },
      onEnd() {
        if (aimBaseEl) aimBaseEl.style.display = 'none';
      },
    });
  }

  Object.assign(inputResetters, {
    desktop: () => {
      desktopHandle?.reset?.();
      resetDesktopState(desktopState);
    },
    desktopSuspend: () => {
      desktopHandle?.suspend?.();
    },
    desktopResume: () => {
      desktopHandle?.resume?.();
    },
    touch: () => {
      touchStickHandle?.reset?.();
      handbrakeHandle?.reset?.();
      aimStickHandle?.reset?.();
      resetTouchState(touchState);
    },
    gamepad: () => {
      gamepadHandle?.reset?.({ preservePrevButtons: true });
      resetGamepadState(gamepadState, { preservePrevButtons: true });
    },
  });

  const aimRaycaster = new THREE.Raycaster();
  const aimNdc = new THREE.Vector2();
  function updateDesktopAimPoint() {
    if (!desktopState.cursorMoved) return;
    aimNdc.set(desktopState.cursorNdcX, desktopState.cursorNdcY);
    aimRaycaster.setFromCamera(aimNdc, camera);
    const focusPos = state.driving ? state.activeCar.pos : state.player.pos;
    const baseR = state.planet.radius + sampleTerrainHeight(state.planet.terrain, focusPos);
    let hit = intersectSphereRay(aimRaycaster.ray.origin, aimRaycaster.ray.direction, baseR);
    if (hit) {
      const refinedR =
        state.planet.radius + sampleTerrainHeight(state.planet.terrain, normalize(hit));
      hit = intersectSphereRay(aimRaycaster.ray.origin, aimRaycaster.ray.direction, refinedR) ?? hit;
    }
    desktopState.aimPoint = hit;
  }

  /**
   * Poll Gamepad every frame (regardless of activeBackend or menu screen) so
   * 0.25 Auto hot-swap, Start pause/resume, and D-pad/stick menu nav always fire.
   */
  function pollGamepad() {
    const res = gamepadHandle.poll({
      deadzone: clampGamepadDeadzone(state?.settings?.gamepadDeadzone),
    });
    if (res.pausePressed && (state.menu.screen === 'playing' || state.menu.screen === 'paused')) {
      callbacks.onGamepadPause?.();
    }
    if (state.menu.screen !== 'playing') {
      const nav = res.menuNav;
      if (nav && (nav.dx !== 0 || nav.dy !== 0 || nav.confirm || nav.cancel)) {
        callbacks.onGamepadMenuNav?.(nav);
      }
    }
    return res;
  }

  // Keyed adapter table so the frame loop reads shared commands without
  // branching on activeBackend or mutating backend state directly.
  const inputBackends = {
    desktop: {
      preFrame: updateDesktopAimPoint,
      step: (dt) => stepDesktopState(desktopState, dt),
      commands: () => desktopToCommands(desktopState),
      clearAction: () => {
        desktopState.action = false;
      },
      clearJump: () => {},
      showActionButton: false,
    },
    touch: {
      preFrame: () => {},
      step: () => {},
      commands: () => touchToCommands(touchState),
      clearAction: () => {
        touchState.action = false;
      },
      clearJump: () => {
        touchState.jump = false;
      },
      showActionButton: true,
    },
    gamepad: {
      preFrame: () => {},
      step: () => {},
      commands: () => gamepadToCommands(gamepadState),
      clearAction: () => {
        gamepadState.action = false;
      },
      clearJump: () => {
        gamepadState.jump = false;
      },
      showActionButton: false,
    },
  };

  return {
    desktopState,
    touchState,
    gamepadState,
    inputSelector,
    inputBackends,
    inputResetters,
    formatActionHint,
    pollGamepad,
    registerBackend(name, adapter, resetter) {
      inputBackends[name] = adapter;
      if (typeof resetter === 'function') inputResetters[name] = resetter;
    },
    setCallbacks(nextCallbacks = {}) {
      Object.assign(callbacks, nextCallbacks);
    },
    getActiveBackend() {
      return activeBackend;
    },
    getBackend() {
      return inputBackends[activeBackend];
    },
    getControlsSetting() {
      return inputSelector.setting;
    },
    getGamepadStatus() {
      return {
        connected: gamepadState.connected,
        nonStandard: gamepadState.nonStandard,
        id: gamepadState.gamepadId,
        activeIndex: gamepadState.activeIndex,
      };
    },
    getSettings() {
      return {
        controls: inputSelector.setting,
        gamepadDeadzone: clampGamepadDeadzone(state?.settings?.gamepadDeadzone),
        touchSize: getTouchSize(),
        aimAssist: state?.settings?.aimAssist !== false,
        rumble: state?.settings?.rumble !== false,
      };
    },
    applySettings(nextSettings) {
      if (nextSettings?.controls && CONTROLS_MODES.includes(nextSettings.controls)) {
        applyControlsSetting(nextSettings.controls);
      } else {
        syncBackendUi();
      }
    },
    applyControlsSetting,
    setMenuScreen(prevScreen, nextScreen) {
      syncInputForMenuTransition(prevScreen, nextScreen, inputResetters, { document: doc });
    },
    resetAllInputs() {
      for (const reset of Object.values(inputResetters)) {
        if (typeof reset === 'function') reset();
      }
    },
    syncBackendUi,
    onInputActivity,
    setKeybindCaptureActive,
    isKeybindCaptureActive() {
      return keybindCaptureActive;
    },
    getEffectiveKeybindings,
    getDesktopHandle() {
      return desktopHandle;
    },
    getGamepadHandle() {
      return gamepadHandle;
    },
    bindUiLifecycle({ getSim, modals }) {
      modals?.setOnKeybindCaptureChange?.((active) => setKeybindCaptureActive(active));
      Object.assign(callbacks, {
        onGamepadPause() {
          const sim = getSim?.();
          if (state.menu.screen === 'playing') sim?.openPauseMenu?.();
          else if (state.menu.screen === 'paused') sim?.resumeFromPause?.();
        },
        onGamepadDisconnect({ shouldAutoPause }) {
          if (shouldAutoPause) {
            getSim?.()?.openPauseMenu?.();
            modals?.setPauseNotice?.('Controller disconnected — game paused.');
          }
          modals?.syncControlsSettingsUi?.();
        },
        onGamepadMenuNav(nav) {
          applyGamepadMenuNav(doc, state.menu.screen, nav, getSim?.());
        },
        onGamepadStatusChange() {
          modals?.syncControlsSettingsUi?.();
        },
      });
    },
  };
}
