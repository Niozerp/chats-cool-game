import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  createCarOnSphere,
  stepCarOnSphere,
  BASE_CAR_STATS,
} from '../src/game/carModel.js';
import {
  resolveCarObstacleCollision,
  TREE_COLLISION_RADIUS,
} from '../src/game/survival.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
} from '../src/game/sphere.js';
import {
  createDesktopState,
  desktopBackend,
  stepDesktopState,
  desktopToCommands,
} from '../src/input/desktopControls.js';
import {
  createTouchState,
  resetTouchState,
  touchBackend,
} from '../src/input/touchControls.js';
import {
  createInputSelector,
  activeBackend,
  recordInputAndResetInactive,
  syncInputForMenuTransition,
  bindHudButtonClick,
} from '../src/input/input.js';
import {
  play,
  openShop,
  closeShop,
  openLevelUp,
  closeLevelUp,
  pause,
  resume,
} from '../src/ui/menus.js';
import { fakeCanvas, fakeDocument, fakeTouchEl, fakeWindow } from './helpers.js';

const DT = 1 / 60;

describe('Desktop held keys across modal closes (ticket #85)', () => {
  it('preserves held W and W+D across Level-Up, Shop, and Pause modal closes without re-pressing', () => {
    const desktopState = createDesktopState();
    const touchState = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    let blurCount = 0;
    doc.activeElement = { blur: () => { blurCount++; } };

    let menu = play();
    const desktopHandle = desktopBackend(desktopState, fakeCanvas(), win, {
      document: doc,
      isPlaying: () => menu.screen === 'playing',
    });
    const touchHandle = touchBackend(touchState, fakeTouchEl(), win, { document: doc });
    const resetters = {
      desktop: () => desktopHandle.reset(),
      desktopSuspend: () => desktopHandle.suspend(),
      desktopResume: () => desktopHandle.resume(),
      touch: () => {
        touchHandle.reset();
        resetTouchState(touchState);
      },
    };

    const modals = [
      ['levelUp', openLevelUp, closeLevelUp],
      ['shop', openShop, closeShop],
      ['paused', pause, resume],
    ];

    for (const [modalScreen, openFn, closeFn] of modals) {
      menu = play();
      win.fire('keydown', { code: 'KeyW' });
      win.fire('keydown', { code: 'KeyD' });
      stepDesktopState(desktopState, DT);
      expect(desktopState.throttle).toBe(1);
      expect(desktopState.steerTarget).toBe(1);

      // Open modal: driving outputs are suspended while physically held keys remain tracked.
      const prevOpen = menu.screen;
      menu = openFn(menu);
      expect(menu.screen).toBe(modalScreen);
      syncInputForMenuTransition(prevOpen, menu.screen, resetters, { document: doc });
      expect(desktopState.throttle).toBe(0);
      expect(desktopState.steerTarget).toBe(0);
      expect(desktopHandle.getHeldKeys()).toEqual(expect.arrayContaining(['KeyW', 'KeyD']));

      // OS key repeat only fires for the last-pressed key (KeyD), not KeyW.
      win.fire('keydown', { code: 'KeyD', repeat: true });
      expect(desktopState.throttle).toBe(0);

      // Close modal: W and D immediately resume without releasing and re-pressing W.
      const blursBefore = blurCount;
      const prevClose = menu.screen;
      menu = closeFn(menu);
      expect(menu.screen).toBe('playing');
      syncInputForMenuTransition(prevClose, menu.screen, resetters, { document: doc });
      expect(blurCount).toBe(blursBefore + 1);
      expect(desktopToCommands(desktopState).drive.throttle).toBe(1);
      expect(desktopState.steerTarget).toBe(1);

      // Releasing keys clears them cleanly.
      win.fire('keyup', { code: 'KeyW' });
      win.fire('keyup', { code: 'KeyD' });
      expect(desktopState.throttle).toBe(0);
      expect(desktopState.steerTarget).toBe(0);
    }

    // Releasing a key while modal is open is respected on close, and blur/visibility still clears all held keys.
    menu = play();
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyA' });
    const prevOpen = menu.screen;
    menu = openLevelUp(menu);
    syncInputForMenuTransition(prevOpen, menu.screen, resetters, { document: doc });
    win.fire('keyup', { code: 'KeyA' });
    const prevClose = menu.screen;
    menu = closeLevelUp(menu);
    syncInputForMenuTransition(prevClose, menu.screen, resetters, { document: doc });
    expect(desktopState.throttle).toBe(1);
    expect(desktopState.steerTarget).toBe(0);

    // Window blur still clears held keys completely.
    win.fire('blur', {});
    expect(desktopHandle.getHeldKeys()).toEqual([]);
    expect(desktopState.throttle).toBe(0);

    desktopHandle.dispose();
    touchHandle.dispose();
  });
});

