// Input coordinator & backend registry (ADR-0005, ticket #114).
// Owns the keyed inputBackends / inputResetters registries, Desktop + Touch DOM
// bindings, and formatActionHint so #129 (Gamepad) and #130 (key rebinding)
// register cleanly without touching src/game/ or src/render/.
import * as THREE from 'three';
import { normalize, intersectSphereRay } from '../game/sphere.js';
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
  createTouchState,
  handbrakeButtonBackend,
  resetTouchState,
  touchBackend,
  touchToCommands,
} from './touchControls.js';

export const PARKED_CAR_INPUT = Object.freeze({ throttle: 0, steer: 0, handbrake: false });

/**
 * Format a contextual action prompt or button hint for the active Input backend.
 * Single seam for #129 (Gamepad glyphs) and #130 (rebound Desktop key labels).
 * @param {'enterCar' | 'leaveShop' | 'shopChoice' | string} action
 * @param {string} activeBackend
 * @param {{ index?: number, name?: string }} [ctx]
 */
export function formatActionHint(action, activeBackend, ctx = {}) {
  const isDesktop = activeBackend === 'desktop';
  if (action === 'enterCar') {
    return isDesktop ? '[E] Enter' : '';
  }
  if (action === 'leaveShop') {
    return isDesktop ? 'Leave Shop (Esc)' : 'Leave Shop';
  }
  if (action === 'shopChoice') {
    const name = ctx.name ?? '';
    return isDesktop && ctx.index != null ? `[${ctx.index}] ${name}` : name;
  }
  return '';
}

/**
 * Create the input manager wiring Desktop & Touch backends and keyed registries.
 * @param {{
 *   state: ReturnType<import('../game/runState.js').createRunState>,
 *   domElement: HTMLElement,
 *   camera: THREE.Camera,
 *   win?: Window & typeof globalThis,
 *   doc?: Document,
 * }} options
 */
export function createInputManager({
  state,
  domElement,
  camera,
  win = globalThis,
  doc = document,
}) {
  const desktopState = createDesktopState();
  const touchState = createTouchState();
  const inputSelector = createInputSelector({
    initialCoarse: win.matchMedia?.('(pointer: coarse)')?.matches ?? false,
    setting: loadControlsSetting(),
  });
  let activeBackend = resolveActiveBackend(inputSelector);
  const controlsOptionEls = Array.from(doc.querySelectorAll('[data-controls-mode]'));

  /** @type {Record<string, () => void>} */
  const inputResetters = {
    desktop: () => {},
    touch: () => {},
  };

  let desktopHandle = null;
  let touchStickHandle = null;
  let handbrakeHandle = null;
  let aimStickHandle = null;

  function syncBackendUi() {
    activeBackend = resolveActiveBackend(inputSelector);
    doc.body.dataset.inputBackend = activeBackend;
    doc.body.dataset.controlsSetting = inputSelector.setting;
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
    onActivity: () => onInputActivity('desktop'),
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
          aimBaseEl.style.left = `${x - 62}px`;
          aimBaseEl.style.top = `${y - 62}px`;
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
  };

  return {
    desktopState,
    touchState,
    inputSelector,
    inputBackends,
    inputResetters,
    formatActionHint,
    registerBackend(name, adapter, resetter) {
      inputBackends[name] = adapter;
      if (typeof resetter === 'function') inputResetters[name] = resetter;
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
    getSettings() {
      return { controls: inputSelector.setting };
    },
    applySettings(nextSettings) {
      if (nextSettings?.controls && CONTROLS_MODES.includes(nextSettings.controls)) {
        applyControlsSetting(nextSettings.controls);
      }
    },
    applyControlsSetting,
    setMenuScreen(prevScreen, nextScreen) {
      syncInputForMenuTransition(prevScreen, nextScreen, inputResetters, { document: doc });
    },
    syncBackendUi,
    onInputActivity,
    getDesktopHandle() {
      return desktopHandle;
    },
  };
}
