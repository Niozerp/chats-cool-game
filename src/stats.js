// Logic layer: player performance stats (speed, accuracy, driving score).
// Pure - no three.js and no DOM. Tracks both the current level run and
// persistent overall totals across sessions.

export const STATS_STORAGE_KEY = 'chat-cool-game-stats-v1';
export const DEFAULT_ROAD_HALF_WIDTH = 6; // half of the 12m roadStraight tile
export const PROP_COLLISION_RADIUS = 1.35; // meters, car-to-curbside-prop bump
export const COLLISION_COOLDOWN = 0.6; // seconds between counted collisions
export const MIN_DRIVING_SPEED = 0.25; // m/s threshold to count active driving
export const COLLISION_WEIGHT_SECONDS = 4; // clean-driving dilution per collision

/**
 * @typedef {{
 *   levelsCompleted: number,
 *   totalCompletionTime: number,
 *   bestCompletionTime: number | null,
 *   shotsFired: number,
 *   shotsHit: number,
 *   driveTime: number,
 *   onRoadTime: number,
 *   collisions: number,
 * }} StatsRecord
 */

/**
 * @typedef {{
 *   elapsed: number,
 *   shotsFired: number,
 *   shotsHit: number,
 *   driveTime: number,
 *   onRoadTime: number,
 *   collisions: number,
 *   collisionCooldown: number,
 * }} RunStats
 */

/**
 * Fresh persistent stats record.
 * @returns {StatsRecord}
 */
export function createStatsRecord() {
  return {
    levelsCompleted: 0,
    totalCompletionTime: 0,
    bestCompletionTime: null,
    shotsFired: 0,
    shotsHit: 0,
    driveTime: 0,
    onRoadTime: 0,
    collisions: 0,
  };
}

/**
 * Fresh per-level run stats, reset when a level starts.
 * @returns {RunStats}
 */
export function createRunStats() {
  return {
    elapsed: 0,
    shotsFired: 0,
    shotsHit: 0,
    driveTime: 0,
    onRoadTime: 0,
    collisions: 0,
    collisionCooldown: 0,
  };
}

function nonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * Serialize a stats record to JSON for localStorage.
 * @param {StatsRecord} stats
 * @returns {string}
 */
export function serializeStats(stats) {
  return JSON.stringify(stats);
}

/**
 * Parse a persisted stats JSON string, falling back cleanly on missing or
 * corrupted data.
 * @param {string} raw
 * @returns {StatsRecord}
 */
export function deserializeStats(raw) {
  const base = createStatsRecord();
  if (!raw || typeof raw !== 'string') return base;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return base;
    const levelsCompleted = Math.floor(nonNeg(data.levelsCompleted));
    const totalCompletionTime = nonNeg(data.totalCompletionTime);
    const best =
      typeof data.bestCompletionTime === 'number' &&
      Number.isFinite(data.bestCompletionTime) &&
      data.bestCompletionTime >= 0
        ? data.bestCompletionTime
        : null;
    const shotsFired = Math.floor(nonNeg(data.shotsFired));
    const shotsHit = Math.min(shotsFired, Math.floor(nonNeg(data.shotsHit)));
    const driveTime = nonNeg(data.driveTime);
    const onRoadTime = Math.min(driveTime, nonNeg(data.onRoadTime));
    const collisions = Math.floor(nonNeg(data.collisions));
    return {
      levelsCompleted,
      totalCompletionTime,
      bestCompletionTime: levelsCompleted > 0 ? best : null,
      shotsFired,
      shotsHit,
      driveTime,
      onRoadTime,
      collisions,
    };
  } catch {
    return base;
  }
}

/**
 * Advance the current level's count-up timer by dt seconds.
 * @param {RunStats} run
 * @param {number} dt
 */
export function stepLevelTimer(run, dt) {
  if (dt > 0 && Number.isFinite(dt)) {
    run.elapsed += dt;
  }
  return run.elapsed;
}

/**
 * Record a fired shot on both overall and current-level stats.
 * @param {StatsRecord} overall
 * @param {RunStats} [run]
 */
export function recordShotFired(overall, run) {
  overall.shotsFired += 1;
  if (run) run.shotsFired += 1;
}

/**
 * Record one or more target hits on both overall and current-level stats.
 * @param {StatsRecord} overall
 * @param {RunStats} [run]
 * @param {number} [count]
 */
export function recordShotHit(overall, run, count = 1) {
  if (count <= 0) return;
  overall.shotsHit = Math.min(overall.shotsFired, overall.shotsHit + count);
  if (run) run.shotsHit = Math.min(run.shotsFired, run.shotsHit + count);
}

/**
 * Check whether position (x, z) lies on the road strip of an Area.
 * @param {number} x
 * @param {number} z
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} bounds
 * @param {'z'|'x'} [roadAxis]
 * @param {number} [roadHalfWidth]
 * @returns {boolean}
 */
