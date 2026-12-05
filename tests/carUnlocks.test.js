import { describe, it, expect } from 'vitest';
import { generateLevel, DEFAULT_WORLD_SEED } from '../src/generator.js';
import {
  checkLevel,
  checkSolvableWithOwnedCars,
  requiredSpineScore,
  ceilingForOwnedCars,
  CEILING_ON_FOOT,
  CEILING_ONE_CAR,
  CEILING_TWO_CARS,
} from '../src/generationRules.js';
import {
  BASE_CAR_STATS,
  CAR_VARIANTS,
  carStatsForOwned,
  createCarState,
  stepCar,
} from '../src/carModel.js';

// ---- ticket #23: ceiling-driven Car unlocks ----
// The Generator's gateReward path is the unlock trigger: a Car is granted
// exactly when the next Level's required Spine score exceeds the Ceiling of
// the currently owned Cars. The reward is a stat variant of one of the THREE
// existing archetypes (carModel), never a new archetype. Unlock order must
// keep every Level solvable: CHECK_SOLVABLE_WITH_OWNED_CARS stays green
// across a long generated chain with ownership simulated.

const ARCHETYPES = ['fast', 'heavy', 'drifty'];

describe('unlock trigger (ceiling math decides timing)', () => {
  it('a Level grants a gateReward exactly when the next Level exceeds the owned Ceiling', () => {
    for (let levelIndex = 1; levelIndex <= 12; levelIndex++) {
      for (const ownedCars of [0, 1, 2, 3]) {
        const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars);
        const rewards = level.spine.filter((a) => a.gateReward);
        const needsCar = requiredSpineScore(levelIndex + 1) > ceilingForOwnedCars(ownedCars);
        if (needsCar) {
          expect(rewards.length, `level ${levelIndex} owned ${ownedCars} must reward`).toBe(1);
          // The reward sits on the Spine's final Gate.
          expect(level.spine[level.spine.length - 1].gateReward).toBe(rewards[0].gateReward);
        } else {
          expect(rewards.length, `level ${levelIndex} owned ${ownedCars} must not reward`).toBe(0);
        }
      }
    }
  });

  it('the reward is an archetype from the closed three-archetype set, in earn order', () => {
    for (let levelIndex = 1; levelIndex <= 12; levelIndex++) {
      for (const ownedCars of [0, 1, 2]) {
        const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars);
        for (const area of level.spine) {
          if (area.gateReward !== undefined) {
            expect(ARCHETYPES).toContain(area.gateReward);
            expect(area.gateReward).toBe(ARCHETYPES[ownedCars % 3]);
          }
        }
      }
    }
  });

  it('no magic-cadence reward: below the ceiling thresholds no Level rewards', () => {
    // Levels whose next requirement fits under the owned Ceiling never
    // carry a reward - unlocks come from difficulty pressure, not cadence.
    const early = generateLevel(DEFAULT_WORLD_SEED, 1, 3);
    expect(early.spine.some((a) => a.gateReward)).toBe(false);
  });
});

