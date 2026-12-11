// Logic layer: Hearts, Car health, Wrecks, obstacle stops, and health HUD
// formatting (ticket #50). Pure, zero three.js or DOM dependencies.

import {
  PLANET_RADIUS,
  localFrame,
  advanceOnSphere,
  greatCircleDistance,
  tangentDirection,
} from './sphere.js';
import { exitCarOnSphere } from './carModel.js';

/** Contact radius (meters) for a Zombie hitting the player On foot. */
export const PLAYER_HIT_RADIUS = 1.1;
/** Invulnerability grace window (seconds) after losing a Heart On foot. */
export const PLAYER_HIT_GRACE_SECONDS = 1.0;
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
};
/** Combined center-to-center stop radius (meters) for a Car hitting a building. */
export const BUILDING_COLLISION_RADIUS = 4.6;
/** Combined center-to-center stop radius (meters) for a Car hitting a tree. */
export const TREE_COLLISION_RADIUS = 2.4;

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
    return { hit: false, died: false, refilled: 0, killerType: null };
  }
  const radius = ctx.radius ?? PLANET_RADIUS;
  player.hitGraceTimer = Math.max(0, (player.hitGraceTimer ?? 0) - dt);

  if (ctx.driving) {
    let refilled = 0;
    if (player.hearts < player.maxHearts) {
      player.heartRefillProgress = (player.heartRefillProgress ?? 0) + dt;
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
    return { hit: false, died: false, refilled, killerType: null };
  }

  player.heartRefillProgress = 0;
  if (player.hitGraceTimer > 0 || !zombies || zombies.length === 0) {
    return { hit: false, died: false, refilled: 0, killerType: null };
  }

  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (greatCircleDistance(player.pos, z.pos, radius) <= PLAYER_HIT_RADIUS) {
      player.hearts = Math.max(0, player.hearts - 1);
      player.hitGraceTimer = PLAYER_HIT_GRACE_SECONDS;
      const died = player.hearts <= 0;
      if (died) player.dead = true;
      return { hit: true, died, refilled: 0, killerType: z.type };
    }
  }

  return { hit: false, died: false, refilled: 0, killerType: null };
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

  let damage = 0;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (greatCircleDistance(car.pos, z.pos, radius) > CAR_CONTACT_RADIUS) continue;
    if (z.type === 'brute') {
      damage += ZOMBIE_CAR_DPS.brute * dt;
    } else if (slowEnoughForOrdinary) {
      damage += (ZOMBIE_CAR_DPS[z.type] ?? ZOMBIE_CAR_DPS.walker) * dt;
    }
  }

  if (damage <= 0) {
    return { damage: 0, wrecked: false, ejected: false };
  }

  car.health = Math.max(0, car.health - damage);
  if (car.health <= 0) {
    car.health = 0;
    car.wrecked = true;
    if (player) {
      exitCarOnSphere(player, car, radius);
      player.hitGraceTimer = Math.max(player.hitGraceTimer ?? 0, PLAYER_HIT_GRACE_SECONDS);
    } else {
      car.vf = 0;
      car.vl = 0;
      car.drifting = false;
    }
    return { damage, wrecked: true, ejected: Boolean(player) };
  }

  return { damage, wrecked: false, ejected: false };
}

function pushCarFromCircle(car, obstaclePos, minDist, planetRadius) {
  const dist = greatCircleDistance(car.pos, obstaclePos, planetRadius);
  if (dist >= minDist) return false;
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
  const outNormal = moved.vectors[1];

  const carFrame = localFrame(car.pos, car.forward);
  const vx = carFrame.forward.x * car.vf - carFrame.right.x * car.vl;
  const vy = carFrame.forward.y * car.vf - carFrame.right.y * car.vl;
  const vz = carFrame.forward.z * car.vf - carFrame.right.z * car.vl;
  const vn = vx * outNormal.x + vy * outNormal.y + vz * outNormal.z;
  if (vn < 0) {
    const nx = vx - outNormal.x * vn;
    const ny = vy - outNormal.y * vn;
    const nz = vz - outNormal.z * vn;
    car.vf = nx * carFrame.forward.x + ny * carFrame.forward.y + nz * carFrame.forward.z;
    car.vl = -(nx * carFrame.right.x + ny * carFrame.right.y + nz * carFrame.right.z);
  }
  return true;
}

/**
 * Stop the Car against Town buildings (Restaurant, Shops, non-Customer houses)
 * and trees (Town + farmhouse) without damaging Car health (ticket #50).
 * Customer houses are already enclosed by Yard collision in src/yard.js.
 * @param {ReturnType<import('./carModel.js').createCarOnSphere>} car
 * @param {{ towns?: Array<any>, farmhouses?: Array<any> } | null} layout
 * @param {number} [planetRadius]
 * @returns {{ collided: boolean, kind: 'building' | 'tree' | null }}
 */
export function resolveCarObstacleCollision(car, layout, planetRadius = PLANET_RADIUS) {
  if (!car || !layout) return { collided: false, kind: null };
  let collided = false;
  let kind = null;

  const towns = layout.towns ?? [];
  for (let i = 0; i < towns.length; i++) {
    const town = towns[i];
    const broad = (town.padRadius ?? 100) + 20;
    if (greatCircleDistance(car.pos, town.center, planetRadius) > broad) continue;

    if (town.restaurant && pushCarFromCircle(car, town.restaurant.pos, BUILDING_COLLISION_RADIUS, planetRadius)) {
      collided = true;
      kind = 'building';
    }
    for (const shop of town.shops ?? []) {
      if (pushCarFromCircle(car, shop.pos, BUILDING_COLLISION_RADIUS, planetRadius)) {
        collided = true;
        kind = 'building';
      }
    }
    for (const house of town.houses ?? []) {
      if (house.isCustomer) continue;
      if (pushCarFromCircle(car, house.pos, BUILDING_COLLISION_RADIUS, planetRadius)) {
        collided = true;
        kind = 'building';
      }
    }
    for (const tree of town.trees ?? []) {
      if (pushCarFromCircle(car, tree.pos, TREE_COLLISION_RADIUS, planetRadius)) {
        collided = true;
        kind = 'tree';
      }
    }
  }

  const farmhouses = layout.farmhouses ?? [];
  for (let i = 0; i < farmhouses.length; i++) {
    const farm = farmhouses[i];
    if (greatCircleDistance(car.pos, farm.center, planetRadius) > 45) continue;
    for (const tree of farm.trees ?? []) {
      if (pushCarFromCircle(car, tree.pos, TREE_COLLISION_RADIUS, planetRadius)) {
        collided = true;
        kind = 'tree';
      }
    }
  }

  return { collided, kind };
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
