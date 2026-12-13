import { describe, it, expect } from 'vitest';
import {
  cameraOffsetFor,
  CAMERA_PRESETS,
  CONTROLS_MODES,
  CONTROLS_SETTING_KEY,
  createInputSelector,
  activeBackend,
  recordInput,
  recordInputAndResetInactive,
  setControlsSetting,
  setControlsSettingAndResetInactive,
  syncInputForMenuTransition,
  loadControlsSetting,
  saveControlsSetting,
} from '../src/input/input.js';
import { shortestAngle, nearestTarget, resolveGunAim } from '../src/input/aim.js';

describe('cameraOffsetFor', () => {
  it('gives the desktop camera greater height and distance than touch', () => {
    const desktopDrive = cameraOffsetFor('desktop', true);
    const touchDrive = cameraOffsetFor('touch', true);
    expect(desktopDrive.height).toBeGreaterThan(touchDrive.height);
    expect(desktopDrive.dist).toBeGreaterThan(touchDrive.dist);

    const desktopFoot = cameraOffsetFor('desktop', false);
    const touchFoot = cameraOffsetFor('touch', false);
    expect(desktopFoot.height).toBeGreaterThan(touchFoot.height);
    expect(desktopFoot.dist).toBeGreaterThan(touchFoot.dist);
  });

  it('drops lower and closer On foot than while driving, per backend', () => {
    for (const backend of ['desktop', 'touch', 'gamepad']) {
      const drive = cameraOffsetFor(backend, true);
      const foot = cameraOffsetFor(backend, false);
      expect(foot.height).toBeLessThan(drive.height);
      expect(foot.dist).toBeLessThan(drive.dist);
    }
  });

  it('exposes presets for all three backends and both states', () => {
    expect(cameraOffsetFor('desktop', true)).toEqual(CAMERA_PRESETS.desktop.driving);
    expect(cameraOffsetFor('desktop', false)).toEqual(CAMERA_PRESETS.desktop.onFoot);
    expect(cameraOffsetFor('touch', true)).toEqual(CAMERA_PRESETS.touch.driving);
    expect(cameraOffsetFor('touch', false)).toEqual(CAMERA_PRESETS.touch.onFoot);
    expect(cameraOffsetFor('gamepad', true)).toEqual(CAMERA_PRESETS.gamepad.driving);
    expect(cameraOffsetFor('gamepad', false)).toEqual(CAMERA_PRESETS.gamepad.onFoot);
    expect(CAMERA_PRESETS.gamepad).toEqual(CAMERA_PRESETS.desktop);
  });
});

describe('input backend selection and Controls setting (ticket #41)', () => {
  it('in Auto mode, starts from coarse pointer hint and follows the most recent input type', () => {
    const sel = createInputSelector({ initialCoarse: false, setting: 'auto' });
    expect(activeBackend(sel)).toBe('desktop');
    expect(recordInput(sel, 'touch')).toBe('touch');
    expect(activeBackend(sel)).toBe('touch');
    expect(recordInput(sel, 'desktop')).toBe('desktop');
    expect(activeBackend(sel)).toBe('desktop');

    const phone = createInputSelector({ initialCoarse: true, setting: 'auto' });
    expect(activeBackend(phone)).toBe('touch');
  });

  it('Touch, Desktop, and Gamepad settings override automatic switching', () => {
    const sel = createInputSelector({ initialCoarse: false, setting: 'touch' });
    expect(activeBackend(sel)).toBe('touch');
    expect(recordInput(sel, 'desktop')).toBe('touch');

    expect(setControlsSetting(sel, 'desktop')).toBe('desktop');
    expect(recordInput(sel, 'touch')).toBe('desktop');

    expect(setControlsSetting(sel, 'gamepad')).toBe('gamepad');
    expect(recordInput(sel, 'touch')).toBe('gamepad');

    // Returning to Auto resumes the most recent real input type
    expect(setControlsSetting(sel, 'auto')).toBe('touch');
    expect(recordInput(sel, 'gamepad')).toBe('gamepad');
    expect(activeBackend(sel)).toBe('gamepad');
  });

  it('ignores invalid settings and invalid input kinds while accepting gamepad', () => {
    expect(CONTROLS_MODES).toEqual(['auto', 'touch', 'desktop', 'gamepad']);
    const validGamepad = createInputSelector({ initialCoarse: false, setting: 'gamepad' });
    expect(validGamepad.setting).toBe('gamepad');
    expect(activeBackend(validGamepad)).toBe('gamepad');

    const sel = createInputSelector({ initialCoarse: false, setting: 'joystick' });
    expect(sel.setting).toBe('auto');
    setControlsSetting(sel, 'invalid');
    expect(sel.setting).toBe('auto');
    recordInput(sel, 'unknown');
    expect(activeBackend(sel)).toBe('desktop');
  });

  it('resets outgoing backend on 3-backend switches and menu transitions while preserving Desktop palm-touch guard', () => {
    const sel = createInputSelector({ initialCoarse: false, setting: 'auto' });
    const cleared = [];
    const resetters = {
      desktop: () => cleared.push('desktop'),
      touch: () => cleared.push('touch'),
      gamepad: () => cleared.push('gamepad'),
    };

    // Palm-touch while holding Desktop driving keys is ignored.
    const palm = recordInputAndResetInactive(sel, 'touch', resetters, {
      intentional: false,
      hasActiveDesktopKeys: true,
    });
    expect(palm).toEqual({ active: 'desktop', switched: false, cleared: null });
    expect(cleared).toEqual([]);

    // Gamepad activity switches from desktop and resets desktop.
    const toGp = recordInputAndResetInactive(sel, 'gamepad', resetters);
    expect(toGp).toEqual({ active: 'gamepad', switched: true, cleared: 'desktop' });
    expect(cleared).toEqual(['desktop']);

    // Switching from gamepad to touch resets gamepad.
    const toTouch = recordInputAndResetInactive(sel, 'touch', resetters, { intentional: true });
    expect(toTouch).toEqual({ active: 'touch', switched: true, cleared: 'gamepad' });
    expect(cleared).toEqual(['desktop', 'gamepad']);

    // Manual setting change to gamepad resets touch.
    const lockGp = setControlsSettingAndResetInactive(sel, 'gamepad', resetters);
    expect(lockGp).toEqual({ active: 'gamepad', switched: true, cleared: 'touch' });

    // Menu transitions reset desktop, touch, and gamepad.
    cleared.length = 0;
    const tr = syncInputForMenuTransition('playing', 'paused', resetters);
    expect(tr.reset).toBe(true);
    expect(cleared).toEqual(['desktop', 'touch', 'gamepad']);
  });

  it('persists and loads the Controls setting via storage', () => {
    const store = new Map();
    const storage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    expect(loadControlsSetting(storage)).toBe('auto');
    saveControlsSetting('touch', storage);
    expect(JSON.parse(store.get(CONTROLS_SETTING_KEY))).toMatchObject({
      schemaVersion: 2,
      controls: 'touch',
    });
    expect(loadControlsSetting(storage)).toBe('touch');
    saveControlsSetting('desktop', storage);
    expect(loadControlsSetting(storage)).toBe('desktop');
    saveControlsSetting('gamepad', storage);
    expect(loadControlsSetting(storage)).toBe('gamepad');
    store.set(CONTROLS_SETTING_KEY, 'corrupt');
    expect(loadControlsSetting(storage)).toBe('auto');
  });
});