export function isOnRoad(x, z, bounds, roadAxis = 'z', roadHalfWidth = DEFAULT_ROAD_HALF_WIDTH) {
  if (!bounds) return false;
  if (roadAxis === 'x') {
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    return x >= bounds.minX && x <= bounds.maxX && Math.abs(z - centerZ) <= roadHalfWidth;
  }
  const centerX = (bounds.minX + bounds.maxX) / 2;
  return z >= bounds.minZ && z <= bounds.maxZ && Math.abs(x - centerX) <= roadHalfWidth;
}

/**
 * Check whether a car at (x, z) collides with any non-road static prop.
 * @param {number} x
 * @param {number} z
 * @param {Array<{ name?: string, x: number, z: number }>} props
 * @param {number} [radius]
 * @returns {boolean}
 */
export function hitStaticProp(x, z, props, radius = PROP_COLLISION_RADIUS) {
  if (!Array.isArray(props) || props.length === 0) return false;
  const r2 = radius * radius;
  for (const p of props) {
    if (typeof p.name === 'string' && p.name.startsWith('road')) continue;
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz <= r2) return true;
  }
  return false;
}

/**
 * Step driving telemetry for one fixed tick while in the car.
 * Counts active driving time and on-road time when moving above MIN_DRIVING_SPEED,
 * and records wall/gate/prop collisions with a short cooldown so wall-scraping
 * does not count 60 hits per second.
 * @param {StatsRecord} overall
 * @param {RunStats} run
 * @param {{ dt: number, speed: number, onRoad: boolean, collided: boolean }} sample
 * @returns {boolean} true if a new collision was recorded this tick
 */
export function stepDrivingStats(overall, run, { dt, speed, onRoad, collided }) {
  if (run.collisionCooldown > 0) {
    run.collisionCooldown = Math.max(0, run.collisionCooldown - dt);
  }
  if (dt > 0 && speed >= MIN_DRIVING_SPEED) {
    overall.driveTime += dt;
    run.driveTime += dt;
    if (onRoad) {
      overall.onRoadTime += dt;
      run.onRoadTime += dt;
    }
  }
  if (collided && run.collisionCooldown === 0) {
    overall.collisions += 1;
    run.collisions += 1;
    run.collisionCooldown = COLLISION_COOLDOWN;
    return true;
  }
  return false;
}

/**
 * Record a finished level's elapsed time into overall stats.
 * @param {StatsRecord} overall
 * @param {RunStats} run
 */
export function recordLevelCompletion(overall, run) {
  const elapsed = nonNeg(run.elapsed);
  overall.levelsCompleted += 1;
  overall.totalCompletionTime += elapsed;
  overall.bestCompletionTime =
    overall.bestCompletionTime === null
      ? elapsed
      : Math.min(overall.bestCompletionTime, elapsed);
}

/**
 * Average completion time in seconds across all cleared levels, or null if none.
 * @param {StatsRecord} stats
 * @returns {number | null}
 */
export function averageCompletionTime(stats) {
  if (!stats || stats.levelsCompleted <= 0) return null;
  return stats.totalCompletionTime / stats.levelsCompleted;
}

/**
 * Shot accuracy percentage (0..100, 1 decimal), or null if no shots fired.
 * @param {{ shotsFired: number, shotsHit: number }} stats
 * @returns {number | null}
 */
export function accuracyPercent(stats) {
  if (!stats || stats.shotsFired <= 0) return null;
  const pct = (stats.shotsHit / stats.shotsFired) * 100;
  return Math.round(Math.min(100, Math.max(0, pct)) * 10) / 10;
}

/**
 * Percentage of active driving time spent on the road (0..100), or null if no driving.
 * @param {{ driveTime: number, onRoadTime: number }} stats
 * @returns {number | null}
 */
export function onRoadPercent(stats) {
  if (!stats || stats.driveTime <= 0) return null;
  const pct = (stats.onRoadTime / stats.driveTime) * 100;
  return Math.round(Math.min(100, Math.max(0, pct)));
}

/**
 * Combined driving score (0..100): rewards staying on the road and avoiding
 * collisions with walls, closed gates, and roadside obstacles.
 * Returns null when the player has neither driven nor collided yet.
 * @param {{ driveTime: number, onRoadTime: number, collisions: number }} stats
 * @returns {number | null}
 */
export function drivingScore(stats) {
  if (!stats) return null;
  if (stats.driveTime <= 0) {
    return stats.collisions > 0 ? 0 : null;
  }
  const onRoadRatio = Math.min(1, Math.max(0, stats.onRoadTime / stats.driveTime));
  const cleanRatio = stats.driveTime / (stats.driveTime + stats.collisions * COLLISION_WEIGHT_SECONDS);
  return Math.round(Math.min(100, Math.max(0, onRoadRatio * cleanRatio * 100)));
}

/**
 * Format seconds as M:SS.t (e.g. 0:14.3, 1:05.0), or '—' when null/invalid.
 * @param {number | null | undefined} seconds
 * @returns {string}
 */
export function formatTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const tenthsTotal = Math.floor(seconds * 10 + 1e-6);
  const tenths = tenthsTotal % 10;
  const totalSec = Math.floor(tenthsTotal / 10);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
}
