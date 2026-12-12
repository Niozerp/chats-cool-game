// Logic layer: Hearts, Car health, Wrecks, obstacle stops, and health HUD
// formatting (ticket #50). Pure, zero three.js or DOM dependencies.

import {
  PLANET_RADIUS,
  projectTangent,
  localFrame,
  advanceOnSphere,
  moveOnSphere,
  greatCircleDistance,
  withinChordDistance,
  tangentDirection,
} from './sphere.js';
import {
  exitCarOnSphere,
  exitPositionOnSphere,
  resetCarDriftBoost,
  slideCarVelocityAlongNormal,
} from './carModel.js';
import { queryChunkSolidObstacles } from './chunkPropStream.js';
import { distanceToRoadSegment } from './planetGenerator.js';
import {
  PLAYER_COLLISION_RADIUS,
  isInsideYard,
  resolvePlayerYardCollision,
} from './yard.js';

/** Contact radius (meters) for a Zombie hitting the player On foot. */
export const PLAYER_HIT_RADIUS = 1.1;
/** Invulnerability grace window (seconds) after losing a Heart On foot. */
export const PLAYER_HIT_GRACE_SECONDS = 1.0;
/** Car health fraction below which Stage 1 Wreck warning smoke & hazard flicker engage. */
export const WRECK_WARNING_THRESHOLD = 0.25;
/** Brief wreck-moment micro-hitstop duration (ms) when a Car hits 0 HP. */
export const WRECK_HITSTOP_MS = 40;
/** Player invulnerability duration (seconds) upon Wreck hop-eject On foot. */
export const WRECK_EJECT_INVULN_SECONDS = 1.0;
/** Upward launch speed (m/s) for the Wreck hop-eject arc On foot. */
export const WRECK_EJECT_HOP_SPEED = 4.5;
/** Decay duration (seconds) of the Wreck spin-settle visual animation. */
export const WRECK_SPIN_DURATION = 0.45;
/** Upward launch speed (m/s) for the non-blocking ~0.18 s voluntary exit hop. */
export const VOLUNTARY_EXIT_HOP_SPEED = 2.0;
/** Initial outward pushback speed (m/s) applied to attacking Zombies on a Heart hit. */
export const HEART_HIT_PUSHBACK_SPEED = 12;
/** Duration (seconds) over which the Heart-hit pushback impulse decays to zero. */
export const HEART_HIT_PUSHBACK_DURATION = 0.25;
/** Seconds riding in a Car required to refill one Heart. */
export const HEART_REFILL_SECONDS = 2.0;
/** Car speed (m/s) below which Walkers and Runners in contact damage the Car. */
export const CAR_DAMAGE_SPEED_THRESHOLD = 5;
/** Contact radius (meters) between a Zombie and the Car. */
export const CAR_CONTACT_RADIUS = 2.2;
/** Car damage per second by Zombie type on contact. */
export const ZOMBIE_CAR_DPS = {
  walker: 10,
  runner: 8,
  brute: 25,
  boss: 35,
};
/** Car body radius (meters) added to solid obstacle radii for Car collision. */
export const CAR_OBSTACLE_BODY_RADIUS = 1.8;
/** Physical radius (meters) of a solid Town building (Restaurant, Shop, non-Customer house). */
export const BUILDING_RADIUS = 2.8;
/** Physical radius (meters) of a solid tree trunk (Town + farmhouse). */
export const TREE_RADIUS = 0.6;
/** Combined center-to-center stop radius (meters) for a Car hitting a building. */
export const BUILDING_COLLISION_RADIUS = BUILDING_RADIUS + CAR_OBSTACLE_BODY_RADIUS;
/** Combined center-to-center stop radius (meters) for a Car hitting a tree. */
export const TREE_COLLISION_RADIUS = TREE_RADIUS + CAR_OBSTACLE_BODY_RADIUS;

/**
 * Step the player's Hearts one fixed tick.
 * - Inside a Car (`driving === true`): nothing hurts the player and missing
 *   Hearts refill over time.
 * - On foot (`driving === false`): a Zombie touch costs 1 Heart, triggers the
 *   grace window, and marks the player dead at 0 Hearts.
 * @param {ReturnType<import('./player.js').createPlayerOnSphere>} player
 * @param {Array<{ type: string, pos: { x: number, y: number, z: number } }>} zombies
 * @param {number} dt seconds
 * @param {{ driving: boolean, radius?: number }} ctx
 */
