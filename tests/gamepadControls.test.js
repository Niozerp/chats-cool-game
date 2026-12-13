import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GAMEPAD_AIM_FIRE_DEADZONE,
  GAMEPAD_DEFAULT_DEADZONE,
  GAMEPAD_HOTSWAP_THRESHOLD,
  GAMEPAD_MAX_DEADZONE,
  GAMEPAD_MIN_DEADZONE,
  applyRadialDeadzone,
  clampGamepadDeadzone,
  createGamepadState,
  gamepadBackend,
  gamepadToCommands,
  pollGamepadState,
  resetGamepadState,
} from '../src/input/gamepadControls.js';
import { formatFoundGunPrompt } from '../src/game/foundGuns.js';
import { createFeedbackRouter } from '../src/game/simulation.js';
import { createDefaultSettings } from '../src/game/settings.js';
import { PLANET_RADIUS, moveOnSphere } from '../src/game/sphere.js';
import { resolveGunAim, resolveGunAimOnSphere } from '../src/input/aim.js';
import { applyGamepadMenuNav, createInputManager } from '../src/input/inputManager.js';
import {
  RUMBLE_PRESETS,
  createRumbleFeedbackSubscriber,
  triggerRumble,
} from '../src/input/rumble.js';
import { fakeCanvas, fakeDocument, fakeTouchEl, fakeWindow } from './helpers.js';

function makeButton(pressed = false, value = pressed ? 1 : 0) {
  return { pressed, value };
}

function makeGamepad({
  index = 0,
  id = 'Standard Xbox Wireless Controller',
  mapping = 'standard',
  connected = true,
  axes = [0, 0, 0, 0],
  buttons = {},
  buttonCount = 16,
  vibrationActuator = null,
} = {}) {
  const btns = Array.from({ length: buttonCount }, () => makeButton(false, 0));
  for (const [idxStr, spec] of Object.entries(buttons)) {
    const idx = Number(idxStr);
    if (typeof spec === 'number') {
      btns[idx] = { pressed: spec > 0.5, value: spec };
    } else if (typeof spec === 'boolean') {
      btns[idx] = makeButton(spec, spec ? 1 : 0);
    } else {
      btns[idx] = spec;
    }
  }
  return {
    index,
    id,
    mapping,
    connected,
    axes,
    buttons: btns,
    vibrationActuator,
    timestamp: 0,
  };
}

describe('Gamepad radial deadzone (ticket #129)', () => {
  it('clamps deadzone setting between 10% and 35% with 15% default', () => {
    expect(GAMEPAD_DEFAULT_DEADZONE).toBe(0.15);
    expect(GAMEPAD_MIN_DEADZONE).toBe(0.1);
    expect(GAMEPAD_MAX_DEADZONE).toBe(0.35);
    expect(clampGamepadDeadzone(0.02)).toBe(0.1);
    expect(clampGamepadDeadzone(0.15)).toBe(0.15);
    expect(clampGamepadDeadzone(0.35)).toBe(0.35);
    expect(clampGamepadDeadzone(0.75)).toBe(0.35);
    expect(clampGamepadDeadzone(Number.NaN)).toBe(0.15);
  });

  it('applies radial (not axial) scaled deadzone smoothly from 0', () => {
    // Inside 15% circle -> exact zero
    expect(applyRadialDeadzone(0.1, 0.1, 0.15)).toEqual({ x: 0, y: 0, mag: 0 });
    // Diagonal vector (0.12, 0.12) has radial mag ~0.1697 > 0.15 -> non-zero (proves radial, not axial)
    const diag = applyRadialDeadzone(0.12, 0.12, 0.15);
    expect(diag.mag).toBeGreaterThan(0);
    expect(diag.x).toBeGreaterThan(0);
    expect(diag.y).toBeGreaterThan(0);
    // Larger configurable deadzone (35%) suppresses 0.30 deflection
    expect(applyRadialDeadzone(0.3, 0, 0.35)).toEqual({ x: 0, y: 0, mag: 0 });
    // Full deflection clamps to magnitude 1
    const full = applyRadialDeadzone(1, 0, 0.15);
    expect(full.x).toBeCloseTo(1, 5);
    expect(full.y).toBeCloseTo(0, 5);
    expect(full.mag).toBeCloseTo(1, 5);
  });
});

