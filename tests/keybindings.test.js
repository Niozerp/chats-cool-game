import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYBINDINGS,
  KEYBIND_ACTIONS,
  RESERVED_KEY_CODES,
  createKeybindingsState,
  enrichKeybindingLabelsFromLayout,
  formatCodeLabel,
  formatControlsHint,
  getPrimaryKeyLabel,
  isReservedKeyCode,
  matchesAction,
  normalizeKeybindings,
  rebindAction,
  resetKeybindings,
  sanitizeKeyLabel,
  serializeKeybindingsForSettings,
} from '../src/input/keybindings.js';
import {
  SETTINGS_STORAGE_KEY,
  createDefaultSettings,
  loadSettings,
  saveSettings,
} from '../src/game/settings.js';
import { importSaveData, serializeSaveExport } from '../src/game/saveData.js';
import { createFoundGunsState, findNearbyFoundGun, formatFoundGunPrompt, resolveFoundGunAction } from '../src/game/foundGuns.js';
import { createShopState } from '../src/game/shop.js';
import { createDesktopState, desktopBackend, desktopToCommands } from '../src/input/desktopControls.js';
import { syncInputForMenuTransition } from '../src/input/input.js';
import { createInputManager, formatActionHint } from '../src/input/inputManager.js';
import { createModals } from '../src/ui/modals.js';
import { createResetConfirmation } from '../src/game/settings.js';
import { createImportConfirmation } from '../src/game/saveData.js';
import { PLANET_RADIUS } from '../src/game/sphere.js';
import { fakeCanvas, fakeDocument, fakeWindow } from './helpers.js';

describe('Keybindings model & layout-aware labels (ticket #130)', () => {
  it('defines all 7 core actions with primary and secondary KeyboardEvent.code slots', () => {
    expect(KEYBIND_ACTIONS.map((a) => a.id)).toEqual([
      'throttle',
      'brake',
      'steerLeft',
      'steerRight',
      'handbrake',
      'action',
      'pause',
    ]);

    const state = createKeybindingsState();
    expect(state.bindings).toEqual({
      throttle: ['KeyW', 'ArrowUp'],
      brake: ['KeyS', 'ArrowDown'],
      steerLeft: ['KeyA', 'ArrowLeft'],
      steerRight: ['KeyD', 'ArrowRight'],
      handbrake: ['Space', null],
      action: ['KeyE', null],
      pause: ['KeyP', null],
    });
    expect(DEFAULT_KEYBINDINGS).toEqual(state.bindings);
    expect(RESERVED_KEY_CODES.has('Escape')).toBe(true);
    expect(RESERVED_KEY_CODES.has('MetaLeft')).toBe(true);
    expect(RESERVED_KEY_CODES.has('MetaRight')).toBe(true);
    expect(RESERVED_KEY_CODES.has('Tab')).toBe(true);
  });

  it('matches physical KeyboardEvent.code regardless of layout and formats static + captured labels', () => {
    const state = createKeybindingsState();
    // Primary and secondary matching
    expect(matchesAction(state, 'throttle', 'KeyW')).toBe(true);
    expect(matchesAction(state, 'throttle', 'ArrowUp')).toBe(true);
    expect(matchesAction(state, 'throttle', 'KeyS')).toBe(false);
    expect(matchesAction(state, 'handbrake', 'Space')).toBe(true);
    expect(matchesAction(state, 'action', 'KeyE')).toBe(true);
    expect(matchesAction(state, 'pause', 'KeyP')).toBe(true);

    // Static fallback labels
    expect(formatCodeLabel('KeyW')).toBe('W');
    expect(formatCodeLabel('Digit1')).toBe('1');
    expect(formatCodeLabel('Space')).toBe('Space');
    expect(formatCodeLabel('ArrowUp')).toBe('↑');
    expect(formatCodeLabel('ArrowDown')).toBe('↓');
    expect(formatCodeLabel('ArrowLeft')).toBe('←');
    expect(formatCodeLabel('ArrowRight')).toBe('→');
    expect(formatCodeLabel('ShiftLeft')).toBe('L-Shift');
    expect(formatCodeLabel('ShiftRight')).toBe('R-Shift');
    expect(formatCodeLabel('ControlLeft')).toBe('L-Ctrl');
    expect(formatCodeLabel('AltLeft')).toBe('L-Alt');
    expect(formatCodeLabel('Backspace')).toBe('Bksp');
    expect(formatCodeLabel(null)).toBe('');

    // Captured event.key sanitization (AZERTY / Dvorak / QWERTZ)
    expect(sanitizeKeyLabel('z', 'KeyW')).toBe('Z');
    expect(sanitizeKeyLabel(',', 'KeyW')).toBe(',');
    expect(sanitizeKeyLabel(' ', 'Space')).toBe('Space');
    expect(sanitizeKeyLabel('Shift', 'ShiftLeft')).toBe('L-Shift');
    expect(sanitizeKeyLabel('Unidentified', 'KeyQ')).toBe('Q');

    // Custom captured label overrides static fallback
    const azerty = createKeybindingsState({
      labels: { KeyW: 'Z', KeyA: 'Q' },
    });
    expect(getPrimaryKeyLabel(azerty, 'throttle')).toBe('Z');
    expect(getPrimaryKeyLabel(azerty, 'steerLeft')).toBe('Q');
    expect(getPrimaryKeyLabel(azerty, 'brake')).toBe('S');
  });

  it('progressively enriches default labels from navigator.keyboard.getLayoutMap without overwriting user labels', async () => {
    const state = createKeybindingsState({
      labels: { KeyW: 'CustomW' },
    });
    const fakeNav = {
      keyboard: {
        async getLayoutMap() {
          return new Map([
            ['KeyW', 'z'],
            ['KeyA', 'q'],
            ['KeyE', 'e'],
          ]);
        },
      },
    };

    const res = await enrichKeybindingLabelsFromLayout(state, fakeNav);
    expect(res.updated).toBe(true);
    // Preserves existing captured label for KeyW
    expect(res.state.labels.KeyW).toBe('CustomW');
    // Enriches KeyA with AZERTY 'Q'
    expect(res.state.labels.KeyA).toBe('Q');
    // Does not crash when navigator.keyboard is missing (Firefox / Safari)
    const noKeyboard = await enrichKeybindingLabelsFromLayout(state, {});
    expect(noKeyboard.updated).toBe(false);
  });
});

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    has: (k) => map.has(k),
  };
}