export function stepPlayerHearts(player, zombies, dt, ctx) {
  if (!player || player.dead || player.hearts <= 0) {
    return { hit: false, died: false, refilled: 0 };
  }
  const radius = ctx.radius ?? PLANET_RADIUS;
  player.hitGraceTimer = Math.max(0, (player.hitGraceTimer ?? 0) - dt);
  player.playerInvulnTimer = Math.max(0, (player.playerInvulnTimer ?? 0) - dt);

  if (ctx.driving) {
    let refilled = 0;
    const refillRateMult = Math.max(0.1, Number(ctx.heartRefillRateMultiplier) || 1);
    if (player.hearts < player.maxHearts) {
      player.heartRefillProgress = (player.heartRefillProgress ?? 0) + dt * refillRateMult;
      while (player.heartRefillProgress >= HEART_REFILL_SECONDS && player.hearts < player.maxHearts) {
        player.heartRefillProgress -= HEART_REFILL_SECONDS;
        player.hearts += 1;
        refilled += 1;
      }
      if (player.hearts >= player.maxHearts) {
        player.heartRefillProgress = 0;
      }
    } else {
      player.heartRefillProgress = 0;
    }
    return { hit: false, died: false, refilled };
  }

  player.heartRefillProgress = 0;
  if (player.hitGraceTimer > 0 || player.playerInvulnTimer > 0 || !zombies || zombies.length === 0) {
    return { hit: false, died: false, refilled: 0 };
  }

  const playerElev = player.y ?? 0;
  let firstAttacker = null;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (Math.abs(playerElev - (z.y ?? 0)) > 2.2) continue;
    if (greatCircleDistance(player.pos, z.pos, radius) <= PLAYER_HIT_RADIUS) {
      if (!firstAttacker) firstAttacker = z;
      const inward = tangentDirection(z.pos, player.pos);
      const outDir = inward
        ? { x: -inward.x, y: -inward.y, z: -inward.z }
        : localFrame(z.pos, z.forward).forward;
      z.pushback = {
        dir: outDir,
        speed: HEART_HIT_PUSHBACK_SPEED,
        time: HEART_HIT_PUSHBACK_DURATION,
        duration: HEART_HIT_PUSHBACK_DURATION,
      };
    }
  }

  if (firstAttacker) {
    player.hearts = Math.max(0, player.hearts - 1);
    player.hitGraceTimer = PLAYER_HIT_GRACE_SECONDS;
    const died = player.hearts <= 0;
    if (died) player.dead = true;
    return { hit: true, died, refilled: 0, attackerType: firstAttacker.type };
  }

  return { hit: false, died: false, refilled: 0 };
}

/**
 * Step Car contact damage from Zombies one fixed tick.
 * - Walkers and Runners damage the Car only when moving under CAR_DAMAGE_SPEED_THRESHOLD (5 m/s).
 * - Brutes damage the Car on any contact regardless of speed.
 * - Cars never heal themselves.
 * - At zero health the Car becomes an undrivable Wreck in place, and the player
 *   is ejected On foot unharmed with a short grace window.
 * @param {ReturnType<import('./carModel.js').createCarOnSphere>} car
 * @param {ReturnType<import('./player.js').createPlayerOnSphere>} player
 * @param {Array<{ type: string, pos: { x: number, y: number, z: number } }>} zombies
 * @param {number} dt seconds
 * @param {{ driving: boolean, radius?: number }} ctx
 */
