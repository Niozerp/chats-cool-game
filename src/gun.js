// Logic layer: always-live gun. Pure, no three.js inside, stepped at the
// fixed timestep. Firing takes a pose (origin + facing) so both bodies share
// it: on foot the pose is the player heading, from the car it is the car
// heading, which means the car's drift angle shapes where shots go (per the
// glossary, drifting is part of aiming). Projectiles are fast stepped points;
// hit detection is circular against targets and reports hits to callers.

import { PLANET_RADIUS, localFrame, rotateInTangentPlane, advanceOnSphere, greatCircleDistance } from './sphere.js';

export const AMMO_MAX = 8;
export const COOLDOWN = 0.25; // seconds between shots
export const RELOAD_TIME = 1.2; // seconds to refill an empty gun
export const PROJECTILE_SPEED = 30; // m/s
export const PROJECTILE_TTL = 2; // seconds before a shot dies
export const HIT_RADIUS = 1.0; // meters, projectile-to-target center

/**
 * @typedef {{ x: number, z: number, dx: number, dz: number, ttl: number }} Projectile
 */

/**
 * @typedef {{ ammo: number, cooldown: number, reloadTimer: number }} GunState
 * @returns {GunState}
 */
export function createGunState() {
  return { ammo: AMMO_MAX, cooldown: 0, reloadTimer: 0 };
}

/**
 * Step the gun one fixed tick: cooldown decay and reload refill.
 * @param {GunState} gun
 * @param {number} dt seconds
 */
export function stepGun(gun, dt) {
  gun.cooldown = Math.max(0, gun.cooldown - dt);
  if (gun.reloadTimer > 0) {
    gun.reloadTimer = Math.max(0, gun.reloadTimer - dt);
    if (gun.reloadTimer === 0) gun.ammo = AMMO_MAX;
  }
  return gun;
}

/**
 * Attempt to fire from a pose. Returns a new projectile or null when the gun
 * is cooling down, reloading, or dry (a dry pull starts the reload).
 * @param {GunState} gun
 * @param {number} x origin
 * @param {number} z origin
 * @param {number} dx facing x component (any length)
 * @param {number} dz facing z component
 * @returns {Projectile | null}
 */
function consumeShot(gun, cooldownMultiplier = 1, baseCooldown = COOLDOWN) {
  if (gun.cooldown > 0 || gun.reloadTimer > 0) return false;
  if (gun.ammo <= 0) {
    gun.reloadTimer = RELOAD_TIME;
    return false;
  }
  gun.ammo -= 1;
  gun.cooldown = baseCooldown * Math.max(0.05, cooldownMultiplier);
  return true;
}

function matchHits(shots, targets, distFn, radius) {
  const hits = [];
  const remaining = [];
  for (const s of shots) {
    let best = null;
    let bestDist = Infinity;
    for (const t of targets) {
      if (s.hitIds && t.id !== undefined && s.hitIds.has(t.id)) continue;
      const d = distFn(s, t);
      if (d <= radius && d < bestDist) {
        best = t;
        bestDist = d;
      }
    }
    if (best) {
      hits.push(best);
      if ((s.pierceLeft ?? 0) > 0) {
        s.pierceLeft -= 1;
        if (!s.hitIds) s.hitIds = new Set();
        if (best.id !== undefined) s.hitIds.add(best.id);
        remaining.push(s);
      }
    } else {
      remaining.push(s);
    }
  }
  return { hits, remaining };
}

export function tryFire(gun, x, z, dx, dz) {
  if (!consumeShot(gun)) return null;
  const len = Math.hypot(dx, dz);
  if (len === 0) return { x, z, dx: 0, dz: 1, ttl: PROJECTILE_TTL };
  return { x, z, dx: dx / len, dz: dz / len, ttl: PROJECTILE_TTL };
}

/**
 * Move projectiles one tick; dead ones (ttl expired) drop out of the list.
 * @param {Projectile[]} shots mutated in place
 * @param {number} dt seconds
 * @returns {Projectile[]} the survivors
 */
export function stepProjectiles(shots, dt) {
  for (const s of shots) {
    s.x += s.dx * PROJECTILE_SPEED * dt;
    s.z += s.dz * PROJECTILE_SPEED * dt;
    s.ttl -= dt;
  }
  for (let i = shots.length - 1; i >= 0; i--) {
    if (shots[i].ttl <= 0) shots.splice(i, 1);
  }
  return shots;
}