describe('Rebinding, conflict auto-swap, reserved keys, persistence & Reset Defaults (ticket #130)', () => {
  it('rejects reserved keys (Escape, MetaLeft/MetaRight, Tab) without mutating bindings', () => {
    const kb = createKeybindingsState();
    for (const code of ['Escape', 'MetaLeft', 'MetaRight', 'Tab', 'ContextMenu']) {
      expect(isReservedKeyCode(code)).toBe(true);
      const res = rebindAction(kb, 'action', 0, code, code);
      expect(res.ok).toBe(false);
      expect(res.reason).toBe('reserved');
      expect(res.notice).toContain('reserved');
      expect(res.state.bindings.action).toEqual(['KeyE', null]);
    }
  });

  it('captures event.key display labels on rebind and supports secondary slots', () => {
    let kb = createKeybindingsState();
    // Rebind throttle primary on AZERTY (physical KeyW prints 'z')
    const r1 = rebindAction(kb, 'throttle', 0, 'KeyW', 'z');
    expect(r1.ok).toBe(true);
    expect(r1.swapped).toBe(false);
    kb = r1.state;
    expect(getPrimaryKeyLabel(kb, 'throttle')).toBe('Z');

    // Rebind action primary to KeyF and secondary to KeyG
    const r2 = rebindAction(kb, 'action', 0, 'KeyF', 'f');
    expect(r2.ok).toBe(true);
    expect(r2.swapped).toBe(false);
    kb = r2.state;
    const r3 = rebindAction(kb, 'action', 1, 'KeyG', 'g');
    expect(r3.ok).toBe(true);
    kb = r3.state;
    expect(kb.bindings.action).toEqual(['KeyF', 'KeyG']);
    expect(matchesAction(kb, 'action', 'KeyF')).toBe(true);
    expect(matchesAction(kb, 'action', 'KeyG')).toBe(true);
    expect(matchesAction(kb, 'action', 'KeyE')).toBe(false);
    expect(getPrimaryKeyLabel(kb, 'action')).toBe('F');
  });

  it('auto-swaps conflicting slots with a human-readable notice and promotes secondary if primary empties', () => {
    const kb = createKeybindingsState();

    // Primary-to-primary swap: bind handbrake primary to KeyE (currently action primary)
    const swap1 = rebindAction(kb, 'handbrake', 0, 'KeyE', 'e');
    expect(swap1.ok).toBe(true);
    expect(swap1.swapped).toBe(true);
    expect(swap1.swappedWith).toBe('action');
    expect(swap1.notice).toContain('[E]');
    expect(swap1.notice).toContain('Enter / Exit / Swap');
    expect(swap1.state.bindings.handbrake).toEqual(['KeyE', null]);
    expect(swap1.state.bindings.action).toEqual(['Space', null]);

    // Empty secondary slot steals throttle primary -> throttle promotes ArrowUp to primary!
    const swap2 = rebindAction(swap1.state, 'handbrake', 1, 'KeyW', 'z');
    expect(swap2.ok).toBe(true);
    expect(swap2.swapped).toBe(true);
    expect(swap2.swappedWith).toBe('throttle');
    expect(swap2.notice).toContain('[Z]');
    expect(swap2.notice).toContain('Throttle');
    expect(swap2.state.bindings.handbrake).toEqual(['KeyE', 'KeyW']);
    expect(swap2.state.bindings.throttle).toEqual(['ArrowUp', null]);
    expect(getPrimaryKeyLabel(swap2.state, 'throttle')).toBe('↑');

    // Same action/slot is a clean no-op
    const noop = rebindAction(swap2.state, 'handbrake', 0, 'KeyE', 'e');
    expect(noop.ok).toBe(true);
    expect(noop.swapped).toBe(false);
  });

  it('persists custom bindings and captured labels inside orbit_eats_settings_v2 and round-trips Save Export/Import', () => {
    const storage = makeMemoryStorage();
    let kb = createKeybindingsState();
    kb = rebindAction(kb, 'throttle', 0, 'KeyI', 'i').state;
    kb = rebindAction(kb, 'steerLeft', 0, 'KeyA', 'q').state; // AZERTY label on default code
    kb = rebindAction(kb, 'action', 0, 'KeyF', 'f').state;
    kb = rebindAction(kb, 'pause', 0, 'KeyO', 'o').state;
    kb = rebindAction(kb, 'handbrake', 1, 'ShiftLeft', 'Shift').state;

    const settings = {
      ...createDefaultSettings(),
      keybindings: serializeKeybindingsForSettings(kb),
    };
    expect(saveSettings(settings, storage)).toBe(true);

    // Verify stored under orbit_eats_settings_v2 and reloads identically
    const rawStored = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY));
    expect(rawStored.schemaVersion).toBe(2);
    const reloaded = normalizeKeybindings(loadSettings(storage).keybindings);
    expect(reloaded.bindings.throttle).toEqual(['KeyI', 'ArrowUp']);
    expect(reloaded.bindings.steerLeft).toEqual(['KeyA', 'ArrowLeft']);
    expect(reloaded.bindings.action).toEqual(['KeyF', null]);
    expect(reloaded.bindings.pause).toEqual(['KeyO', null]);
    expect(reloaded.bindings.handbrake).toEqual(['Space', 'ShiftLeft']);
    expect(getPrimaryKeyLabel(reloaded, 'steerLeft')).toBe('Q');
    expect(getPrimaryKeyLabel(reloaded, 'action')).toBe('F');

    // Round-trip through Export/Import save validation (saveData.js)
    const exported = serializeSaveExport(storage);
    const dstStorage = makeMemoryStorage();
    const imported = importSaveData(exported, dstStorage);
    expect(imported.ok).toBe(true);
    const importedKb = normalizeKeybindings(loadSettings(dstStorage).keybindings);
    expect(importedKb.bindings).toEqual(reloaded.bindings);
    expect(getPrimaryKeyLabel(importedKb, 'steerLeft')).toBe('Q');
    expect(getPrimaryKeyLabel(importedKb, 'action')).toBe('F');

    // Reset Defaults restores all 7 actions and clears custom labels to compact {} storage
    const reset = resetKeybindings();
    expect(reset.bindings).toEqual(DEFAULT_KEYBINDINGS);
    expect(reset.labels).toEqual({});
    expect(serializeKeybindingsForSettings(reset)).toEqual({});
  });
});

