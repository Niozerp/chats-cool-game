import { describe, it, expect } from 'vitest';
import {
  createStatsRecord,
  createRunStats,
  serializeStats,
  deserializeStats,
  stepLevelTimer,
  recordShotFired,
  recordShotHit,
  isOnRoad,
  hitStaticProp,
  stepDrivingStats,
  recordLevelCompletion,
  averageCompletionTime,
  accuracyPercent,
  onRoadPercent,
  drivingScore,
  formatTime,
  COLLISION_COOLDOWN,
} from '../src/stats.js';

describe('stats logic', () => {
  it('counts up level timer and computes average/best completion times', () => {
    const overall = createStatsRecord();
    expect(averageCompletionTime(overall)).toBeNull();

    const run1 = createRunStats();
    stepLevelTimer(run1, 10);
    stepLevelTimer(run1, 5.5);
    expect(run1.elapsed).toBeCloseTo(15.5, 5);
    recordLevelCompletion(overall, run1);

    const run2 = createRunStats();
    stepLevelTimer(run2, 24.5);
    recordLevelCompletion(overall, run2);

    expect(overall.levelsCompleted).toBe(2);
    expect(averageCompletionTime(overall)).toBeCloseTo(20, 5);
    expect(overall.bestCompletionTime).toBeCloseTo(15.5, 5);
  });

  it('tracks accuracy percentage across shots fired and hits', () => {
    const overall = createStatsRecord();
    const run = createRunStats();
    expect(accuracyPercent(overall)).toBeNull();

    recordShotFired(overall, run);
    recordShotFired(overall, run);
    recordShotFired(overall, run);
    recordShotHit(overall, run, 2);

    expect(accuracyPercent(overall)).toBe(66.7);
    expect(accuracyPercent(run)).toBe(66.7);

    // Hits can never exceed shots fired
    recordShotHit(overall, run, 10);
    expect(accuracyPercent(overall)).toBe(100);
  });

  it('detects on-road positions along both z and x road axes', () => {
    const zBounds = { minX: -10, maxX: 10, minZ: -20, maxZ: 20 };
    expect(isOnRoad(0, 0, zBounds, 'z')).toBe(true);
    expect(isOnRoad(5.9, 10, zBounds, 'z')).toBe(true);
    expect(isOnRoad(7.5, 10, zBounds, 'z')).toBe(false);
    expect(isOnRoad(-8, -5, zBounds, 'z')).toBe(false);

    const xBounds = { minX: 10, maxX: 34, minZ: 20, maxZ: 40 };
    expect(isOnRoad(20, 30, xBounds, 'x')).toBe(true);
    expect(isOnRoad(20, 35.5, xBounds, 'x')).toBe(true);
    expect(isOnRoad(20, 38, xBounds, 'x')).toBe(false);
  });

  it('detects collisions with curbside props while ignoring road tiles', () => {
    const props = [
      { name: 'roadStraight', x: 0, z: 0 },
      { name: 'tree-large', x: -8.5, z: 3 },
      { name: 'planter', x: 8.5, z: 6 },
    ];
    expect(hitStaticProp(0, 0, props)).toBe(false);
    expect(hitStaticProp(-8.0, 3.2, props)).toBe(true);
    expect(hitStaticProp(8.5, 6.0, props)).toBe(true);
    expect(hitStaticProp(2, 6, props)).toBe(false);
  });

  it('scores driving based on on-road time and collisions with cooldown', () => {
    const overall = createStatsRecord();
    const run = createRunStats();
    expect(drivingScore(overall)).toBeNull();
    expect(onRoadPercent(overall)).toBeNull();

    // 10s clean on-road driving -> 100%
    for (let i = 0; i < 10; i++) {
      stepDrivingStats(overall, run, { dt: 1, speed: 10, onRoad: true, collided: false });
    }
    expect(onRoadPercent(overall)).toBe(100);
    expect(drivingScore(overall)).toBe(100);

    // Rapid wall-scraping within cooldown only counts once
    expect(stepDrivingStats(overall, run, { dt: 0.1, speed: 5, onRoad: false, collided: true })).toBe(true);
    expect(stepDrivingStats(overall, run, { dt: 0.1, speed: 5, onRoad: false, collided: true })).toBe(false);
    expect(overall.collisions).toBe(1);

    // After cooldown expires, another bump counts
    stepDrivingStats(overall, run, { dt: COLLISION_COOLDOWN, speed: 5, onRoad: true, collided: false });
    expect(stepDrivingStats(overall, run, { dt: 0.1, speed: 5, onRoad: true, collided: true })).toBe(true);
    expect(overall.collisions).toBe(2);

    const scoreAfterCollisions = drivingScore(overall);
    expect(scoreAfterCollisions).toBeGreaterThan(0);
    expect(scoreAfterCollisions).toBeLessThan(100);
  });

  it('round-trips stats serialization and handles corrupt input safely', () => {
    const overall = createStatsRecord();
    const run = createRunStats();
    stepLevelTimer(run, 18.2);
    recordShotFired(overall, run);
    recordShotHit(overall, run, 1);
    stepDrivingStats(overall, run, { dt: 5, speed: 12, onRoad: true, collided: false });
    recordLevelCompletion(overall, run);

    const restored = deserializeStats(serializeStats(overall));
    expect(restored).toEqual(overall);

    expect(deserializeStats('')).toEqual(createStatsRecord());
    expect(deserializeStats('{bad json')).toEqual(createStatsRecord());
  });

  it('formats elapsed times cleanly', () => {
    expect(formatTime(null)).toBe('—');
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(14.36)).toBe('0:14.3');
    expect(formatTime(65.2)).toBe('1:05.2');
  });
});