export function stepCarDamage(car, player, zombies, dt, ctx) {
  if (!ctx.driving || !car || car.wrecked || !zombies || zombies.length === 0) {
    return { damage: 0, wrecked: false, ejected: false };
  }
  const radius = ctx.radius ?? PLANET_RADIUS;
  const speed = Math.hypot(car.vf ?? 0, car.vl ?? 0);
  const slowEnoughForOrdinary = speed < CAR_DAMAGE_SPEED_THRESHOLD;
  const lightMult = ctx.lightZombieDamageMultiplier ?? 1;
  const bruteMult = ctx.bruteDamageMultiplier ?? 1;

  const carElev = car.elevationOffset ?? 0;
  let damage = 0;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (Math.abs(carElev - (z.y ?? 0)) > 2.2) continue;
    if (greatCircleDistance(car.pos, z.pos, radius) > CAR_CONTACT_RADIUS) continue;
    if (z.type === 'boss') {
      damage += ZOMBIE_CAR_DPS.boss * bruteMult * dt;
    } else if (z.type === 'brute') {
      damage += ZOMBIE_CAR_DPS.brute * bruteMult * dt;
    } else if (slowEnoughForOrdinary) {
      const isLight = z.type === 'walker' || z.type === 'runner';
      const mult = isLight ? lightMult : 1;
      damage += (ZOMBIE_CAR_DPS[z.type] ?? ZOMBIE_CAR_DPS.walker) * mult * dt;
    }
  }

  if (damage <= 0) {
    return { damage: 0, wrecked: false, ejected: false };
  }

  car.health = Math.max(0, car.health - damage);
  if (car.health <= 0) {
    car.health = 0;
    car.wrecked = true;
    car.wreckSpinTimer = WRECK_SPIN_DURATION;
    car.wreckSpinRate = (car.vl >= 0 ? 1 : -1) * 7.5;
    resetCarDriftBoost(car);
    if (player) {
      const clearPos = findClearEjectPosition(car, {
        layout: ctx.layout ?? null,
        yards: ctx.yards ?? ctx.layout?.customers ?? null,
        extraObstacles: ctx.extraObstacles ?? null,
        radius,
      });
      exitCarOnSphere(player, car, radius, {
        exitPos: clearPos,
        hopSpeed: WRECK_EJECT_HOP_SPEED,
      });
      player.hitGraceTimer = Math.max(player.hitGraceTimer ?? 0, WRECK_EJECT_INVULN_SECONDS);
      player.playerInvulnTimer = Math.max(
        player.playerInvulnTimer ?? 0,
        WRECK_EJECT_INVULN_SECONDS,
      );
    } else {
      car.vf = 0;
      car.vl = 0;
      car.drifting = false;
    }
    return {
      damage,
      wrecked: true,
      ejected: Boolean(player),
      hitstopMs: WRECK_HITSTOP_MS,
      ejectPos: player?.pos ?? null,
    };
  }

  return { damage, wrecked: false, ejected: false };
}

/**
 * Stage 1 Wreck warning check: true when Car health is strictly below 25%
 * (and Car is not yet wrecked).
 */
export function isCarInWreckWarning(car) {
  if (!car || car.wrecked) return false;
  const max = Number(car.maxHealth) || 0;
  const cur = Number(car.health) || 0;
  return max > 0 && cur > 0 && cur / max < WRECK_WARNING_THRESHOLD;
}

const EJECT_DIRS = [
  [1, 0],
  [-1, 0],
  [0, -1],
  [0, 1],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
];
const EJECT_RINGS = [2.2, 3.2];
const EJECT_OBSTACLE_CLEARANCE = PLAYER_COLLISION_RADIUS + 0.35;

/**
 * Pick a sphere-surface On-foot eject position around `car` that is clear of
 * both fenced Yards (walls/interiors) and solid obstacles (buildings/trees/props).
 */