describe('long-chain solvability with simulated ownership (levels 1-30)', () => {
  it('every generated Level passes all four checks as ownership grows through rewards', () => {
    let ownedCars = 0;
    for (let levelIndex = 1; levelIndex <= 30; levelIndex++) {
      const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars);
      const errors = checkLevel(level, {
        ownedCars,
        previousTotal: requiredSpineScore(levelIndex - 1),
      });
      expect(errors, `level ${levelIndex} owned ${ownedCars}`).toEqual([]);
      // Spine-only check stays green too.
      expect(checkSolvableWithOwnedCars(level, ownedCars)).toEqual([]);
      ownedCars += level.spine.filter((a) => a.gateReward).length;
    }
    // The chain drove ownership up: by level 30 the player owns every archetype.
    expect(ownedCars).toBe(3);
  });

  it('the reward always lands before the Ceiling would make a Level unsolvable', () => {
    let ownedCars = 0;
    for (let levelIndex = 1; levelIndex <= 30; levelIndex++) {
      const level = generateLevel(DEFAULT_WORLD_SEED, levelIndex, ownedCars);
      // The Spine being generated must be completable with the Cars owned
      // entering it - the ceiling is never exceeded inside a Level.
      expect(checkSolvableWithOwnedCars(level, ownedCars)).toEqual([]);
      // And after finishing this Level (collecting its reward), the next
      // Level's requirement fits under the raised Ceiling.
      ownedCars += level.spine.filter((a) => a.gateReward).length;
      expect(requiredSpineScore(levelIndex + 1)).toBeLessThanOrEqual(ceilingForOwnedCars(ownedCars));
    }
  });

  it('each earned Car strictly raises the reachable Ceiling', () => {
    expect(ceilingForOwnedCars(0)).toBe(CEILING_ON_FOOT);
    expect(ceilingForOwnedCars(1)).toBe(CEILING_ONE_CAR);
    expect(ceilingForOwnedCars(1)).toBeGreaterThan(ceilingForOwnedCars(0));
    expect(ceilingForOwnedCars(2)).toBe(CEILING_TWO_CARS);
    expect(ceilingForOwnedCars(2)).toBeGreaterThan(ceilingForOwnedCars(1));
    expect(ceilingForOwnedCars(3)).toBeGreaterThan(ceilingForOwnedCars(2));
  });
});

describe('earned Cars are stat variants of the three archetypes (carModel)', () => {
  it('variants exist only for the closed three-archetype set', () => {
    expect(Object.keys(CAR_VARIANTS).sort()).toEqual([...ARCHETYPES].sort());
  });

  it('owning nothing drives the base stats', () => {
    expect(carStatsForOwned(0)).toBe(BASE_CAR_STATS);
  });

  it('the n-th earned Car is a variant of the n-th archetype in earn order', () => {
    expect(carStatsForOwned(1).archetype).toBe('fast');
    expect(carStatsForOwned(2).archetype).toBe('heavy');
    expect(carStatsForOwned(3).archetype).toBe('drifty');
    // Ownership never exceeds the variant set; beyond three it holds.
    expect(carStatsForOwned(4).archetype).toBe('drifty');
  });

  it('every variant differs from the base stats (a real ceiling raise)', () => {
    for (const name of ARCHETYPES) {
      const v = CAR_VARIANTS[name];
      expect(
        v.maxSpeed !== BASE_CAR_STATS.maxSpeed ||
          v.accel !== BASE_CAR_STATS.accel ||
          v.gripDrift !== BASE_CAR_STATS.gripDrift ||
          v.brake !== BASE_CAR_STATS.brake ||
          v.steerRate !== BASE_CAR_STATS.steerRate,
        `variant ${name} must change at least one stat`
      ).toBe(true);
    }
  });

  it('the earned variant is drivable: stepCar honors its stats', () => {
    const base = createCarState(0, 0, 0);
    const fast = createCarState(0, 0, 0);
    const input = { throttle: 1, steer: 0 };
    for (let i = 0; i < 120; i++) {
      stepCar(base, input, 1 / 60);
      stepCar(fast, input, 1 / 60, carStatsForOwned(1));
    }
    // Same inputs, the earned fast variant travels farther.
    expect(Math.hypot(fast.vx, fast.vz)).toBeGreaterThan(Math.hypot(base.vx, base.vz));
    // And the top speed respects the variant's maxSpeed, not the base cap.
    expect(Math.hypot(fast.vx, fast.vz)).toBeGreaterThan(BASE_CAR_STATS.maxSpeed * 0.9);
  });

  it('default stepCar behavior is unchanged (base stats = shipped constants)', () => {
    const withDefault = createCarState(0, 0, 0);
    const explicit = createCarState(0, 0, 0);
    const input = { throttle: 1, steer: 0.5 };
    for (let i = 0; i < 60; i++) {
      stepCar(withDefault, input, 1 / 60);
      stepCar(explicit, input, 1 / 60, BASE_CAR_STATS);
    }
    expect(withDefault).toEqual(explicit);
  });
});