describe('resolveGunAim: 360 aim and nearest-target rule (ticket #41)', () => {
  const body = { x: 0, z: 0, heading: 0 };
  const origin = { x: 0, z: 0 };

  it('allows full 360-degree aim from the Car with no forward arc clamp', () => {
    // Screen-down on the aim stick (aimYaw = Math.PI) at viewYaw 0 aims straight behind (-z).
    const cmd = { aimPoint: null, aimYaw: Math.PI, aimActive: true, fire: true };
    const aim = resolveGunAim(cmd, body, origin, [], 0);
    expect(Math.abs(shortestAngle(0, aim.yaw))).toBeCloseTo(Math.PI, 4);
    expect(Math.abs(aim.turretYawOffset)).toBeCloseTo(Math.PI, 4);
    expect(aim.source).toBe('stick');
    expect(aim.fire).toBe(true);

    // Screen-right on the aim stick (aimYaw = Math.PI / 2) at viewYaw 0 aims world -x (yaw = -PI/2).
    const rightCmd = { aimPoint: null, aimYaw: Math.PI / 2, aimActive: true, fire: true };
    const rightAim = resolveGunAim(rightCmd, body, origin, [], 0);
    expect(shortestAngle(0, rightAim.yaw)).toBeCloseTo(-Math.PI / 2, 4);
    expect(rightAim.turretYawOffset).toBeCloseTo(-Math.PI / 2, 4);
  });

  it('hands the Gun to the nearest target and fires when aim is not active', () => {
    const targets = [
      { x: 0, z: 25 },
      { x: -10, z: 0 }, // nearest: 10m to world -x (yaw = -PI/2)
      { x: 0, z: -18 },
    ];
    expect(nearestTarget(origin, targets)).toEqual({ x: -10, z: 0 });

    const cmd = { aimPoint: null, aimYaw: null, aimActive: false, fire: false };
    const aim = resolveGunAim(cmd, body, origin, targets, 0);
    expect(aim.source).toBe('nearest');
    expect(aim.yaw).toBeCloseTo(-Math.PI / 2, 4);
    expect(aim.turretYawOffset).toBeCloseTo(-Math.PI / 2, 4);
    expect(aim.fire).toBe(true);
    expect(aim.targetPoint).toEqual({ x: -10, z: 0 });
  });

  it('falls back to body heading when aim is inactive and there are no targets', () => {
    const cmd = { aimPoint: null, aimYaw: null, aimActive: false, fire: false };
    const aim = resolveGunAim(cmd, { x: 0, z: 0, heading: 0.7 }, origin, [], 0);
    expect(aim.source).toBe('heading');
    expect(aim.yaw).toBeCloseTo(0.7, 4);
    expect(aim.turretYawOffset).toBe(0);
    expect(aim.fire).toBe(false);
  });

  it('aims at cursor ground point when aimPoint is present', () => {
    const cmd = { aimPoint: { x: 0, z: -12 }, aimYaw: null, aimActive: true, fire: true };
    const aim = resolveGunAim(cmd, body, origin, [{ x: 5, z: 5 }], 0);
    expect(aim.source).toBe('cursor');
    expect(Math.abs(shortestAngle(0, aim.yaw))).toBeCloseTo(Math.PI, 4);
    expect(aim.targetPoint).toEqual({ x: 0, z: -12 });
    expect(aim.fire).toBe(true);
  });
});
