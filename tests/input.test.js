import { describe, it, expect } from 'vitest';
import { cameraOffsetFor, CAMERA_PRESETS } from '../src/input.js';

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
