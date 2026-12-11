import { describe, it, expect } from 'vitest';
import {
  createCarOnSphere,
  stepCarOnSphere,
  BASE_CAR_STATS,
} from '../src/carModel.js';
import {
  resolveCarObstacleCollision,
  BUILDING_COLLISION_RADIUS,
  TREE_COLLISION_RADIUS,
} from '../src/survival.js';
import {
  createYardSpec,
  isInsideYard,
  resolveCarYardCollision,
} from '../src/yard.js';
import {
  PLANET_RADIUS,
  dot,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
} from '../src/sphere.js';
import {
  createDesktopState,
  desktopBackend,
  stepDesktopState,
  desktopToCommands,
} from '../src/desktopControls.js';
import {
  createTouchState,
  resetTouchState,
  touchBackend,
  handbrakeButtonBackend,
  touchToCommands,
} from '../src/touchControls.js';
import { aimStickBackend } from '../src/aimStick.js';
import {
  createInputSelector,
  recordInputAndResetInactive,
  setControlsSettingAndResetInactive,
  syncInputForMenuTransition,
} from '../src/input.js';
import {
  play,
  openShop,
  closeShop,
  openLevelUp,
  closeLevelUp,
  pause,
  resume,
} from '../src/menus.js';
import { fakeWindow } from './helpers.js';

function fakeTouchEl(rect = { left: 0, top: 0, width: 120, height: 120 }) {
  const listeners = new Map();
  return {
    getBoundingClientRect: () => rect,
    addEventListener(n, f) {
      if (!listeners.has(n)) listeners.set(n, new Set());
      listeners.get(n).add(f);
    },
    removeEventListener(n, f) {
      listeners.get(n)?.delete(f);
    },
    fire(n, e = {}) {
      for (const f of listeners.get(n) ?? []) f(e);
    },
  };
}

