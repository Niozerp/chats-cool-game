import { describe, expect, it } from 'vitest';
import { createBreakablesState, resolveCarBreakableCollisions } from '../src/game/breakables.js';
import { createCarOnSphere, stepCarElevation } from '../src/game/carModel.js';
import {
  createCheckpointSnapshot,
  normalizeCheckpoint,
  restoreCarFromCheckpoint,
} from '../src/game/checkpoint.js';
import { createPlayerOnSphere, stepVertical, PLAYER_MAX_STEP_UP } from '../src/game/player.js';
import { resolvePlayerObstacleCollision } from '../src/game/simulation.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';
import { sampleVerticalSurfaceHeight } from '../src/game/verticalSurface.js';
import {
  PLAYER_COLLISION_RADIUS,
  createYardSpec,
  resolveCarYardCollision,
} from '../src/game/yard.js';

describe('collision, physics, and elevation fixes', () => {
  const northPole = { x: 0, y: 1, z: 0 };
  const forwardZ = { x: 0, y: 0, z: 1 };

  it('resolves on-foot player solid obstacle collisions (props, trees, parked cars)', () => {
    const obsPos = moveOnSphere(northPole, { x: 0, y: 0, z: 1.0 }, PLANET_RADIUS);
    const player = createPlayerOnSphere(northPole, forwardZ);
    const layout = {
      solidProps: [{ pos: obsPos, radius: 1.2, kind: 'rock' }],
    };

    const res = resolvePlayerObstacleCollision(player, layout, PLANET_RADIUS);
    expect(res.collided).toBe(true);
    expect(res.kind).toBe('rock');
    expect(greatCircleDistance(player.pos, obsPos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      PLAYER_COLLISION_RADIUS + 1.2 - 1e-3,
    );

    // Elevated player on Story 2/3 skips ground-level obstacles underneath.
    const elevatedPlayer = createPlayerOnSphere(northPole, forwardZ);
    elevatedPlayer.y = 5.6;
    const elevRes = resolvePlayerObstacleCollision(elevatedPlayer, layout, PLANET_RADIUS);
    expect(elevRes.collided).toBe(false);
  });

  it('isolates elevated cars from ground-level yards and breakables', () => {
    const yard = createYardSpec({
      id: 'yard-1',
      gatePos: northPole,
      gateForward: forwardZ,
      gateToDoor: 10,
    });
    const groundCar = createCarOnSphere(yard.center, forwardZ);
    groundCar.elevationOffset = 0;
    expect(resolveCarYardCollision(groundCar, [yard], PLANET_RADIUS).collided).toBe(true);

    const elevatedCar = createCarOnSphere(yard.center, forwardZ);
    elevatedCar.elevationOffset = 5.6;
    expect(resolveCarYardCollision(elevatedCar, [yard], PLANET_RADIUS).collided).toBe(false);

    const breakables = createBreakablesState(
      [{ id: 'crate-1', kind: 'crate', asset: 'crate-small', pos: yard.center, radius: 0.85 }],
      42,
    );
    const elevBreak = resolveCarBreakableCollisions(elevatedCar, breakables, {
      planetRadius: PLANET_RADIUS,
    });
    expect(elevBreak.broken).toHaveLength(0);

    const groundCar2 = createCarOnSphere(yard.center, forwardZ);
    groundCar2.elevationOffset = 0;
    const groundBreak = resolveCarBreakableCollisions(groundCar2, breakables, {
      planetRadius: PLANET_RADIUS,
    });
    expect(groundBreak.broken).toHaveLength(1);
  });

  it('prevents falling cars/players from tunneling through ramps above h + 2.5', () => {
    const layout = {
      verticalLandmarks: [
        {
          id: 'vl-1',
          center: northPole,
          forward: forwardZ,
          exclusionRadius: 32,
          ramp: {
            z: 0,
            width: 8,
            startX: 20,
            endX: -20,
            startHeight: 0,
            endHeight: 5.6,
          },
        },
      ],
    };

    // At center (lx=0, lz=0), ramp height is 2.8m. Falling from 10m must still detect the ramp.
    const surf = sampleVerticalSurfaceHeight(layout, northPole, 10.0, PLANET_RADIUS);
    expect(surf.onStructure).toBe(true);
    expect(surf.surfaceKind).toBe('ramp');
    expect(surf.heightOffset).toBeCloseTo(2.8, 3);

    const car = createCarOnSphere(northPole, forwardZ);
    car.elevationOffset = 10.0;
    car.elevationVy = -18;
    for (let i = 0; i < 60; i++) {
      stepCarElevation(car, layout, 1 / 60, PLANET_RADIUS);
    }
    expect(car.elevationOffset).toBeCloseTo(2.8, 2);
    expect(car.onVerticalStructure).toBe(true);
  });

  it('caps on-foot single-tick step-up so walking sideways into a ramp does not teleport up', () => {
    const player = createPlayerOnSphere(northPole, forwardZ);
    player.y = 0;
    player.airborne = false;

    // Trying to step up 2.0m in one tick (> PLAYER_MAX_STEP_UP) is blocked.
    stepVertical(player, 1 / 60, { groundHeight: 2.0 });
    expect(player.y).toBe(0);

    // Gentle ramp climb within PLAYER_MAX_STEP_UP succeeds.
    stepVertical(player, 1 / 60, { groundHeight: PLAYER_MAX_STEP_UP * 0.5 });
    expect(player.y).toBeCloseTo(PLAYER_MAX_STEP_UP * 0.5, 4);
  });

  it('persists and restores player.y and car.elevationOffset in checkpoints', () => {
    const player = createPlayerOnSphere(northPole, forwardZ);
    player.y = 5.6;
    const car = createCarOnSphere(northPole, forwardZ);
    car.id = 'starter';
    car.elevationOffset = 11.2;

    const snap = createCheckpointSnapshot({
      seed: 12345,
      runTime: 42,
      driving: true,
      player,
      car,
      delivery: { sequence: 1, completedCount: 0, cash: 50, stars: 0, xp: 0 },
    });
    expect(snap.player.y).toBe(5.6);
    expect(snap.car.elevationOffset).toBe(11.2);

    const normalized = normalizeCheckpoint(JSON.parse(JSON.stringify(snap)));
    expect(normalized.player.y).toBe(5.6);
    expect(normalized.car.elevationOffset).toBe(11.2);

    const targetCar = createCarOnSphere(northPole, forwardZ);
    targetCar.id = 'starter';
    targetCar.elevationOffset = 0;
    const restored = restoreCarFromCheckpoint(normalized, [targetCar]);
    expect(restored.elevationOffset).toBe(11.2);
    expect(restored.onVerticalStructure).toBe(true);
  });
});
