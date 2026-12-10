import { describe, it, expect } from 'vitest';
import { createGameCommands, cameraOffsetFor, CAMERA_PRESETS } from '../src/input.js';

describe('createGameCommands', () => {
  it('returns neutral shared game commands', () => {
    const cmd = createGameCommands();
    expect(cmd).toEqual({
      drive: { throttle: 0, steer: 0, handbrake: false },
      walk: { moveX: 0, moveZ: 0 },
      aimPoint: null,
      aimYaw: null,
      aimActive: false,
      fire: false,
      action: false,
      jump: false,
    });
  });
});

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

  it('exposes presets for both backends and both states', () => {
    expect(cameraOffsetFor('desktop', true)).toEqual(CAMERA_PRESETS.desktop.driving);
    expect(cameraOffsetFor('desktop', false)).toEqual(CAMERA_PRESETS.desktop.onFoot);
    expect(cameraOffsetFor('touch', true)).toEqual(CAMERA_PRESETS.touch.driving);
    expect(cameraOffsetFor('touch', false)).toEqual(CAMERA_PRESETS.touch.onFoot);
  });
});