function fakeCanvas(rect = { left: 0, top: 0, width: 800, height: 600 }) {
  const listeners = new Map();
  return {
    getBoundingClientRect: () => rect,
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

function fakeDocument() {
  const listeners = new Map();
  return {
    hidden: false,
    visibilityState: 'visible',
    addEventListener(n, f) {
      if (!listeners.has(n)) listeners.set(n, new Set());
      listeners.get(n).add(f);
    },
    removeEventListener(n, f) {
      listeners.get(n)?.delete(f);
    },
    fire(n, e = {}) {
      for (const f of listeners.get(n) ?? []) f(e);
    },
  };
}

const DT = 1 / 60;

function makeSingleObstacleLayout(kind, pos) {
  const frame = localFrame(pos);
  const item = { pos: frame.up, forward: frame.forward };
  return {
    towns: [
      {
        center: frame.up,
        padRadius: 60,
        restaurant: null,
        shops: kind === 'building' ? [item] : [],
        houses: [],
        trees: kind === 'tree' ? [item] : [],
      },
    ],
    farmhouses: [],
  };
}

describe('Car obstacle glancing slide and low-speed unstuck steering (ticket #79)', () => {
  it('driving nose-first into a tree while holding throttle + steer glances/slides free instead of locking at speed 0', () => {
    const treePos = { x: 0, y: 1, z: 0 };
    const layout = makeSingleObstacleLayout('tree', treePos);
    const startPos = moveOnSphere(treePos, { x: 0, y: 0, z: -(TREE_COLLISION_RADIUS + 4) }, PLANET_RADIUS);
    const car = createCarOnSphere(startPos, { x: 0, y: 0, z: 1 });

    // Drive dead nose-first into the tree until contact.
    let hitTree = false;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      const res = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
      if (res.collided) {
        hitTree = true;
        break;
      }
    }
    expect(hitTree).toBe(true);

    // Now hold forward throttle + right steer: Car should turn and slide free around the tree.
    const posAtImpact = { ...car.pos };
    const fwdAtImpact = { ...car.forward };
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 1, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    }

    const speed = Math.hypot(car.vf, car.vl);
    expect(speed).toBeGreaterThan(4);
    expect(greatCircleDistance(posAtImpact, car.pos, PLANET_RADIUS)).toBeGreaterThan(3);
    expect(dot(fwdAtImpact, car.forward)).toBeLessThan(0.85);
    expect(greatCircleDistance(treePos, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-3);
  });

  it('driving nose-first into a building while holding throttle + steer glances/slides free instead of pinning at speed 0', () => {
    const buildingPos = { x: 0, y: 1, z: 0 };
    const layout = makeSingleObstacleLayout('building', buildingPos);
    const startPos = moveOnSphere(buildingPos, { x: 0, y: 0, z: -(BUILDING_COLLISION_RADIUS + 5) }, PLANET_RADIUS);
    const car = createCarOnSphere(startPos, { x: 0, y: 0, z: 1 });

    let hitBuilding = false;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      const res = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
      if (res.collided) {
        hitBuilding = true;
        break;
      }
    }
    expect(hitBuilding).toBe(true);

    const posAtImpact = { ...car.pos };
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: -1, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    }

    expect(Math.hypot(car.vf, car.vl)).toBeGreaterThan(4);
    expect(greatCircleDistance(posAtImpact, car.pos, PLANET_RADIUS)).toBeGreaterThan(3);
    expect(greatCircleDistance(buildingPos, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(BUILDING_COLLISION_RADIUS - 1e-3);
  });

  it('driving nose-first into a Yard fence while holding throttle + steer turns and slides free along the fence', () => {
    const yard = createYardSpec({
      id: 'yard-unstuck-0',
      location: 'town',
      townId: 'town-0',
      gatePos: { x: 0, y: 1, z: 0 },
      gateForward: { x: 0, y: 0, z: 1 },
      gateToDoor: 14,
      houseAsset: 'building-type-a',
      customerAsset: 'character-b',
    });
    const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
    const car = createCarOnSphere(yard.roadApproachPos, intoGate);

    let hitFence = false;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      const res = resolveCarYardCollision(car, [yard], PLANET_RADIUS);
      if (res.collided) {
        hitFence = true;
        break;
      }
    }
    expect(hitFence).toBe(true);

    const posAtImpact = { ...car.pos };
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 1, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      resolveCarYardCollision(car, [yard], PLANET_RADIUS);
      expect(isInsideYard(yard, car.pos, PLANET_RADIUS)).toBe(false);
    }

    expect(Math.hypot(car.vf, car.vl)).toBeGreaterThan(4);
    expect(greatCircleDistance(posAtImpact, car.pos, PLANET_RADIUS)).toBeGreaterThan(3);
  });

  it('does not turn when stationary with throttle 0 and steer held', () => {
    const car = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    const startFwd = { ...car.forward };
    for (let i = 0; i < 60; i++) {
      stepCarOnSphere(car, { throttle: 0, steer: 1, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
    }
    expect(dot(startFwd, car.forward)).toBeCloseTo(1, 6);
  });
});

describe('Desktop Input backend reset, blur, and visibilitychange (ticket #79)', () => {
  it('reset() clears held keys, steer ramp, handbrake, and action, and immediately accepts fresh keys', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const handle = desktopBackend(state, fakeCanvas(), win, { document: doc });

    win.fire('pointermove', { clientX: 600, clientY: 300, pointerType: 'mouse' });
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    win.fire('keydown', { code: 'Space' });
    win.fire('keydown', { code: 'KeyE', repeat: false });
    for (let i = 0; i < 15; i++) stepDesktopState(state, DT);
    expect(state.throttle).toBe(1);
    expect(state.steer).toBeGreaterThan(0.5);
    expect(state.handbrake).toBe(true);
    expect(state.action).toBe(true);

    handle.reset();
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(state.steer).toBe(0);
    expect(state.handbrake).toBe(false);
    expect(state.action).toBe(false);
    // Cursor aim stays intact across reset.
    expect(state.cursorMoved).toBe(true);

    // Fresh key press immediately drives without stuck prior keys.
    win.fire('keydown', { code: 'KeyA' });
    stepDesktopState(state, DT);
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(-1);
    expect(state.steer).toBeLessThan(0);

    handle.dispose();
  });

  it('visibilitychange to hidden clears held keys and returning immediately responds to fresh input', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const handle = desktopBackend(state, fakeCanvas(), win, { document: doc });

    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    win.fire('keydown', { code: 'KeyE', repeat: false });
    for (let i = 0; i < 10; i++) stepDesktopState(state, DT);

    doc.hidden = true;
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange', {});

    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(state.steer).toBe(0);
    expect(state.handbrake).toBe(false);
    expect(state.action).toBe(false);

    // Returning to the tab accepts fresh input immediately.
    doc.hidden = false;
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange', {});
    win.fire('keydown', { code: 'KeyW' });
    expect(desktopToCommands(state).drive.throttle).toBe(1);

    handle.dispose();
  });

  it('ignores modifier-chord shortcuts (Ctrl/Meta/Alt) so keys never stick', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const handle = desktopBackend(state, fakeCanvas(), win, { document: fakeDocument() });

    win.fire('keydown', { code: 'KeyW', metaKey: true });
    win.fire('keydown', { code: 'KeyD', ctrlKey: true });
    win.fire('keydown', { code: 'KeyE', altKey: true, repeat: false });
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(state.action).toBe(false);

    handle.dispose();
  });
});