describe('Gamepad standard layout, sparse polling, and edge detection (ticket #129)', () => {
  it('maps arcade trigger driving, On-foot movement, 360 aim/auto-fire, and edge-triggered buttons', () => {
    const state = createGamepadState();
    // Sparse array with leading null slots
    const gp = makeGamepad({
      index: 2,
      axes: [0.6, -0.8, 0.5, 0], // left stick right+up, right stick right (mag 0.5 >= 0.25)
      buttons: {
        0: true, // A: handbrake (driving) + jump edge (on foot)
        2: true, // X: action edge
        6: 0.2, // LT brake
        7: 0.9, // RT throttle
        9: true, // Start: pause edge
      },
    });

    const res = pollGamepadState(state, [null, undefined, gp, null], { deadzone: 0.15 });
    expect(res.active).toBe(true);
    expect(res.pausePressed).toBe(true);
    expect(state.activeIndex).toBe(2);
    expect(state.nonStandard).toBe(false);

    const cmd = gamepadToCommands(state);
    expect(cmd.drive.steer).toBeGreaterThan(0);
    expect(cmd.drive.throttle).toBeGreaterThan(0.5);
    expect(cmd.drive.handbrake).toBe(true);
    expect(cmd.walk.moveX).toBeGreaterThan(0);
    expect(cmd.walk.moveZ).toBeGreaterThan(0); // -axes[1] = forward
    expect(cmd.aimPoint).toBeNull();
    expect(cmd.aimActive).toBe(true);
    expect(cmd.aimYaw).toBeCloseTo(Math.PI / 2, 4); // right = +PI/2 matching aimStick.js
    expect(cmd.fire).toBe(true);
    expect(cmd.action).toBe(true);
    expect(cmd.jump).toBe(true);

    // Holding the same buttons on frame 2 must NOT re-fire rising edges (explicit prevButtons, ignoring timestamp=0)
    state.action = false;
    state.jump = false;
    const res2 = pollGamepadState(state, [null, undefined, gp, null], { deadzone: 0.15 });
    expect(res2.pausePressed).toBe(false);
    const cmd2 = gamepadToCommands(state);
    expect(cmd2.action).toBe(false);
    expect(cmd2.jump).toBe(false);
    expect(cmd2.drive.handbrake).toBe(true); // held state remains true
  });

  it('aims without auto-firing between deadzone and 0.25, and supports LB handbrake, RB fire, and Y action', () => {
    const state = createGamepadState();
    const gp = makeGamepad({
      axes: [0, 0, 0, -0.2], // right stick up at 0.20 (above 0.15 dz, below 0.25 fire)
      buttons: { 4: true, 3: true }, // LB handbrake, Y action
    });
    pollGamepadState(state, [gp], { deadzone: 0.15 });
    const cmd = gamepadToCommands(state);
    expect(cmd.aimActive).toBe(true);
    expect(cmd.aimYaw).toBeCloseTo(0, 4);
    expect(cmd.fire).toBe(false);
    expect(cmd.drive.handbrake).toBe(true);
    expect(cmd.action).toBe(true);

    // Pressing RB (button 5) fires even below 0.25 right-stick deflection
    const gpRb = makeGamepad({
      axes: [0, 0, 0, -0.2],
      buttons: { 5: true },
    });
    pollGamepadState(state, [gpRb], { deadzone: 0.15 });
    expect(gamepadToCommands(state).fire).toBe(true);
  });

  it('emits edge-triggered D-pad, Left Stick, A confirm, and B cancel menu navigation', () => {
    const state = createGamepadState();
    const gpDown = makeGamepad({ buttons: { 13: true, 0: true } }); // D-pad down + A
    const r1 = pollGamepadState(state, [gpDown]);
    expect(r1.menuNav).toEqual({ dx: 0, dy: 1, confirm: true, cancel: false });

    // Still held -> debounced to neutral
    const r2 = pollGamepadState(state, [gpDown]);
    expect(r2.menuNav).toEqual({ dx: 0, dy: 0, confirm: false, cancel: false });

    // Release then press Left Stick left + B cancel
    pollGamepadState(state, [makeGamepad()]);
    const r3 = pollGamepadState(state, [makeGamepad({ axes: [-0.8, 0, 0, 0], buttons: { 1: true } })]);
    expect(r3.menuNav).toEqual({ dx: -1, dy: 0, confirm: false, cancel: true });
  });
});