describe('Desktop driving key preventDefault during gameplay (ticket #85)', () => {
  it('calls preventDefault on Space and Arrow keys during active gameplay, and skips it when not playing', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    let playing = true;
    const handle = desktopBackend(state, fakeCanvas(), win, {
      document: fakeDocument(),
      isPlaying: () => playing,
    });

    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      let prevented = false;
      win.fire('keydown', { code, preventDefault: () => { prevented = true; } });
      expect(prevented, `${code} should call preventDefault while playing`).toBe(true);
      win.fire('keyup', { code });
    }

    let letterPrevented = false;
    win.fire('keydown', { code: 'KeyW', preventDefault: () => { letterPrevented = true; } });
    expect(letterPrevented).toBe(false);
    win.fire('keyup', { code: 'KeyW' });

    playing = false;
    let modalSpacePrevented = false;
    win.fire('keydown', { code: 'Space', preventDefault: () => { modalSpacePrevented = true; } });
    expect(modalSpacePrevented).toBe(false);
    win.fire('keyup', { code: 'Space' });

    handle.dispose();
  });

  it('bindHudButtonClick runs the handler and always blurs the HUD button after click', () => {
    const btn = fakeTouchEl();
    let blurred = 0;
    let clicks = 0;
    btn.blur = () => { blurred++; };

    const unbind = bindHudButtonClick(btn, () => { clicks++; });
    btn.fire('click', {});
    expect(clicks).toBe(1);
    expect(blurred).toBe(1);

    unbind();
    btn.fire('click', {});
    expect(clicks).toBe(1);
  });

  it('wires #mute-btn, #pause-btn, #leave-level, and controls mode buttons through bindHudButtonClick in UI/input shells', () => {
    const modalsSrc = readFileSync(resolve(process.cwd(), 'src/ui/modals.js'), 'utf8');
    const inputMgrSrc = readFileSync(resolve(process.cwd(), 'src/input/inputManager.js'), 'utf8');
    expect(modalsSrc).toContain('bindHudButtonClick(muteBtn,');
    expect(modalsSrc).toContain('bindHudButtonClick(pauseBtnEl,');
    expect(modalsSrc).toContain('bindHudButtonClick(leaveEl,');
    expect(inputMgrSrc).toContain('bindHudButtonClick(btn,');
  });
});