/**
 * Detect hits: each projectile is checked against targets (each { x, z },
 * hit within HIT_RADIUS). A projectile scores at most one hit, against the
 * closest target; hit projectiles are removed from the survivors.
 * @param {Projectile[]} shots
 * @param {{ x: number, z: number }[]} targets
 * @param {number} [radius]
 * @returns {{ hits: object[], remaining: Projectile[] }}
 */
export function detectHits(shots, targets, radius = HIT_RADIUS) {
  return matchHits(shots, targets, (s, t) => Math.hypot(s.x - t.x, s.z - t.z), radius);
}

export const VOLLEY_SPREAD_RAD = 0.08; // radians between extra projectiles

/**
 * Attempt to fire one or more spherical projectiles with Perk modifiers
 * (fire rate, extra projectiles, piercing, shot range) (ticket #51).
 * Returns an array of spawned projectiles (empty if gun did not fire).
 * @param {GunState} gun
 * @param {{ x: number, y: number, z: number }} pos unit sphere position
 * @param {{ x: number, y: number, z: number }} dir tangent direction
 * @param {{
 *   cooldownMultiplier?: number,
 *   extraProjectiles?: number,
 *   piercing?: number,
 *   shotRangeMultiplier?: number,
 * }} [opts]
 */
export function tryFireVolleyOnSphere(gun, pos, dir, opts = {}) {
  const baseCooldown = opts.cooldown ?? COOLDOWN;
  const cooldownMultiplier = opts.cooldownMultiplier ?? 1;
  if (!consumeShot(gun, cooldownMultiplier, baseCooldown)) return [];
  const frame = localFrame(pos, dir);
  const baseProjectiles = Math.max(1, Math.floor(opts.projectiles ?? 1));
  const count = baseProjectiles + Math.max(0, Math.floor(opts.extraProjectiles ?? 0));
  const spreadRad = opts.spreadRad ?? VOLLEY_SPREAD_RAD;
  const baseRangeMultiplier = Math.max(0.1, opts.rangeMultiplier ?? 1);
  const ttl = PROJECTILE_TTL * baseRangeMultiplier * Math.max(0.1, opts.shotRangeMultiplier ?? 1);
  const pierceLeft = Math.max(0, Math.floor(opts.piercing ?? 0)) + Math.max(0, Math.floor(opts.extraPiercing ?? 0));
  const damage = opts.damage ?? 1;
  const shots = [];
  for (let i = 0; i < count; i++) {
    const offset = (i - (count - 1) / 2) * spreadRad;
    const shotDir = offset === 0
      ? frame.forward
      : rotateInTangentPlane(frame.forward, frame.up, offset);
    shots.push({
      pos: frame.up,
      dir: shotDir,
      ttl,
      pierceLeft,
      damage,
    });
  }
  return shots;
}

/**
 * Attempt to fire a spherical projectile along a unit tangent direction.
 * @param {GunState} gun
 * @param {{ x: number, y: number, z: number }} pos unit sphere position
 * @param {{ x: number, y: number, z: number }} dir tangent direction
 */
export function tryFireOnSphere(gun, pos, dir) {
  if (!consumeShot(gun)) return null;
  const frame = localFrame(pos, dir);
  return { pos: frame.up, dir: frame.forward, ttl: PROJECTILE_TTL };
}

/**
 * Advance spherical projectiles along great circles; expired shots are removed.
 * @param {{ pos: { x: number, y: number, z: number }, dir: { x: number, y: number, z: number }, ttl: number }[]} shots
 * @param {number} dt seconds
 * @param {number} [planetRadius]
 */
export function stepProjectilesOnSphere(shots, dt, planetRadius = PLANET_RADIUS) {
  const dist = PROJECTILE_SPEED * dt;
  for (const s of shots) {
    const moved = advanceOnSphere(
      s.pos,
      { x: s.dir.x * dist, y: s.dir.y * dist, z: s.dir.z * dist },
      [s.dir],
      planetRadius,
    );
    s.pos = moved.pos;
    s.dir = moved.vectors[0];
    s.ttl -= dt;
  }
  for (let i = shots.length - 1; i >= 0; i--) {
    if (shots[i].ttl <= 0) shots.splice(i, 1);
  }
  return shots;
}

/**
 * Detect hits between spherical projectiles and targets by great-circle distance.
 * @param {{ pos: { x: number, y: number, z: number } }[]} shots
 * @param {{ pos: { x: number, y: number, z: number } }[]} targets
 * @param {number} [radius]
 * @param {number} [planetRadius]
 */
export function detectHitsOnSphere(shots, targets, radius = HIT_RADIUS, planetRadius = PLANET_RADIUS) {
  return matchHits(shots, targets, (s, t) => greatCircleDistance(s.pos, t.pos, planetRadius), radius);
}