describe('Touch Input backend reset, blur, visibilitychange, and pointer cancel (ticket #79)', () => {
  it('touchBackend clears stick state on pointercancel, lostpointercapture, blur, and visibilitychange, and accepts fresh drags', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const stick = fakeTouchEl();
    const handle = touchBackend(state, stick, win, { document: doc });

    // Start dragging forward with pointer 1, then cancel off-bounds.
    stick.fire('pointerdown', { pointerId: 1, clientX: 60, clientY: 10, preventDefault: () => {} });
    expect(state.moveZ).toBe(1);
    win.fire('pointercancel', { pointerId: 1 });
    expect(state.moveX).toBe(0);
    expect(state.moveZ).toBe(0);
    // Stale move from cancelled pointer 1 is ignored.
    win.fire('pointermove', { pointerId: 1, clientX: 110, clientY: 10 });
    expect(state.moveX).toBe(0);
    expect(state.moveZ).toBe(0);

    // Lost pointer capture clears stick state cleanly.
    stick.fire('pointerdown', { pointerId: 2, clientX: 110, clientY: 60, preventDefault: () => {} });
    expect(state.moveX).toBe(1);
    stick.fire('lostpointercapture', { pointerId: 2 });
    expect(state.moveX).toBe(0);
    expect(state.moveZ).toBe(0);

    // Window blur clears stick state and drops pointer tracking.
    stick.fire('pointerdown', { pointerId: 3, clientX: 60, clientY: 10, preventDefault: () => {} });
    expect(state.moveZ).toBe(1);
    win.fire('blur', {});
    expect(state.moveZ).toBe(0);
    win.fire('pointermove', { pointerId: 3, clientX: 60, clientY: 10 });
    expect(state.moveZ).toBe(0);

    // visibilitychange to hidden clears stick state; returning accepts fresh drag.
    stick.fire('pointerdown', { pointerId: 4, clientX: 60, clientY: 10, preventDefault: () => {} });
    expect(state.moveZ).toBe(1);
    doc.hidden = true;
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange', {});
    expect(state.moveZ).toBe(0);

    doc.hidden = false;
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange', {});
    stick.fire('pointerdown', { pointerId: 5, clientX: 60, clientY: 10, preventDefault: () => {} });
    expect(touchToCommands(state).drive.throttle).toBe(1);

    handle.reset();
    expect(state.moveZ).toBe(0);
    win.fire('pointermove', { pointerId: 5, clientX: 60, clientY: 10 });
    expect(state.moveZ).toBe(0);

    handle.dispose();
  });

  it('handbrakeButtonBackend and aimStickBackend clear pointer tracking on blur, visibilitychange, and reset without locking out new touches', () => {
    const state = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const driftBtn = fakeTouchEl();
    const aimZone = fakeTouchEl({ left: 400, top: 0, width: 400, height: 600 });
    let aimEnded = 0;
    const driftChanges = [];

    const driftHandle = handbrakeButtonBackend(state, driftBtn, win, {
      document: doc,
      onChange: (active) => driftChanges.push(active),
    });
    const aimHandle = aimStickBackend(state, aimZone, win, {
      document: doc,
      onEnd: () => { aimEnded++; },
    });

    driftBtn.fire('pointerdown', { pointerId: 10, preventDefault: () => {} });
    aimZone.fire('pointerdown', { pointerId: 11, clientX: 500, clientY: 300, preventDefault: () => {} });
    win.fire('pointermove', { pointerId: 11, clientX: 550, clientY: 300 });
    expect(state.handbrake).toBe(true);
    expect(state.aimActive).toBe(true);
    expect(state.fireTouch).toBe(true);

    // visibilitychange clears both and unlocks them for fresh pointers.
    doc.hidden = true;
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange', {});
    expect(state.handbrake).toBe(false);
    expect(state.aimActive).toBe(false);
    expect(state.fireTouch).toBe(false);
    expect(aimEnded).toBe(1);
    expect(driftChanges[driftChanges.length - 1]).toBe(false);

    // Fresh pointers are immediately accepted (not blocked by stale pointerId).
    doc.hidden = false;
    doc.visibilityState = 'visible';
    driftBtn.fire('pointerdown', { pointerId: 12, preventDefault: () => {} });
    aimZone.fire('pointerdown', { pointerId: 13, clientX: 500, clientY: 300, preventDefault: () => {} });
    win.fire('pointermove', { pointerId: 13, clientX: 500, clientY: 250 });
    expect(state.handbrake).toBe(true);
    expect(state.aimActive).toBe(true);
    expect(state.fireTouch).toBe(true);

    // Explicit reset() also clears both cleanly.
    driftHandle.reset();
    aimHandle.reset();
    expect(state.handbrake).toBe(false);
    expect(state.aimActive).toBe(false);
    expect(state.fireTouch).toBe(false);

    driftHandle.dispose();
    aimHandle.dispose();
  });
});