export function findClearEjectPosition(car, ctx = {}) {
  const radius = ctx.radius ?? PLANET_RADIUS;
  const layout = ctx.layout ?? null;
  const yards = ctx.yards ?? layout?.customers ?? [];
  const extraObstacles = ctx.extraObstacles ?? null;
  const frame = localFrame(car.pos, car.forward);

  for (let rIdx = 0; rIdx < EJECT_RINGS.length; rIdx++) {
    const dist = EJECT_RINGS[rIdx];
    for (let dIdx = 0; dIdx < EJECT_DIRS.length; dIdx++) {
      const [rx, fx] = EJECT_DIRS[dIdx];
      const cand = moveOnSphere(
        car.pos,
        {
          x: (frame.right.x * rx + frame.forward.x * fx) * dist,
          y: (frame.right.y * rx + frame.forward.y * fx) * dist,
          z: (frame.right.z * rx + frame.forward.z * fx) * dist,
        },
        radius,
      );
      let blocked = false;
      for (let yi = 0; yi < yards.length; yi++) {
        if (isInsideYard(yards[yi], cand, radius)) {
          blocked = true;
          break;
        }
      }
      if (!blocked && yards.length > 0) {
        const probe = { pos: { ...cand }, forward: { ...frame.forward } };
        if (resolvePlayerYardCollision(probe, yards, radius).collided) {
          blocked = true;
        }
      }
      if (!blocked && (layout || extraObstacles)) {
        const solids = querySolidObstacles(
          cand,
          EJECT_OBSTACLE_CLEARANCE,
          layout,
          extraObstacles,
          radius,
        );
        for (let si = 0; si < solids.length; si++) {
          const obs = solids[si];
          if (greatCircleDistance(cand, obs.pos, radius) < obs.radius + EJECT_OBSTACLE_CLEARANCE) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) return cand;
    }
  }

  const fallback = { pos: exitPositionOnSphere(car, radius), forward: { ...frame.forward } };
  if (yards.length > 0) resolvePlayerYardCollision(fallback, yards, radius);
  return fallback.pos;
}

const MAX_OBSTACLE_SEPARATION_PASSES = 3;

function separateCarFromCircle(car, obstaclePos, minDist, planetRadius) {
  const dist = greatCircleDistance(car.pos, obstaclePos, planetRadius);
  if (dist >= minDist) return null;
  const push = minDist - dist + 1e-4;
  const inward = tangentDirection(car.pos, obstaclePos);
  const normal = inward
    ? { x: -inward.x, y: -inward.y, z: -inward.z }
    : localFrame(car.pos, car.forward).forward;
  const moved = advanceOnSphere(
    car.pos,
    { x: normal.x * push, y: normal.y * push, z: normal.z * push },
    [car.forward, normal],
    planetRadius,
  );
  car.pos = moved.pos;
  car.forward = moved.vectors[0];
  return moved.vectors[1];
}

/**
 * Shared solid-obstacle query for Cars and Zombies (tickets #78, #80).
 * Returns circular solid colliders `{ pos, radius, kind }` whose outer edge
 * lies within `maxDist` meters of `pos`.
 * Reads Town buildings/trees, farmhouse trees, `layout.solidProps`, plus
 * optional `extraObstacles`.
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} maxDist meters
 * @param {{ towns?: Array<any>, farmhouses?: Array<any>, solidProps?: Array<any> } | null} [layout]
 * @param {Array<{ pos: { x: number, y: number, z: number }, radius: number, kind?: string }> | null} [extraObstacles]
 * @param {number} [planetRadius]
 * @returns {Array<{ pos: { x: number, y: number, z: number }, radius: number, kind: string }>}
 */
export function querySolidObstacles(
  pos,
  maxDist,
  layout = null,
  extraObstacles = null,
  planetRadius = PLANET_RADIUS,
) {
  const results = [];
  if (!pos || (!layout && !extraObstacles)) return results;

  const pushIfNear = (itemPos, itemRadius, kind, rawItem = null) => {
    if (!itemPos) return;
    if (withinChordDistance(pos, itemPos, maxDist + itemRadius, planetRadius)) {
      results.push(rawItem ?? { pos: itemPos, radius: itemRadius, kind });
    }
  };

  const pushList = (items, itemRadius, kind, skipFn) => {
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || (skipFn && skipFn(item))) continue;
      pushIfNear(item.pos, itemRadius, kind);
    }
  };

  const pushCustomList = (items) => {
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.pos || typeof item.radius !== 'number' || item.solid === false) continue;
      const kind = item.kind ?? 'prop';
      if (withinChordDistance(pos, item.pos, maxDist + item.radius, planetRadius)) {
        results.push(item.kind ? item : { pos: item.pos, radius: item.radius, kind });
      }
    }
  };

  if (layout) {
    const towns = layout.towns ?? [];
    for (let i = 0; i < towns.length; i++) {
      const town = towns[i];
      const broad = maxDist + (town.padRadius ?? 100) + 20;
      if (!town?.center || !withinChordDistance(pos, town.center, broad, planetRadius)) continue;
      if (town.restaurant) pushIfNear(town.restaurant.pos, BUILDING_RADIUS, 'building');
      pushList(town.shops, BUILDING_RADIUS, 'building');
      pushList(town.houses, BUILDING_RADIUS, 'building', (h) => h.isCustomer);
      pushList(town.trees, TREE_RADIUS, 'tree');
      pushCustomList(town.props);
    }

    const farmhouses = layout.farmhouses ?? [];
    for (let i = 0; i < farmhouses.length; i++) {
      const farm = farmhouses[i];
      if (!withinChordDistance(pos, farm.center, maxDist + 45, planetRadius)) continue;
      pushList(farm.trees, TREE_RADIUS, 'tree');
      pushCustomList(farm.props);
    }

    pushCustomList(layout.solidProps);

    const roads = layout.roads ?? [];
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      if (!road?.shoulderSolids || road.shoulderSolids.length === 0) continue;
      if (distanceToRoadSegment(pos, road.startPos, road.endPos, planetRadius) > maxDist + 24) {
        continue;
      }
      pushCustomList(road.shoulderSolids);
    }

    if (layout.chunkPropStream) {
      const chunkSolids = queryChunkSolidObstacles(
        layout.chunkPropStream,
        pos,
        maxDist,
        planetRadius,
      );
      for (let i = 0; i < chunkSolids.length; i++) {
        results.push(chunkSolids[i]);
      }
    }
  }

  pushCustomList(extraObstacles);
  return results;
}

