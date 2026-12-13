import { describe, it, expect } from 'vitest';
import { PLANET_RADIUS, localFrame, moveOnSphere, rotateInTangentPlane } from '../src/game/sphere.js';
import {
  BEACON_HEIGHT,
  computeCompass,
  formatDistance,
  compassScreenPosition,
  beaconVisibilityDistance,
  isBeaconVisibleOverHorizon,
} from '../src/ui/navigation.js';

function offset(vec, meters) {
  return { x: vec.x * meters, y: vec.y * meters, z: vec.z * meters };
}

describe('Navigation compass and Beacon math (ticket #48)', () => {
  it('computes compass bearing and distance for ahead, right, behind, and left targets', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const viewForward = { x: 0, y: 0, z: 1 };
    const frame = localFrame(origin, viewForward);

    const ahead = moveOnSphere(origin, offset(frame.forward, 600), PLANET_RADIUS);
    const right = moveOnSphere(origin, offset(frame.right, 800), PLANET_RADIUS);
    const behind = moveOnSphere(origin, offset(frame.forward, -1200), PLANET_RADIUS);
    const left = moveOnSphere(origin, offset(frame.right, -450), PLANET_RADIUS);

    const cAhead = computeCompass(origin, viewForward, ahead, PLANET_RADIUS);
    expect(cAhead.bearing).toBeCloseTo(0, 5);
    expect(cAhead.distance).toBeCloseTo(600, 1);

    const cRight = computeCompass(origin, viewForward, right, PLANET_RADIUS);
    expect(cRight.bearing).toBeCloseTo(Math.PI / 2, 5);
    expect(cRight.distance).toBeCloseTo(800, 1);

    const cBehind = computeCompass(origin, viewForward, behind, PLANET_RADIUS);
    expect(Math.abs(cBehind.bearing)).toBeCloseTo(Math.PI, 5);
    expect(cBehind.distance).toBeCloseTo(1200, 1);

    const cLeft = computeCompass(origin, viewForward, left, PLANET_RADIUS);
    expect(cLeft.bearing).toBeCloseTo(-Math.PI / 2, 5);
    expect(cLeft.distance).toBeCloseTo(450, 1);
  });

  it('updates compass bearing as the player turns around local up', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const viewForward = { x: 0, y: 0, z: 1 };
    const frame = localFrame(origin, viewForward);
    const target = moveOnSphere(origin, offset(frame.forward, 1000), PLANET_RADIUS);

    // Turn 90 deg left (CCW around up): target ahead is now to the player's right (+PI/2).
    const turnedLeft = rotateInTangentPlane(viewForward, origin, Math.PI / 2);
    expect(computeCompass(origin, turnedLeft, target, PLANET_RADIUS).bearing).toBeCloseTo(Math.PI / 2, 5);

    // Turn 45 deg right (CW around up): target ahead is now 45 deg to the player's left (-PI/4).
    const turnedRight = rotateInTangentPlane(viewForward, origin, -Math.PI / 4);
    expect(computeCompass(origin, turnedRight, target, PLANET_RADIUS).bearing).toBeCloseTo(-Math.PI / 4, 5);
  });

  it('formats meters below 1 km and kilometers from 1 km upward', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(423.4)).toBe('423 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(999.6)).toBe('1.0 km');
    expect(formatDistance(1450)).toBe('1.5 km');
    expect(formatDistance(2500)).toBe('2.5 km');
  });

  it('places the compass arrow on the inset screen edge matching the bearing', () => {
    const insets = { left: 48, right: 48, top: 96, bottom: 48 };
    const top = compassScreenPosition(0, 1000, 600, insets);
    expect(top.edge).toBe('top');
    expect(top.x).toBeCloseTo(500, 3);
    expect(top.y).toBeCloseTo(96, 3);

    const right = compassScreenPosition(Math.PI / 2, 1000, 600, insets);
    expect(right.edge).toBe('right');
    expect(right.x).toBeCloseTo(952, 3);
    expect(right.y).toBeCloseTo(300, 3);

    const bottom = compassScreenPosition(Math.PI, 1000, 600, insets);
    expect(bottom.edge).toBe('bottom');
    expect(bottom.x).toBeCloseTo(500, 3);
    expect(bottom.y).toBeCloseTo(552, 3);

    const left = compassScreenPosition(-Math.PI / 2, 1000, 600, insets);
    expect(left.edge).toBe('left');
    expect(left.x).toBeCloseTo(48, 3);
    expect(left.y).toBeCloseTo(300, 3);
  });

  it('makes a 200 m Beacon visible from about 900 m over the Planet horizon and hides it beyond', () => {
    expect(BEACON_HEIGHT).toBe(200);
    // Exact great-circle arc: R * (acos(R/(R+10)) + acos(R/(R+200))) ~= 908 m at desktop chase height.
    const maxVis = beaconVisibilityDistance(10, PLANET_RADIUS, BEACON_HEIGHT);
    expect(maxVis).toBeGreaterThan(880);
    expect(maxVis).toBeLessThan(930);

    const origin = { x: 0, y: 1, z: 0 };
    const frame = localFrame(origin, { x: 0, y: 0, z: 1 });
    const at880m = moveOnSphere(origin, offset(frame.forward, 880), PLANET_RADIUS);
    const at950m = moveOnSphere(origin, offset(frame.forward, 950), PLANET_RADIUS);

    expect(isBeaconVisibleOverHorizon(origin, at880m, 10, PLANET_RADIUS)).toBe(true);
    expect(isBeaconVisibleOverHorizon(origin, at950m, 10, PLANET_RADIUS)).toBe(false);
  });
});