describe('desktopBackend dynamic keybindings, preventDefault & modal held-key preservation (ticket #130)', () => {
  it('drives throttle/brake/steer/handbrake/action/pause from rebound KeyboardEvent.code bindings and updates preventDefault dynamically', () => {
    let kb = createKeybindingsState();
    kb = rebindAction(kb, 'throttle', 0, 'KeyI', 'i').state;
    kb = rebindAction(kb, 'brake', 0, 'KeyK', 'k').state;
    kb = rebindAction(kb, 'steerLeft', 0, 'KeyJ', 'j').state;
    kb = rebindAction(kb, 'steerRight', 0, 'KeyL', 'l').state;
    kb = rebindAction(kb, 'handbrake', 0, 'PageDown', 'PageDown').state;
    kb = rebindAction(kb, 'action', 0, 'KeyF', 'f').state;
    kb = rebindAction(kb, 'pause', 0, 'KeyO', 'o').state;

    const state = createDesktopState();
    const win = fakeWindow();
    const doc = fakeDocument();
    let playing = true;
    let pauses = 0;
    let capturing = false;

    const handle = desktopBackend(state, fakeCanvas(), win, {
      document: doc,
      isPlaying: () => playing,
      getKeybindings: () => kb,
      isCapturingKeybind: () => capturing,
      onPause: () => {
        pauses++;
      },
    });

    // Old default KeyW / Space no longer drive or preventDefault
    let prevented = 0;
    win.fire('keydown', { code: 'KeyW', preventDefault: () => { prevented++; } });
    win.fire('keydown', { code: 'Space', preventDefault: () => { prevented++; } });
    expect(state.throttle).toBe(0);
    expect(state.handbrake).toBe(false);
    expect(prevented).toBe(0);
    win.fire('keyup', { code: 'KeyW' });
    win.fire('keyup', { code: 'Space' });

    // Rebound KeyI, KeyL drive (letters do not preventDefault); rebound PageDown calls preventDefault while playing
    win.fire('keydown', { code: 'KeyI', key: 'i', preventDefault: () => { prevented++; } });
    win.fire('keydown', { code: 'KeyL', key: 'l', preventDefault: () => { prevented++; } });
    win.fire('keydown', { code: 'PageDown', key: 'PageDown', preventDefault: () => { prevented++; } });
    expect(state.throttle).toBe(1);
    expect(state.steerTarget).toBe(1);
    expect(state.handbrake).toBe(true);
    expect(prevented).toBe(1);
    expect(handle.hasHeldDrivingKeys()).toBe(true);

    // Rebound action (KeyF) triggers one-shot and ignores repeat
    win.fire('keydown', { code: 'KeyF', repeat: false });
    expect(state.action).toBe(true);
    state.action = false;
    win.fire('keydown', { code: 'KeyF', repeat: true });
    expect(state.action).toBe(false);

    // Rebound pause (KeyO) triggers onPause once and ignores repeat
    win.fire('keydown', { code: 'KeyO', repeat: false });
    win.fire('keydown', { code: 'KeyO', repeat: true });
    expect(pauses).toBe(1);

    // Releasing keys clears driving state
    win.fire('keyup', { code: 'KeyI' });
    win.fire('keyup', { code: 'KeyL' });
    win.fire('keyup', { code: 'PageDown' });
    expect(handle.hasHeldDrivingKeys()).toBe(false);

    // Idle browser shortcut chord on rebound KeyI stays ignored (no preventDefault, no throttle)
    let shortcutPrevented = 0;
    win.fire('keydown', { code: 'KeyI', metaKey: true, preventDefault: () => { shortcutPrevented++; } });
    expect(state.throttle).toBe(0);
    expect(shortcutPrevented).toBe(0);

    // While capturing a keybind, desktopBackend ignores keydown completely
    capturing = true;
    win.fire('keydown', { code: 'KeyI', preventDefault: () => { prevented++; } });
    expect(state.throttle).toBe(0);
    expect(handle.getHeldKeys()).not.toContain('KeyI');
    capturing = false;

    // When not playing (e.g. typing in Settings textarea), preventDefault is NOT called
    playing = false;
    let menuPrevented = 0;
    win.fire('keydown', { code: 'PageDown', preventDefault: () => { menuPrevented++; } });
    expect(menuPrevented).toBe(0);
    win.fire('keyup', { code: 'PageDown' });

    handle.dispose();
  });

  it('preserves physically held rebound keys across modal suspend/resume and palm-touch guard', () => {
    let kb = createKeybindingsState();
    kb = rebindAction(kb, 'throttle', 0, 'KeyI', 'i').state;
    kb = rebindAction(kb, 'steerRight', 0, 'KeyL', 'l').state;

    const state = createDesktopState();
    const win = fakeWindow();
    const doc = fakeDocument();
    let screen = 'playing';
    const handle = desktopBackend(state, fakeCanvas(), win, {
      document: doc,
      isPlaying: () => screen === 'playing',
      getKeybindings: () => kb,
    });
    const resetters = {
      desktop: () => handle.reset(),
      desktopSuspend: () => handle.suspend(),
      desktopResume: () => handle.resume(),
    };

    win.fire('keydown', { code: 'KeyI' });
    win.fire('keydown', { code: 'KeyL' });
    expect(state.throttle).toBe(1);
    expect(state.steerTarget).toBe(1);
    expect(handle.hasHeldDrivingKeys()).toBe(true);

    // Open modal -> driving outputs suspend, held keys stay tracked
    screen = 'shop';
    syncInputForMenuTransition('playing', 'shop', resetters, { document: doc });
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(handle.getHeldKeys()).toEqual(expect.arrayContaining(['KeyI', 'KeyL']));
    expect(handle.hasHeldDrivingKeys()).toBe(true);

    // Close modal -> rebound held keys resume immediately without re-pressing
    screen = 'playing';
    syncInputForMenuTransition('shop', 'playing', resetters, { document: doc });
    expect(desktopToCommands(state).drive.throttle).toBe(1);
    expect(state.steerTarget).toBe(1);

    handle.dispose();
  });
});