describe('Gamepad hot-swap 0.25 gate, non-standard fallback, and disconnect (ticket #129)', () => {
  it('enforces the 0.25 analog hot-swap activity gate so stick drift never steals focus', () => {
    expect(GAMEPAD_HOTSWAP_THRESHOLD).toBe(0.25);
    expect(GAMEPAD_AIM_FIRE_DEADZONE).toBe(0.25);
    const state = createGamepadState();
    // 0.20 left stick drift & 0.20 trigger noise -> inactive
    const drift = makeGamepad({ axes: [0.2, 0, -0.18, 0.1], buttons: { 7: 0.2 } });
    expect(pollGamepadState(state, [drift], { deadzone: 0.15 }).active).toBe(false);

    // 0.30 stick deflection -> active
    const deliberate = makeGamepad({ axes: [0.3, 0, 0, 0] });
    expect(pollGamepadState(state, [deliberate], { deadzone: 0.15 }).active).toBe(true);

    // 0.30 trigger pull -> active
    const triggerPull = makeGamepad({ buttons: { 7: 0.3 } });
    expect(pollGamepadState(state, [triggerPull], { deadzone: 0.15 }).active).toBe(true);

    // Any button press -> active
    const btnPress = makeGamepad({ buttons: { 2: true } });
    expect(pollGamepadState(state, [btnPress], { deadzone: 0.15 }).active).toBe(true);
  });

  it('falls back to raw axes 0-3 and buttons 0-9 for non-standard controllers and flags nonStandard', () => {
    const state = createGamepadState();
    const rawPad = makeGamepad({
      index: 0,
      id: 'Generic USB Gamepad',
      mapping: '',
      axes: [-0.75, 0.5, 0, 0.9],
      buttons: {
        0: { pressed: true }, // missing .value guarded
        2: { pressed: true },
        7: { pressed: true }, // digital trigger with missing .value
        9: { pressed: true },
      },
      buttonCount: 10,
    });
    const res = pollGamepadState(state, [rawPad], { deadzone: 0.15 });
    expect(state.nonStandard).toBe(true);
    expect(res.active).toBe(true);
    expect(res.pausePressed).toBe(true);
    const cmd = gamepadToCommands(state);
    expect(cmd.drive.steer).toBeLessThan(0);
    expect(cmd.drive.throttle).toBeCloseTo(1, 4);
    expect(cmd.drive.handbrake).toBe(true);
    expect(cmd.action).toBe(true);
    expect(cmd.aimActive).toBe(true);
    expect(cmd.fire).toBe(true);
  });

  it('zeroes all inputs and notifies onDisconnect when active controller disconnects', () => {
    const state = createGamepadState();
    const win = fakeWindow();
    const doc = fakeDocument();
    let currentPad = makeGamepad({
      index: 1,
      axes: [0.8, 0, 0.7, 0],
      buttons: { 7: 1, 0: true },
    });
    const disconnects = [];
    const activities = [];

    const handle = gamepadBackend(state, win, {
      document: doc,
      getGamepads: () => [null, currentPad],
      onDisconnect: (info) => disconnects.push(info),
      onActivity: () => activities.push('gamepad'),
    });

    handle.poll({ deadzone: 0.15 });
    expect(state.activeIndex).toBe(1);
    expect(state.throttle).toBeGreaterThan(0.5);
    expect(activities).toEqual(['gamepad']);

    // Disconnect active controller -> zeroes all inputs and invokes onDisconnect
    currentPad = null;
    win.fire('gamepaddisconnected', { gamepad: { index: 1, id: 'Xbox' } });
    expect(disconnects).toHaveLength(1);
    expect(disconnects[0].wasActive).toBe(true);
    expect(state.activeIndex).toBeNull();
    expect(state.connected).toBe(false);
    const cmd = gamepadToCommands(state);
    expect(cmd.drive).toEqual({ throttle: 0, steer: 0, handbrake: false });
    expect(cmd.walk).toEqual({ moveX: 0, moveZ: 0 });
    expect(cmd.aimActive).toBe(false);
    expect(cmd.fire).toBe(false);

    // Blur & visibility hide also clear transient state
    resetGamepadState(state);
    handle.dispose();
  });
});