describe('Modal transitions and Auto Input backend switching (ticket #79)', () => {
  it('opening Shop, Perk, or Pause modals clears Desktop and Touch driving inputs, and closing blurs focus and immediately accepts fresh inputs', () => {
    const desktopState = createDesktopState();
    const touchState = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    let blurCount = 0;
    doc.activeElement = { blur: () => { blurCount++; } };

    const stick = fakeTouchEl();
    const desktopHandle = desktopBackend(desktopState, fakeCanvas(), win, { document: doc });
    const touchHandle = touchBackend(touchState, stick, win, { document: doc });
    const resetters = {
      desktop: () => desktopHandle.reset(),
      touch: () => {
        touchHandle.reset();
        resetTouchState(touchState);
      },
    };

    const modals = [
      ['shop', openShop, closeShop],
      ['levelUp', openLevelUp, closeLevelUp],
      ['paused', pause, resume],
    ];

    for (const [modalScreen, openFn, closeFn] of modals) {
      let menu = play();

      // Hold Desktop W+D and Touch stick forward while playing.
      win.fire('keydown', { code: 'KeyW' });
      win.fire('keydown', { code: 'KeyD' });
      stepDesktopState(desktopState, DT);
      stick.fire('pointerdown', { pointerId: 20, clientX: 60, clientY: 10, preventDefault: () => {} });
      expect(desktopState.throttle).toBe(1);
      expect(touchState.moveZ).toBe(1);

      // Opening the modal clears both backends cleanly.
      const prevOpen = menu.screen;
      menu = openFn(menu);
      expect(menu.screen).toBe(modalScreen);
      const openRes = syncInputForMenuTransition(prevOpen, menu.screen, resetters, { document: doc });
      expect(openRes.reset).toBe(true);
      expect(desktopState.throttle).toBe(0);
      expect(desktopState.steerTarget).toBe(0);
      expect(desktopState.steer).toBe(0);
      expect(touchState.moveZ).toBe(0);

      // Closing the modal blurs any focused modal button and accepts fresh Desktop and Touch inputs immediately.
      const blursBefore = blurCount;
      const prevClose = menu.screen;
      menu = closeFn(menu);
      expect(menu.screen).toBe('playing');
      const closeRes = syncInputForMenuTransition(prevClose, menu.screen, resetters, { document: doc });
      expect(closeRes.reset).toBe(true);
      expect(closeRes.blurred).toBe(true);
      expect(blurCount).toBe(blursBefore + 1);

      // Fresh Desktop input works immediately without extra clicks.
      win.fire('keydown', { code: 'KeyW' });
      expect(desktopToCommands(desktopState).drive.throttle).toBe(1);
      win.fire('keyup', { code: 'KeyW' });

      // Fresh Touch input works immediately without stale pointer lock.
      stick.fire('pointerdown', { pointerId: 21, clientX: 60, clientY: 10, preventDefault: () => {} });
      expect(touchToCommands(touchState).drive.throttle).toBe(1);
      win.fire('pointerup', { pointerId: 21 });
    }

    desktopHandle.dispose();
    touchHandle.dispose();
  });

  it('switching Input backends in Auto mode clears stale state on the inactive backend without blocking the active backend', () => {
    const selector = createInputSelector({ initialCoarse: false, setting: 'auto' });
    const desktopState = createDesktopState();
    const touchState = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const stick = fakeTouchEl();

    let desktopHandle;
    let touchHandle;
    const resetters = {
      desktop: () => desktopHandle.reset(),
      touch: () => {
        touchHandle.reset();
        resetTouchState(touchState);
      },
    };

    desktopHandle = desktopBackend(desktopState, fakeCanvas(), win, {
      document: doc,
      onActivity: () => recordInputAndResetInactive(selector, 'desktop', resetters),
    });
    touchHandle = touchBackend(touchState, stick, win, {
      document: doc,
      onActivity: () => recordInputAndResetInactive(selector, 'touch', resetters),
    });

    // 1) Hold W + D on Desktop, then switch to Touch by dragging the left stick.
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    stepDesktopState(desktopState, DT);
    expect(desktopState.throttle).toBe(1);

    stick.fire('pointerdown', { pointerId: 30, clientX: 60, clientY: 10, preventDefault: () => {} });
    // Inactive Desktop state was cleared; active Touch throttle is preserved!
    expect(desktopState.throttle).toBe(0);
    expect(desktopState.steerTarget).toBe(0);
    expect(desktopState.steer).toBe(0);
    expect(touchToCommands(touchState).drive.throttle).toBe(1);

    // 2) While Touch stick is still down, press W + A on Desktop to switch back.
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyA' });
    stepDesktopState(desktopState, DT);
    // Inactive Touch state and pointer tracking were cleared; active Desktop throttle/steer work!
    expect(touchState.moveZ).toBe(0);
    expect(touchState.moveX).toBe(0);
    expect(desktopToCommands(desktopState).drive.throttle).toBe(1);
    expect(desktopToCommands(desktopState).drive.steer).toBeLessThan(0);

    // Stale move from old touch pointer 30 must not resurrect touch state.
    win.fire('pointermove', { pointerId: 30, clientX: 110, clientY: 10 });
    expect(touchState.moveX).toBe(0);
    expect(touchState.moveZ).toBe(0);

    // 3) Explicit Controls setting switch also clears the newly inactive backend.
    const modeRes = setControlsSettingAndResetInactive(selector, 'touch', resetters);
    expect(modeRes.active).toBe('touch');
    expect(modeRes.switched).toBe(true);
    expect(desktopState.throttle).toBe(0);
    expect(desktopState.steer).toBe(0);

    desktopHandle.dispose();
    touchHandle.dispose();
  });
});