describe('Backend-aware action hints and Found Gun / HUD prompts (ticket #130)', () => {
  it('reflects rebound Desktop keys, AZERTY labels, Gamepad glyphs, and Touch suppression across formatActionHint & formatControlsHint', () => {
    let kb = createKeybindingsState();
    kb = rebindAction(kb, 'throttle', 0, 'KeyW', 'z').state;
    kb = rebindAction(kb, 'steerLeft', 0, 'KeyA', 'q').state;
    kb = rebindAction(kb, 'handbrake', 0, 'ShiftLeft', 'Shift').state;
    kb = rebindAction(kb, 'action', 0, 'KeyF', 'f').state;
    kb = rebindAction(kb, 'pause', 0, 'KeyO', 'o').state;
    const serialized = serializeKeybindingsForSettings(kb);

    // Desktop with rebound keys & AZERTY labels
    expect(formatActionHint('enterCar', 'desktop', { keybindings: serialized })).toBe('[F] Enter');
    expect(formatActionHint('swapGun', 'desktop', { keybindings: serialized })).toBe('[F] Swap');
    expect(formatActionHint('handbrake', 'desktop', { keybindings: serialized })).toBe('[L-Shift]');
    expect(formatActionHint('pause', 'desktop', { keybindings: serialized })).toBe('[O/Esc]');
    expect(formatActionHint('leaveShop', 'desktop', { keybindings: serialized })).toBe('Leave Shop (Esc)');
    expect(formatActionHint('shopChoice', 'desktop', { index: 1, name: 'Pulse Rifle' })).toBe('[1] Pulse Rifle');

    const desktopHint = formatControlsHint('desktop', serialized);
    expect(desktopHint).toContain('ZQSD');
    expect(desktopHint).toContain('L-Shift');
    expect(desktopHint).toContain('F Enter/Exit/Swap');
    expect(desktopHint).toContain('O/Esc Pause');
    expect(formatActionHint('controlsHint', 'desktop', { keybindings: serialized })).toBe(desktopHint);

    // Gamepad glyphs
    expect(formatActionHint('enterCar', 'gamepad', { keybindings: serialized })).toBe('[X] Enter');
    expect(formatActionHint('swapGun', 'gamepad', { keybindings: serialized })).toBe('[X] Swap');
    expect(formatActionHint('handbrake', 'gamepad')).toBe('[LB]');
    expect(formatActionHint('pause', 'gamepad')).toBe('[Start]');
    expect(formatActionHint('leaveShop', 'gamepad')).toBe('Leave Shop (B)');
    expect(formatControlsHint('gamepad', serialized)).toContain('RT/LT');
    expect(formatControlsHint('gamepad', serialized)).toContain('Start Pause');

    // Touch suppresses keyboard/gamepad tags where Touch uses on-screen buttons
    expect(formatActionHint('enterCar', 'touch', { keybindings: serialized })).toBe('');
    expect(formatActionHint('swapGun', 'touch', { keybindings: serialized })).toBe('');
    expect(formatActionHint('handbrake', 'touch')).toBe('DRIFT');
    expect(formatActionHint('action', 'touch')).toBe('ACTION');
    expect(formatActionHint('leaveShop', 'touch')).toBe('Leave Shop');
    expect(formatControlsHint('touch', serialized)).toBe('');
  });

  it('formats Found Gun prompts with custom Desktop action key, Gamepad [X], and Touch clean text', () => {
    const shopState = createShopState(42);
    const spots = createFoundGunsState([
      { id: 'fg-0', gunId: 'sniper', initialGunId: 'sniper', pos: { x: 0, y: 1, z: 0 } },
    ]);
    const nearby = findNearbyFoundGun(spots, { driving: false, player: { pos: { x: 0, y: 1, z: 0 } } });

    // Default Desktop keeps [E] Swap for backward compatibility
    expect(formatFoundGunPrompt(nearby, shopState, { backend: 'desktop' }).text).toContain('[E] Swap');
    // Custom rebound Desktop action label [F] Swap
    expect(formatFoundGunPrompt(nearby, shopState, { backend: 'desktop', actionLabel: 'F' }).text).toContain('[F] Swap');
    // resolveFoundGunAction forwards actionLabel cleanly
    const decision = resolveFoundGunAction({
      driving: false,
      nearbyFoundGun: nearby,
      shopState,
      backend: 'desktop',
      actionLabel: 'F',
    });
    expect(decision.prompt.text).toContain('[F] Swap');
    // Gamepad & Touch
    expect(formatFoundGunPrompt(nearby, shopState, { backend: 'gamepad', actionLabel: 'F' }).text).toContain('[X] Swap');
    expect(formatFoundGunPrompt(nearby, shopState, { backend: 'touch', actionLabel: 'F' }).text).not.toContain('Swap');
  });
});