describe('Multi-pass obstacle unstuck and dead-on glance resolution (ticket #85)', () => {
  it('dead-on obstacle impact with throttle only (steer 0) breaks free instead of pinning at speed 0', () => {
    const treePos = { x: 0, y: 1, z: 0 };
    const frame = localFrame(treePos);
    const layout = {
      towns: [
        {
          center: frame.up,
          padRadius: 60,
          restaurant: null,
          shops: [],
          houses: [],
          trees: [{ pos: frame.up, forward: frame.forward }],
        },
      ],
      farmhouses: [],
    };
    const startPos = moveOnSphere(treePos, { x: 0, y: 0, z: -(TREE_COLLISION_RADIUS + 4) }, PLANET_RADIUS);
    const car = createCarOnSphere(startPos, { x: 0, y: 0, z: 1 });

    let hit = false;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      const res = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
      if (res.collided) {
        hit = true;
        break;
      }
    }
    expect(hit).toBe(true);

    // Keep holding pure forward throttle (steer = 0): Car must glance off and break free.
    const posAtImpact = { ...car.pos };
    for (let i = 0; i < 150; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
      resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    }

    expect(Math.hypot(car.vf, car.vl)).toBeGreaterThan(4);
    expect(greatCircleDistance(posAtImpact, car.pos, PLANET_RADIUS)).toBeGreaterThan(3);
    expect(greatCircleDistance(treePos, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-3);
  });

  it('driving into a tight two-obstacle pocket separates from both obstacles and breaks free when throttle is held', () => {
    const origin = { x: 0, y: 1, z: 0 };
    // Two trees spaced 3.2 m apart (< 2 * TREE_COLLISION_RADIUS = 4.8 m) forming a tight pocket.
    const treeLeft = moveOnSphere(origin, { x: -1.6, y: 0, z: 0 }, PLANET_RADIUS);
    const treeRight = moveOnSphere(origin, { x: 1.6, y: 0, z: 0 }, PLANET_RADIUS);
    const layout = {
      towns: [
        {
          center: origin,
          padRadius: 60,
          restaurant: null,
          shops: [],
          houses: [],
          trees: [
            { pos: treeLeft, forward: { x: 0, y: 0, z: 1 } },
            { pos: treeRight, forward: { x: 0, y: 0, z: 1 } },
          ],
        },
      ],
      farmhouses: [],
    };

    for (const steer of [0, 1]) {
      const startPos = moveOnSphere(origin, { x: 0, y: 0, z: -6 }, PLANET_RADIUS);
      const car = createCarOnSphere(startPos, { x: 0, y: 0, z: 1 });

      // Drive straight into the two-tree pocket until contact.
      let hitCount = 0;
      for (let i = 0; i < 120; i++) {
        stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
        const res = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
        if (res.collided) {
          hitCount = res.count ?? 1;
          break;
        }
      }
      expect(hitCount).toBeGreaterThanOrEqual(1);
      // After resolution, Car must not remain overlapping either obstacle.
      expect(greatCircleDistance(treeLeft, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-3);
      expect(greatCircleDistance(treeRight, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-3);

      const posAtImpact = { ...car.pos };
      for (let i = 0; i < 180; i++) {
        stepCarOnSphere(car, { throttle: 1, steer, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
        resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
        expect(greatCircleDistance(treeLeft, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-2);
        expect(greatCircleDistance(treeRight, car.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(TREE_COLLISION_RADIUS - 1e-2);
      }

      expect(Math.hypot(car.vf, car.vl), `steer=${steer} should break free with speed`).toBeGreaterThan(3);
      expect(greatCircleDistance(posAtImpact, car.pos, PLANET_RADIUS), `steer=${steer} should move away from pocket`).toBeGreaterThan(3);
    }
  });

  it('tiny negative forward slip while steering does not lock out forward acceleration', () => {
    const car = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    car.vf = 0;
    car.vl = -1e-4;
    for (let i = 0; i < 30; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: -1, handbrake: false }, DT, BASE_CAR_STATS, PLANET_RADIUS);
    }
    expect(car.vf).toBeGreaterThan(3);
  });
});

describe('Stray touch and modifier-key flicker guards (ticket #85)', () => {
  it('does not drop driving keys on altKey flicker or non-letter Arrow/Space modifier flicker, while still ignoring browser shortcut chords', () => {
    const state = createDesktopState();
    const win = fakeWindow();
    const handle = desktopBackend(state, fakeCanvas(), win, { document: fakeDocument() });

    // Alt flicker while pressing W or D must still drive.
    win.fire('keydown', { code: 'KeyW', altKey: true });
    win.fire('keydown', { code: 'KeyD', altKey: true });
    expect(state.throttle).toBe(1);
    expect(state.steerTarget).toBe(1);
    expect(handle.hasHeldDrivingKeys()).toBe(true);
    win.fire('keyup', { code: 'KeyW' });
    win.fire('keyup', { code: 'KeyD' });
    expect(handle.hasHeldDrivingKeys()).toBe(false);

    // Arrow/Space driving keys with ctrlKey/metaKey flicker still register.
    win.fire('keydown', { code: 'ArrowUp', ctrlKey: true });
    win.fire('keydown', { code: 'Space', metaKey: true });
    expect(state.throttle).toBe(1);
    expect(state.handbrake).toBe(true);
    win.fire('keyup', { code: 'ArrowUp' });
    win.fire('keyup', { code: 'Space' });

    // Mid-drive ctrlKey/metaKey flicker on WASD (while holding a driving key or repeating)
    // must not drop steering or throttle.
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD', ctrlKey: true });
    win.fire('keydown', { code: 'KeyW', metaKey: true, repeat: true });
    expect(state.throttle).toBe(1);
    expect(state.steerTarget).toBe(1);
    win.fire('keyup', { code: 'KeyW' });
    win.fire('keyup', { code: 'KeyD' });

    // Idle browser shortcut chords (Meta+W, Ctrl+D, Alt+E) stay ignored.
    win.fire('keydown', { code: 'KeyW', metaKey: true });
    win.fire('keydown', { code: 'KeyD', ctrlKey: true });
    win.fire('keydown', { code: 'KeyE', altKey: true, repeat: false });
    expect(state.throttle).toBe(0);
    expect(state.steerTarget).toBe(0);
    expect(state.action).toBe(false);

    handle.dispose();
  });

  it('stray non-intentional touch events while Desktop driving keys are held do not switch backends or wipe throttle/steer', () => {
    const selector = createInputSelector({ initialCoarse: false, setting: 'auto' });
    const desktopState = createDesktopState();
    const touchState = createTouchState();
    const win = fakeWindow();
    const doc = fakeDocument();
    const desktopHandle = desktopBackend(desktopState, fakeCanvas(), win, { document: doc });
    const resetters = {
      desktop: () => desktopHandle.reset(),
      touch: () => resetTouchState(touchState),
    };

    // Hold W + D on Desktop.
    win.fire('keydown', { code: 'KeyW' });
    win.fire('keydown', { code: 'KeyD' });
    stepDesktopState(desktopState, DT);
    expect(desktopState.throttle).toBe(1);
    expect(desktopHandle.hasHeldDrivingKeys()).toBe(true);

    // Stray viewport touch arrives while Desktop keys are held: must be ignored.
    const strayRes = recordInputAndResetInactive(selector, 'touch', resetters, {
      intentional: false,
      hasActiveDesktopKeys: desktopHandle.hasHeldDrivingKeys(),
    });
    expect(strayRes.active).toBe('desktop');
    expect(strayRes.switched).toBe(false);
    expect(activeBackend(selector)).toBe('desktop');
    expect(desktopState.throttle).toBe(1);
    expect(desktopState.steerTarget).toBe(1);
    expect(desktopHandle.getHeldKeys()).toEqual(expect.arrayContaining(['KeyW', 'KeyD']));

    // Once Desktop keys are released, a viewport touch switches cleanly to Touch.
    win.fire('keyup', { code: 'KeyW' });
    win.fire('keyup', { code: 'KeyD' });
    const idleRes = recordInputAndResetInactive(selector, 'touch', resetters, {
      intentional: false,
      hasActiveDesktopKeys: desktopHandle.hasHeldDrivingKeys(),
    });
    expect(idleRes.active).toBe('touch');
    expect(idleRes.switched).toBe(true);

    desktopHandle.dispose();
  });
});
