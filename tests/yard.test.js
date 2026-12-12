import { describe, it, expect } from 'vitest';
import {
  GATE_TO_DOOR_MIN,
  GATE_TO_DOOR_MAX,
  YARD_HALF_WIDTH,
  GATE_WIDTH,
  DROP_OFF_RADIUS,
  createYardSpec,
  toYardLocal,
  isInsideYard,
  isInDropOffZone,
  resolveCarYardCollision,
  resolvePlayerYardCollision,
} from '../src/game/yard.js';
import { createCarOnSphere, stepCarOnSphere } from '../src/game/carModel.js';
import { createPlayerOnSphere, stepPlayerOnSphere } from '../src/game/player.js';
import { PLANET_RADIUS, greatCircleDistance, localFrame, moveOnSphere } from '../src/game/sphere.js';

function makeSampleYard(gatePos = { x: 0, y: 1, z: 0 }, gateForward = { x: 0, y: 0, z: 1 }, gateToDoor = 14) {
  return createYardSpec({
    id: 'customer-test-0',
    location: 'town',
    townId: 'town-0',
    gatePos,
    gateForward,
    gateToDoor,
    houseAsset: 'building-type-a',
    customerAsset: 'character-b',
  });
}

describe('Customers and fenced Yards (ticket #46)', () => {
  it('places gate, door, Drop-off zone, house, fences, and path inside 10-20 m gate-to-door bounds', () => {
    const yard = makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 15);
    const dist = greatCircleDistance(yard.gatePos, yard.doorPos, PLANET_RADIUS);
    expect(dist).toBeCloseTo(15, 2);
    expect(dist).toBeGreaterThanOrEqual(GATE_TO_DOOR_MIN);
    expect(dist).toBeLessThanOrEqual(GATE_TO_DOOR_MAX);
    expect(yard.halfWidth).toBe(YARD_HALF_WIDTH);
    expect(yard.gateWidth).toBe(GATE_WIDTH);
    expect(yard.dropOffRadius).toBe(DROP_OFF_RADIUS);
    expect(isInsideYard(yard, yard.doorPos)).toBe(true);
    expect(isInsideYard(yard, yard.roadApproachPos)).toBe(false);
    expect(isInDropOffZone(yard.doorPos, yard)).toBe(true);
    expect(isInDropOffZone(yard.gatePos, yard)).toBe(false);
    expect(yard.fences.length).toBeGreaterThanOrEqual(12);
    expect(yard.paths.length).toBeGreaterThanOrEqual(3);
    expect(yard.gatePosts).toHaveLength(2);
    // Back fence must sit behind the house, never cutting between the door and the house.
    const doorLocal = toYardLocal(yard, yard.doorPos);
    const houseLocal = toYardLocal(yard, yard.housePos);
    for (const seg of yard.fences) {
      const { lx, lz } = toYardLocal(yard, seg.pos);
      const cutsDoor = Math.abs(lx) < yard.halfWidth - 0.5 && lz > houseLocal.lz && lz < doorLocal.lz;
      expect(cutsDoor).toBe(false);
    }
  });

  it('rejects gateToDoor outside [10, 20] m', () => {
    expect(() => makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 9.5)).toThrow(RangeError);
    expect(() => makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 20.5)).toThrow(RangeError);
  });

  it('blocks the Car at the gate and along every side fence', () => {
    const yard = makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 14);
    // Drive straight at the gate from roadApproachPos toward the door.
    const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
    const car = createCarOnSphere(yard.roadApproachPos, intoGate);
    let hitCount = 0;
    for (let i = 0; i < 180; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, 1 / 60);
      const res = resolveCarYardCollision(car, [yard]);
      if (res.collided) hitCount++;
      expect(isInsideYard(yard, car.pos)).toBe(false);
    }
    expect(hitCount).toBeGreaterThan(0);
    expect(isInDropOffZone(car.pos, yard)).toBe(false);

    // Also verify side fence blocks the Car.
    const frame = localFrame(yard.center, yard.forward);
    const sideStart = moveOnSphere(yard.center, {
      x: frame.right.x * (yard.halfWidth + 5),
      y: frame.right.y * (yard.halfWidth + 5),
      z: frame.right.z * (yard.halfWidth + 5),
    }, PLANET_RADIUS);
    const sideCar = createCarOnSphere(sideStart, { x: -frame.right.x, y: -frame.right.y, z: -frame.right.z });
    let sideHits = 0;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(sideCar, { throttle: 1, steer: 0, handbrake: false }, 1 / 60);
      if (resolveCarYardCollision(sideCar, [yard]).collided) sideHits++;
      expect(isInsideYard(yard, sideCar.pos)).toBe(false);
    }
    expect(sideHits).toBeGreaterThan(0);
  });

  it('passes the player On foot cleanly through the gate to the Drop-off zone and back out', () => {
    const yard = makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 15);
    const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
    const player = createPlayerOnSphere(yard.roadApproachPos, intoGate);

    let reachedDropOff = false;
    for (let i = 0; i < 360; i++) {
      stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, intoGate);
      const res = resolvePlayerYardCollision(player, [yard]);
      expect(res.collided).toBe(false);
      if (isInDropOffZone(player.pos, yard)) {
        reachedDropOff = true;
        break;
      }
    }
    expect(reachedDropOff).toBe(true);
    expect(isInsideYard(yard, player.pos)).toBe(true);

    // Walk back out through the gate.
    let exitedYard = false;
    for (let i = 0; i < 360; i++) {
      stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, yard.forward);
      resolvePlayerYardCollision(player, [yard]);
      if (!isInsideYard(yard, player.pos)) {
        exitedYard = true;
        break;
      }
    }
    expect(exitedYard).toBe(true);
  });

  it('blocks the player On foot at the solid fence wings away from the gate', () => {
    const yard = makeSampleYard({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 14);
    const frame = localFrame(yard.center, yard.forward);
    // Approach the front-right fence wing at lx = +5 m (well outside the +/-1.6 m gate).
    const wingStart = moveOnSphere(yard.center, {
      x: frame.right.x * 5 + frame.forward.x * (yard.halfDepth + 3),
      y: frame.right.y * 5 + frame.forward.y * (yard.halfDepth + 3),
      z: frame.right.z * 5 + frame.forward.z * (yard.halfDepth + 3),
    }, PLANET_RADIUS);
    const intoFence = { x: -frame.forward.x, y: -frame.forward.y, z: -frame.forward.z };
    const player = createPlayerOnSphere(wingStart, intoFence);
    let blocked = false;
    for (let i = 0; i < 180; i++) {
      stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, intoFence);
      if (resolvePlayerYardCollision(player, [yard]).collided) blocked = true;
      expect(isInsideYard(yard, player.pos)).toBe(false);
    }
    expect(blocked).toBe(true);
  });

  it('works identically at the equator and south pole of the sphere', () => {
    for (const [pos, fwd] of [
      [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }],
      [{ x: 0, y: -1, z: 0 }, { x: 1, y: 0, z: 0 }],
    ]) {
      const yard = makeSampleYard(pos, fwd, 12);
      const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
      const car = createCarOnSphere(yard.roadApproachPos, intoGate);
      for (let i = 0; i < 120; i++) {
        stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, 1 / 60);
        resolveCarYardCollision(car, [yard]);
        expect(isInsideYard(yard, car.pos)).toBe(false);
      }
      const player = createPlayerOnSphere(yard.roadApproachPos, intoGate);
      let reached = false;
      for (let i = 0; i < 300; i++) {
        stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, intoGate);
        resolvePlayerYardCollision(player, [yard]);
        if (isInDropOffZone(player.pos, yard)) { reached = true; break; }
      }
      expect(reached).toBe(true);
    }
  });
});