function makeFakeControlsDom() {
  const elements = new Map();
  function createEl(tagName, id = null, dataset = {}) {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const el = {
      ...fakeWindow(),
      tagName: tagName.toUpperCase(),
      id: id ?? '',
      className: '',
      dataset: { ...dataset },
      textContent: '',
      value: '',
      type: '',
      hidden: false,
      disabled: false,
      style: {},
      children,
      classList: {
        toggle: (cls, force) => {
          if (force === undefined) {
            if (classes.has(cls)) classes.delete(cls);
            else classes.add(cls);
          } else if (force) classes.add(cls);
          else classes.delete(cls);
        },
        add: (cls) => classes.add(cls),
        remove: (cls) => classes.delete(cls),
        contains: (cls) => classes.has(cls),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild(child) {
        children.push(child);
        return child;
      },
      querySelectorAll(sel) {
        const out = [];
        const visit = (node) => {
          for (const c of node.children ?? []) {
            if (sel === '[data-keybind-action]' && c.dataset?.keybindAction) out.push(c);
            visit(c);
          }
        };
        visit(this);
        return out;
      },
      click() {
        this.fire('click', { preventDefault() {}, stopPropagation() {} });
      },
      blur() {},
      focus() {},
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => '',
      set: () => {
        children.length = 0;
      },
    });
    if (id) elements.set(id, el);
    return el;
  }

  const controlButtons = ['auto', 'touch', 'desktop', 'gamepad'].map((mode) =>
    createEl('button', `ctrl-${mode}`, { controlsMode: mode }),
  );
  createEl('div', 'controls-hint');
  createEl('div', 'settings-screen');
  createEl('div', 'pause-screen');
  createEl('div', 'keybindings-list');
  const noticeEl = createEl('div', 'keybind-notice');
  noticeEl.hidden = true;
  noticeEl.setAttribute('aria-live', 'polite');
  createEl('button', 'setting-reset-keys');

  const doc = {
    ...fakeDocument(),
    body: { dataset: {} },
    createElement: (tag) => createEl(tag),
    getElementById: (id) => elements.get(id) ?? null,
    querySelectorAll: (sel) => {
      if (sel === '[data-controls-mode]') return controlButtons;
      if (sel === '[data-touch-size]') return [];
      return [];
    },
  };
  return { doc, elements };
}