describe('Progressive haptic rumble (ticket #129)', () => {
  it('triggers Gamepad dual-rumble and Touch navigator.vibrate, gated by rumble & reducedMotion', async () => {
    const effects = [];
    const vibrates = [];
    let deprecatedCalled = false;
    const pad = makeGamepad({
      index: 0,
      vibrationActuator: {
        playEffect: (type, params) => {
          effects.push({ type, params });
          return Promise.resolve('complete');
        },
      },
    });
    pad.hapticActuators = [{ pulse: () => { deprecatedCalled = true; } }];
    const fakeNav = { vibrate: (ms) => { vibrates.push(ms); return true; } };

    // Gamepad active + enabled
    expect(
      triggerRumble({
        strong: 0.8,
        weak: 0.6,
        durationMs: 120,
        vibrateMs: 35,
        enabled: true,
        reducedMotion: false,
        activeBackend: 'gamepad',
        activeIndex: 0,
        getGamepads: () => [pad],
        navigatorObj: fakeNav,
      }),
    ).toBe(true);
    expect(effects).toHaveLength(1);
    expect(effects[0]).toEqual({
      type: 'dual-rumble',
      params: { startDelay: 0, duration: 120, strongMagnitude: 0.8, weakMagnitude: 0.6 },
    });
    expect(deprecatedCalled).toBe(false);
    expect(vibrates).toHaveLength(0);

    // Touch active + enabled -> calls navigator.vibrate
    expect(
      triggerRumble({
        strong: 0.6,
        weak: 0.5,
        durationMs: 120,
        vibrateMs: 30,
        enabled: true,
        reducedMotion: false,
        activeBackend: 'touch',
        activeIndex: null,
        getGamepads: () => [],
        navigatorObj: fakeNav,
      }),
    ).toBe(true);
    expect(vibrates).toEqual([30]);

    // Disabled via settings.rumble === false -> zeroed/no-op
    expect(
      triggerRumble({
        strong: 1,
        weak: 1,
        durationMs: 150,
        vibrateMs: 50,
        enabled: false,
        reducedMotion: false,
        activeBackend: 'gamepad',
        activeIndex: 0,
        getGamepads: () => [pad],
        navigatorObj: fakeNav,
      }),
    ).toBe(false);

    // Zeroed when reducedMotion === true
    expect(
      triggerRumble({
        strong: 1,
        weak: 1,
        durationMs: 150,
        vibrateMs: 50,
        enabled: true,
        reducedMotion: true,
        activeBackend: 'touch',
        activeIndex: null,
        getGamepads: () => [],
        navigatorObj: fakeNav,
      }),
    ).toBe(false);
    expect(effects).toHaveLength(1);
    expect(vibrates).toHaveLength(1);

    // Desktop backend -> silent no-op
    expect(
      triggerRumble({
        strong: 1,
        weak: 1,
        durationMs: 120,
        vibrateMs: 40,
        enabled: true,
        reducedMotion: false,
        activeBackend: 'desktop',
        activeIndex: 0,
        getGamepads: () => [pad],
        navigatorObj: fakeNav,
      }),
    ).toBe(false);
  });

  it('fails silently on rejected playEffect promises and routes semantic feedback events', () => {
    const calls = [];
    const rejectingPad = makeGamepad({
      index: 0,
      vibrationActuator: {
        playEffect: (type, params) => {
          calls.push({ type, params });
          return Promise.reject(new Error('InvalidStateError'));
        },
      },
    });
    const settings = { rumble: true, reducedMotion: false };
    let clock = 1000;
    const sub = createRumbleFeedbackSubscriber({
      getSettings: () => settings,
      getActiveBackend: () => 'gamepad',
      getGamepadIndex: () => 0,
      getGamepads: () => [rejectingPad],
      navigatorObj: {},
      now: () => clock,
    });
    const router = createFeedbackRouter([sub]);

    router.onShot();
    // Immediate second shot within throttle window is skipped
    clock += 20;
    router.onShot();
    expect(calls).toHaveLength(1);
    expect(calls[0].params.duration).toBe(RUMBLE_PRESETS.shot.durationMs);

    router.onCarCollision({ speed: 14 });
    router.onExplosion();
    router.onHeartLoss();
    router.onCarWreck();
    expect(calls).toHaveLength(5);
    expect(calls[4].params.strongMagnitude).toBe(RUMBLE_PRESETS.carWreck.strong);

    // Turning rumble off blocks further events
    settings.rumble = false;
    router.onCarWreck();
    expect(calls).toHaveLength(5);
  });
});