/**
 * Stop the Car against Town buildings (Restaurant, Shops, non-Customer houses),
 * trees (Town + farmhouse), and countryside solid props without damaging Car health (tickets #50, #78, #80).
 * Customer houses are already enclosed by Yard collision in src/yard.js.
 * @param {ReturnType<import('./carModel.js').createCarOnSphere>} car
 * @param {{ towns?: Array<any>, farmhouses?: Array<any>, solidProps?: Array<any> } | null} layout
 * @param {number} [planetRadius]
 * @param {Array<{ pos: { x: number, y: number, z: number }, radius: number, kind?: string }> | null} [extraObstacles]
 * @returns {{ collided: boolean, kind: string | null }}
 */
export function resolveCarObstacleCollision(
  car,
  layout,
  planetRadius = PLANET_RADIUS,
  extraObstacles = null,
) {
  if (!car || (!layout && !extraObstacles)) {
    return { collided: false, kind: null, count: 0, passes: 0, impactSpeed: 0, highSpeedImpact: false, cancelledDrift: false };
  }
  let collided = false;
  let kind = null;
  let passes = 0;
  const hitIndices = new Set();

  const nearby = querySolidObstacles(
    car.pos,
    CAR_OBSTACLE_BODY_RADIUS + 1.5,
    layout,
    extraObstacles,
    planetRadius,
  );
  if (nearby.length === 0) {
    return { collided: false, kind: null, count: 0, passes: 0, impactSpeed: 0, highSpeedImpact: false, cancelledDrift: false };
  }

  let sumNx = 0;
  let sumNy = 0;
  let sumNz = 0;
  let lastOutNormal = null;

  const carElev = car.elevationOffset ?? 0;
  for (let pass = 0; pass < MAX_OBSTACLE_SEPARATION_PASSES; pass++) {
    let passHits = 0;
    for (let i = 0; i < nearby.length; i++) {
      const obs = nearby[i];
      if (
        (obs.yOffset ?? 0) < 1.0 &&
        (carElev >= 2.2 ||
          (car.onVerticalStructure &&
            obs.landmarkId === car.verticalLandmarkId &&
            typeof obs.asset === 'string' &&
            obs.asset.startsWith('supports-')))
      ) {
        continue;
      }
      const outNormal = separateCarFromCircle(
        car,
        obs.pos,
        obs.radius + CAR_OBSTACLE_BODY_RADIUS,
        planetRadius,
      );
      if (outNormal) {
        collided = true;
        kind = obs.kind;
        hitIndices.add(i);
        passHits++;
        sumNx += outNormal.x;
        sumNy += outNormal.y;
        sumNz += outNormal.z;
        lastOutNormal = outNormal;
      }
    }
    if (passHits === 0) break;
    passes = pass + 1;
  }

  let slideRes = null;
  if (collided && lastOutNormal) {
    // Project combined outward normal onto the Car's final tangent plane so a
    // multi-obstacle wedge slides cleanly out instead of killing velocity twice.
    const slideNormal =
      projectTangent({ x: sumNx, y: sumNy, z: sumNz }, car.pos) ?? lastOutNormal;
    slideRes = slideCarVelocityAlongNormal(car, slideNormal, { wedge: hitIndices.size >= 2 });
  }

  return {
    collided,
    kind,
    count: hitIndices.size,
    passes,
    impactSpeed: slideRes?.impactSpeed ?? 0,
    highSpeedImpact: Boolean(slideRes?.highSpeed),
    cancelledDrift: Boolean(slideRes?.cancelledDrift),
  };
}

/**
 * Format HUD health display: Hearts when On foot, Car health while driving (ticket #50).
 * @param {{ driving: boolean, player: { hearts: number, maxHearts: number }, car: { health: number, maxHealth: number } }} state
 */
export function formatHealthHud({ driving, player, car }) {
  if (driving && car) {
    const max = Math.max(1, car.maxHealth ?? 100);
    const clamped = Math.max(0, Math.min(max, car.health ?? 0));
    const current = Math.ceil(clamped);
    return {
      mode: 'car',
      current,
      max,
      fraction: clamped / max,
      label: 'CAR',
      text: `${current} / ${max}`,
    };
  }
  const max = Math.max(1, player?.maxHearts ?? 5);
  const current = Math.max(0, Math.min(max, Math.round(player?.hearts ?? 0)));
  return {
    mode: 'hearts',
    current,
    max,
    fraction: current / max,
    label: 'HEARTS',
    text: `${current} / ${max}`,
  };
}