describe('Keybind capture UI, inputManager lifecycle & modals integration (ticket #130)', () => {
  it('renders 7 actions, suspends gameplay keys during capture, cancels on Esc without closing Settings, swaps conflicts with aria-live notice, and resets defaults', () => {
    const { doc, elements } = makeFakeControlsDom();
    const win = fakeWindow();
    win.navigator = { getGamepads: () => [] };
    const storage = makeMemoryStorage();

    const state = {
      menu: { screen: 'settings' },
      settings: createDefaultSettings(),
      resetConfirm: createResetConfirmation(),
      importConfirm: createImportConfirmation(),
      driving: true,
      activeCar: { pos: { x: 0, y: 1, z: 0 } },
      player: { pos: { x: 0, y: 1, z: 0 } },
      planet: { radius: PLANET_RADIUS, terrain: null },
    };

    const events = [];
    const simActions = {
      openPauseMenu: () => {
        events.push('openPause');
        state.menu.screen = 'paused';
      },
      resumeFromPause: () => {
        events.push('resumePause');
        state.menu.screen = 'playing';
      },
      closeSettingsMenu: () => {
        events.push('closeSettings');
        state.menu.screen = 'paused';
      },
    };

    const inputManager = createInputManager({
      state,
      domElement: fakeCanvas(),
      camera: null,
      win,
      doc,
    });
    const modals = createModals({
      state,
      getActions: () => simActions,
      getActiveBackend: () => inputManager.getActiveBackend(),
      getGamepadStatus: () => inputManager.getGamepadStatus(),
      onControlsSettingsChange: () => inputManager.applySettings(state.settings),
      sfx: { setMuted() {} },
      storage,
      doc,
      win,
    });
    inputManager.bindUiLifecycle({ getSim: () => simActions, modals });

    const listEl = elements.get('keybindings-list');
    const noticeEl = elements.get('keybind-notice');
    const resetBtn = elements.get('setting-reset-keys');
    const hintEl = elements.get('controls-hint');

    const getSlotBtn = (action, slot) =>
      listEl
        .querySelectorAll('[data-keybind-action]')
        .find((b) => b.dataset.keybindAction === action && Number(b.dataset.keybindSlot) === slot);

    // All 7 actions x 2 slots = 14 buttons rendered
    expect(listEl.querySelectorAll('[data-keybind-action]')).toHaveLength(14);
    expect(getSlotBtn('action', 0).textContent).toBe('E');
    expect(getSlotBtn('action', 1).textContent).toBe('—');
    expect(getSlotBtn('pause', 0).textContent).toBe('P');
    expect(hintEl.textContent).toContain('WASD Drive/Walk');
    expect(hintEl.textContent).toContain('E Enter/Exit/Swap');

    // 1) Arm capture on Action primary -> suspends gameplay keys; Esc cancels capture WITHOUT closing Settings
    getSlotBtn('action', 0).click();
    expect(inputManager.isKeybindCaptureActive()).toBe(true);
    expect(getSlotBtn('action', 0).textContent).toContain('Press a key');

    let escPrevented = false;
    win.fire('keydown', {
      code: 'Escape',
      key: 'Escape',
      preventDefault: () => {
        escPrevented = true;
      },
      stopPropagation: () => {},
    });
    expect(escPrevented).toBe(true);
    expect(inputManager.isKeybindCaptureActive()).toBe(false);
    expect(events).not.toContain('closeSettings');
    expect(state.menu.screen).toBe('settings');
    expect(getSlotBtn('action', 0).textContent).toBe('E');

    // 2) Reserved key (Tab) is rejected with notice and does not overwrite binding
    getSlotBtn('action', 0).click();
    win.fire('keydown', { code: 'Tab', key: 'Tab', preventDefault() {}, stopPropagation() {} });
    expect(inputManager.isKeybindCaptureActive()).toBe(false);
    expect(noticeEl.hidden).toBe(false);
    expect(noticeEl.textContent).toContain('reserved');
    expect(getSlotBtn('action', 0).textContent).toBe('E');

    // 3) Conflict auto-swap: bind Handbrake primary (Space) to KeyE -> swaps with Action and updates #controls-hint + storage
    getSlotBtn('handbrake', 0).click();
    win.fire('keydown', { code: 'KeyE', key: 'e', preventDefault() {}, stopPropagation() {} });
    expect(noticeEl.hidden).toBe(false);
    expect(noticeEl.textContent).toContain('Swapped [E] with Enter / Exit / Swap');
    expect(getSlotBtn('handbrake', 0).textContent).toBe('E');
    expect(getSlotBtn('action', 0).textContent).toBe('Space');
    expect(hintEl.textContent).toContain('E Handbrake');
    expect(hintEl.textContent).toContain('Space Enter/Exit/Swap');
    // Persisted in orbit_eats_settings_v2
    expect(normalizeKeybindings(loadSettings(storage).keybindings).bindings.handbrake).toEqual(['KeyE', null]);

    // 4) Rebind Pause to KeyO, verify KeyO pauses in playing and resumes in paused, while Esc always stays a fallback
    getSlotBtn('pause', 0).click();
    win.fire('keydown', { code: 'KeyO', key: 'o', preventDefault() {}, stopPropagation() {} });
    expect(hintEl.textContent).toContain('O/Esc Pause');

    state.menu.screen = 'playing';
    win.fire('keydown', { code: 'KeyO', key: 'o', repeat: false, preventDefault() {} });
    expect(events).toContain('openPause');
    expect(state.menu.screen).toBe('paused');

    win.fire('keydown', { code: 'KeyO', key: 'o', repeat: false, preventDefault() {} });
    expect(events).toContain('resumePause');
    expect(state.menu.screen).toBe('playing');

    // Escape still pauses as unremovable fallback
    win.fire('keydown', { code: 'Escape', key: 'Escape', repeat: false, preventDefault() {} });
    expect(state.menu.screen).toBe('paused');

    // 5) Reset Defaults restores all 7 actions + updates #controls-hint + persists
    state.menu.screen = 'settings';
    resetBtn.click();
    expect(getSlotBtn('handbrake', 0).textContent).toBe('Space');
    expect(getSlotBtn('action', 0).textContent).toBe('E');
    expect(getSlotBtn('pause', 0).textContent).toBe('P');
    expect(hintEl.textContent).toContain('WASD Drive/Walk');
    expect(hintEl.textContent).toContain('Space Handbrake');
    expect(noticeEl.textContent).toContain('reset');
    expect(loadSettings(storage).keybindings).toEqual({});
  });

  it('exposes keybindings UI contract and dynamic controls-hint in index.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('id="keybindings-list"');
    expect(html).toContain('id="keybind-notice"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('id="setting-reset-keys"');
    expect(html).toContain('<div id="controls-hint"></div>');
    expect(html).not.toContain('WASD Drive/Walk');
  });
});