describe('Aim Assist gating and Gamepad prompts (ticket #129)', () => {
  it('gates nearest-target Aim Assist to Touch/Gamepad only and respects aimAssist=false', () => {
    const body = { heading: 0 };
    const origin = { x: 0, z: 0 };
    const targets = [{ x: -10, z: 0 }];
    const neutral = { aimPoint: null, aimYaw: null, aimActive: false, fire: false };

    // Gamepad + Aim Assist On -> nearest-target defense
    const gpOn = resolveGunAim(neutral, body, origin, targets, 0, {
      aimAssist: true,
      backend: 'gamepad',
    });
    expect(gpOn.source).toBe('nearest');
    expect(gpOn.fire).toBe(true);

    // Gamepad + Aim Assist Off -> heading, no auto-fire
    const gpOff = resolveGunAim(neutral, body, origin, targets, 0, {
      aimAssist: false,
      backend: 'gamepad',
    });
    expect(gpOff.source).toBe('heading');
    expect(gpOff.fire).toBe(false);

    // Desktop never uses Aim Assist even when aimAssist=true and aimPoint is null
    const desktopNoAssist = resolveGunAim(neutral, body, origin, targets, 0, {
      aimAssist: true,
      backend: 'desktop',
    });
    expect(desktopNoAssist.source).toBe('heading');
    expect(desktopNoAssist.fire).toBe(false);

    // Sphere variant matches the exact same contract
    const spherePos = { x: 0, y: 1, z: 0 };
    const sphereBody = { pos: spherePos, forward: { x: 0, y: 0, z: 1 } };
    const sphereTarget = { pos: moveOnSphere(spherePos, { x: 8, y: 0, z: 0 }, PLANET_RADIUS) };
    expect(
      resolveGunAimOnSphere(neutral, sphereBody, spherePos, [sphereTarget], sphereBody.forward, PLANET_RADIUS, {
        aimAssist: true,
        backend: 'touch',
      }).source,
    ).toBe('nearest');
    expect(
      resolveGunAimOnSphere(neutral, sphereBody, spherePos, [sphereTarget], sphereBody.forward, PLANET_RADIUS, {
        aimAssist: false,
        backend: 'touch',
      }).source,
    ).toBe('heading');
    expect(
      resolveGunAimOnSphere(neutral, sphereBody, spherePos, [sphereTarget], sphereBody.forward, PLANET_RADIUS, {
        aimAssist: true,
        backend: 'desktop',
      }).source,
    ).toBe('heading');
  });

  it('formats Found Gun swap prompt with [X] Swap for gamepad backend', () => {
    const nearby = {
      spot: { id: 'fg-1', gunId: 'sniper' },
      gun: { id: 'sniper', name: 'Sniper', trait: 'Long-range piercer' },
      canSwap: true,
    };
    const prompt = formatFoundGunPrompt(nearby, { gunId: 'dart' }, { backend: 'gamepad' });
    expect(prompt.text).toBe('Sniper · Long-range piercer · [X] Swap');
  });
});

describe('createInputManager 3-backend hot-swap, disconnect auto-pause, and Touch size (ticket #129)', () => {
  function makeFakeDom() {
    const elements = new Map();
    const makeEl = (id, attrs = {}) => {
      const classes = new Set();
      const el = {
        ...fakeTouchEl(),
        id,
        dataset: { ...attrs },
        style: {},
        hidden: false,
        disabled: false,
        textContent: '',
        attributes: new Map(),
        classList: {
          toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c),
        },
        setAttribute(k, v) {
          this.attributes.set(k, String(v));
        },
        getAttribute(k) {
          return this.attributes.get(k) ?? null;
        },
        blur() {},
        focus() {
          doc.activeElement = this;
        },
        click() {
          this.fire('click', {});
        },
      };
      elements.set(id, el);
      return el;
    };
    const doc = {
      ...fakeDocument(),
      body: { dataset: {} },
      getElementById: (id) => elements.get(id) ?? null,
      querySelectorAll: (sel) => {
        if (sel === '[data-controls-mode]') return controlButtons;
        return [];
      },
    };
    const controlButtons = ['auto', 'touch', 'desktop', 'gamepad'].map((mode) =>
      makeEl(`ctrl-${mode}`, { controlsMode: mode }),
    );
    makeEl('stick');
    makeEl('drift');
    makeEl('action');
    makeEl('jump');
    makeEl('aim-zone');
    makeEl('aim-base');
    makeEl('aim-knob');
    makeEl('controls-hint');
    return { doc, elements, controlButtons };
  }

  it('gates Gamepad hot-swap at 0.25, preserves Desktop palm-touch guard, auto-pauses on disconnect, and syncs touchSize', () => {
    const { doc, elements } = makeFakeDom();
    const win = fakeWindow();
    let pads = [makeGamepad({ index: 0, axes: [0.2, 0, 0, 0] })]; // 0.20 drift
    win.navigator = { getGamepads: () => pads };
    const pauseCalls = [];
    const disconnectCalls = [];
    const state = {
      menu: { screen: 'playing' },
      settings: createDefaultSettings(),
      driving: true,
      activeCar: { pos: { x: 0, y: 1, z: 0 } },
      player: { pos: { x: 0, y: 1, z: 0 } },
      planet: { radius: PLANET_RADIUS, terrain: null },
    };

    const mgr = createInputManager({
      state,
      domElement: fakeCanvas(),
      camera: null,
      win,
      doc,
      onGamepadPause: () => pauseCalls.push('pause'),
      onGamepadDisconnect: (info) => disconnectCalls.push(info),
    });

    // Starts desktop; apply touchSize='large' syncs body dataset
    expect(mgr.getActiveBackend()).toBe('desktop');
    expect(doc.body.dataset.touchSize).toBe('medium');
    state.settings.touchSize = 'large';
    mgr.applySettings(state.settings);
    expect(doc.body.dataset.touchSize).toBe('large');

    // Hold Desktop W and brush viewport with stray touch -> palm-touch guard keeps Desktop active
    win.fire('keydown', { code: 'KeyW' });
    expect(mgr.desktopState.throttle).toBe(1);
    win.fire('pointerdown', { pointerType: 'touch' });
    expect(mgr.getActiveBackend()).toBe('desktop');
    expect(mgr.desktopState.throttle).toBe(1);

    // Poll gamepad with 0.20 stick drift -> stays Desktop, never hijacks
    mgr.pollGamepad();
    expect(mgr.getActiveBackend()).toBe('desktop');
    expect(mgr.desktopState.throttle).toBe(1);

    // Deliberate 0.30 gamepad stick push -> hot-swaps to Gamepad and resets outgoing Desktop state
    pads = [makeGamepad({ index: 0, axes: [0.3, 0, 0, 0], buttons: { 7: 0.8 } })];
    mgr.pollGamepad();
    expect(mgr.getActiveBackend()).toBe('gamepad');
    expect(doc.body.dataset.inputBackend).toBe('gamepad');
    expect(mgr.desktopState.throttle).toBe(0);
    expect(elements.get('controls-hint').textContent).toContain('RT/LT');

    // Start button rising edge triggers onGamepadPause
    pads = [makeGamepad({ index: 0, buttons: { 9: true } })];
    mgr.pollGamepad();
    expect(pauseCalls).toEqual(['pause']);

    // Active Gamepad disconnect while playing zeroes gamepadState and triggers onGamepadDisconnect
    pads = [makeGamepad({ index: 0, axes: [0.8, 0, 0, 0], buttons: { 7: 1 } })];
    mgr.pollGamepad();
    expect(mgr.gamepadState.throttle).toBeGreaterThan(0.5);
    pads = [];
    win.fire('gamepaddisconnected', { gamepad: { index: 0, id: 'Xbox' } });
    expect(mgr.gamepadState.throttle).toBe(0);
    expect(mgr.gamepadState.steer).toBe(0);
    expect(disconnectCalls).toHaveLength(1);
    expect(disconnectCalls[0].shouldAutoPause).toBe(true);

    // Disconnect while in shop does NOT request auto-pause
    state.menu.screen = 'shop';
    pads = [makeGamepad({ index: 0, buttons: { 0: true } })];
    mgr.pollGamepad();
    pads = [];
    win.fire('gamepaddisconnected', { gamepad: { index: 0, id: 'Xbox' } });
    expect(disconnectCalls).toHaveLength(2);
    expect(disconnectCalls[1].shouldAutoPause).toBe(false);
  });

  it('navigates visible menu buttons, steps range sliders, confirms with A, and cancels with B', () => {
    const clicked = [];
    const cancelled = [];
    const sliderValues = [];
    const makeFocusable = (id, extra = {}) => {
      const el = {
        id,
        hidden: false,
        disabled: false,
        tagName: extra.tagName ?? 'BUTTON',
        type: extra.type ?? 'button',
        value: extra.value ?? '',
        min: extra.min ?? '',
        max: extra.max ?? '',
        step: extra.step ?? '',
        closest: () => null,
        focus() {
          doc.activeElement = this;
        },
        click() {
          clicked.push(id);
        },
        dispatchEvent(evt) {
          if (evt.type === 'input') sliderValues.push(this.value);
        },
      };
      return el;
    };
    const btn1 = makeFocusable('setting-aim-assist');
    const slider = makeFocusable('setting-deadzone', {
      tagName: 'INPUT',
      type: 'range',
      min: '10',
      max: '35',
      step: '1',
      value: '15',
    });
    const btn2 = makeFocusable('settings-close');
    const screenEl = {
      hidden: false,
      querySelectorAll: () => [btn1, slider, btn2],
    };
    const doc = {
      activeElement: null,
      getElementById: (id) => (id === 'settings-screen' ? screenEl : null),
    };
    const actions = {
      closeSettingsMenu: () => cancelled.push('settings'),
    };

    // Move down focuses first element, then slider, then steps slider right
    applyGamepadMenuNav(doc, 'settings', { dx: 0, dy: 1, confirm: false, cancel: false }, actions);
    expect(doc.activeElement).toBe(btn1);
    applyGamepadMenuNav(doc, 'settings', { dx: 0, dy: 1, confirm: false, cancel: false }, actions);
    expect(doc.activeElement).toBe(slider);
    applyGamepadMenuNav(doc, 'settings', { dx: 1, dy: 0, confirm: false, cancel: false }, actions);
    expect(slider.value).toBe('16');
    expect(sliderValues).toEqual(['16']);

    // Move down to close button and confirm with A
    applyGamepadMenuNav(doc, 'settings', { dx: 0, dy: 1, confirm: false, cancel: false }, actions);
    expect(doc.activeElement).toBe(btn2);
    applyGamepadMenuNav(doc, 'settings', { dx: 0, dy: 0, confirm: true, cancel: false }, actions);
    expect(clicked).toEqual(['settings-close']);

    // Cancel with B closes Settings
    applyGamepadMenuNav(doc, 'settings', { dx: 0, dy: 0, confirm: false, cancel: true }, actions);
    expect(cancelled).toEqual(['settings']);
  });

  it('wires Gamepad overlay hiding, Controls tuning UI, and Touch Size CSS in index.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('body[data-input-backend="gamepad"] #stick');
    expect(html).toContain('body[data-touch-size="large"] #stick');
    expect(html).toContain('data-controls-mode="gamepad"');
    expect(html).toContain('id="setting-deadzone"');
    expect(html).toContain('min="10" max="35"');
    expect(html).toContain('data-touch-size="medium"');
    expect(html).toContain('data-touch-size="large"');
    expect(html).toContain('id="setting-aim-assist"');
    expect(html).toContain('id="setting-rumble"');
    expect(html).toContain('id="gamepad-status-notice"');
    expect(html).toContain('id="pause-notice"');
  });
});
