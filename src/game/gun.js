// Logic layer: always-live gun. Pure, no three.js inside, stepped at the
// fixed timestep. Firing takes a pose (origin + facing) so both bodies share
// it: on foot the pose is the player heading, from the car it is the car
// heading, which means the car's drift angle shapes where shots go (per the
// glossary, drifting is part of aiming). Projectiles are fast stepped points;
// hit detection is circular against targets and reports hits to callers.

import {
  PLANET_RADIUS,
  dot,
  cross,
  normalize,
  localFrame,
  rotateInTangentPlane,
  advanceOnSphere,
  moveOnSphere,
  greatCircleDistance,
} from './sphere.js';

export const AMMO_MAX = 8;
export const COOLDOWN = 0.25; // seconds between shots
export const RELOAD_TIME = 1.2; // seconds to refill an empty gun
export const PROJECTILE_SPEED = 70; // m/s (default; per-Gun speeds span 55-110 m/s)
export const PROJECTILE_RANGE = 60; // meters (base spherical projectile reach)
export const PROJECTILE_TTL = 2; // seconds (legacy flat-plain shot lifetime)
export const HIT_RADIUS = 1.0; // meters, projectile-to-target center
export const PROJECTILE_HIT_ELEVATION_TOLERANCE = 2.5; // meters, vertical isolation for Story 2/3 shots

/**
 * @typedef {{ x: number, z: number, dx: number, dz: number, ttl: number }} Projectile
 */

/**
 * @typedef {{ ammo: number, cooldown: number, reloadTimer: number }} GunState
 * @returns {GunState}
 */
export function createGunState() {
  return {
    ammo: AMMO_MAX,
    cooldown: 0,
    reloadTimer: 0,
    burstRemaining: 0,
    burstTimer: 0,
    burstInterval: 0,
    shotSeq: 0,
  };
}

/**
 * Step the gun one fixed tick: cooldown decay, burst interval timer, and reload refill.
 * @param {GunState} gun
 * @param {number} dt seconds
 */
export function stepGun(gun, dt) {
  gun.cooldown = Math.max(0, gun.cooldown - dt);
  if ((gun.burstTimer ?? 0) > 0) {
    gun.burstTimer = Math.max(0, gun.burstTimer - dt);
  }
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
 * Compute a Car's 3D world tangent velocity vector (m/s) on the Planet surface
 * from its local forward (`vf`) and lateral (`vl`) speeds.
 * @param {{ pos?: { x: number, y: number, z: number }, forward?: { x: number, y: number, z: number }, vf?: number, vl?: number } | null} car
 * @returns {{ x: number, y: number, z: number }}
 */
export function carVelocityOnSphere(car) {
  if (!car || !car.pos || !car.forward) return { x: 0, y: 0, z: 0 };
  const vf = car.vf ?? 0;
  const vl = car.vl ?? 0;
  if (vf === 0 && vl === 0) return { x: 0, y: 0, z: 0 };
  const frame = localFrame(car.pos, car.forward);
  return {
    x: frame.forward.x * vf - frame.right.x * vl,
    y: frame.forward.y * vf - frame.right.y * vl,
    z: frame.forward.z * vf - frame.right.z * vl,
  };
}

function inheritedForwardSpeed(carVelocity, shotDir) {
  if (!carVelocity) return 0;
  const proj = dot(carVelocity, shotDir);
  return proj > 0 ? proj : 0;
}

function buildVolleyOnSphere(gun, pos, dir, opts = {}) {
  const frame = localFrame(pos, dir);
  const baseProjectiles = Math.max(1, Math.floor(opts.projectiles ?? 1));
  const count = baseProjectiles + Math.max(0, Math.floor(opts.extraProjectiles ?? 0));
  const spreadRad = opts.spreadRad ?? VOLLEY_SPREAD_RAD;
  const lateralOffset = Number.isFinite(opts.lateralOffset) && opts.lateralOffset > 0 ? opts.lateralOffset : 0;
  const jitterRad = Number.isFinite(opts.jitterRad) && opts.jitterRad > 0 ? opts.jitterRad : 0;
  const planetRadius = Number.isFinite(opts.planetRadius) && opts.planetRadius > 0 ? opts.planetRadius : PLANET_RADIUS;
  const baseRange = Number.isFinite(opts.range) && opts.range > 0
    ? opts.range
    : PROJECTILE_RANGE * Math.max(0.1, opts.rangeMultiplier ?? 1);
  const maxRange = baseRange * Math.max(0.1, opts.shotRangeMultiplier ?? 1);
  const pierceLeft = Math.max(0, Math.floor(opts.piercing ?? 0)) + Math.max(0, Math.floor(opts.extraPiercing ?? 0));
  const damage = opts.damage ?? 1;
  const splashRadius = Number.isFinite(opts.splashRadius) && opts.splashRadius > 0 ? opts.splashRadius : 0;
  const splashDamage = Number.isFinite(opts.splashDamage) && opts.splashDamage > 0 ? opts.splashDamage : damage;
  const baseSpeed = Number.isFinite(opts.speed) && opts.speed > 0 ? opts.speed : PROJECTILE_SPEED;
  const carVelocity = opts.carVelocity ?? null;
  const originPos = opts.originPos ? normalize(opts.originPos) : frame.up;
  const seq = (gun.shotSeq ?? 0) + 1;
  gun.shotSeq = seq;
  const jitter = jitterRad > 0 ? Math.sin(seq * 2.399963229728653) * jitterRad : 0;
  const shots = [];
  for (let i = 0; i < count; i++) {
    const centeredIdx = i - (count - 1) / 2;
    const offset = centeredIdx * spreadRad + jitter;
    let shotPos = frame.up;
    let shotOrigin = originPos;
    if (lateralOffset > 0 && count >= 2) {
      const shift = centeredIdx * lateralOffset;
      const disp = {
        x: frame.right.x * shift,
        y: frame.right.y * shift,
        z: frame.right.z * shift,
      };
      shotPos = moveOnSphere(frame.up, disp, planetRadius);
      shotOrigin = moveOnSphere(originPos, disp, planetRadius);
    }
    const shotDir = offset === 0
      ? frame.forward
      : rotateInTangentPlane(frame.forward, frame.up, offset);
    const speed = baseSpeed + inheritedForwardSpeed(carVelocity, shotDir);
    const elevationOffset = Number.isFinite(opts.elevationOffset) ? opts.elevationOffset : 0;
    shots.push({
      pos: shotPos,
      prevPos: shotOrigin,
      stepped: false,
      dir: shotDir,
      speed,
      remainingRange: maxRange,
      maxRange,
      ttl: maxRange / speed,
      pierceLeft,
      damage,
      splashRadius,
      splashDamage,
      elevationOffset,
    });
  }
  return shots;
}

/**
 * Fire a cover-burst volley (e.g. Roof Turret Behavior Perk) without consuming
 * the player's own Gun cooldown or reload state.
 */
export function fireCoverVolleyOnSphere(turretState, pos, dir, opts = {}) {
  const state = turretState ?? { shotSeq: 0 };
  return buildVolleyOnSphere(state, pos, dir, opts);
}

/**
 * Attempt to fire one or more spherical projectiles with Perk modifiers
 * (fire rate, extra projectiles, piercing, shot range) and Gun catalog traits
 * (burst, twin-shot lateral offset, rotary jitter, splash) (tickets #51, #81).
 * Returns an array of spawned projectiles (empty if gun did not fire).
 */
export function tryFireVolleyOnSphere(gun, pos, dir, opts = {}) {
  const baseCooldown = opts.cooldown ?? COOLDOWN;
  const cooldownMultiplier = opts.cooldownMultiplier ?? 1;
  if (!consumeShot(gun, cooldownMultiplier, baseCooldown)) return [];
  const burstCount = Math.max(1, Math.floor(opts.burstCount ?? 1));
  if (burstCount > 1) {
    const interval = Number.isFinite(opts.burstInterval) && opts.burstInterval > 0 ? opts.burstInterval : 0.06;
    gun.burstRemaining = burstCount - 1;
    gun.burstInterval = interval;
    gun.burstTimer = interval;
  }
  return buildVolleyOnSphere(gun, pos, dir, opts);
}

/**
 * Cancel any queued follow-up burst rounds on `gun` (e.g. when changing Guns
 * or resetting a Run).
 * @param {GunState | null | undefined} gun
 */
export function resetGunBurst(gun) {
  if (!gun) return gun;
  gun.burstRemaining = 0;
  gun.burstTimer = 0;
  gun.burstInterval = 0;
  return gun;
}

/**
 * Emit queued follow-up rounds for a burst-fire Gun once its burst timer
 * elapses (ticket #81). Returns an array of spawned projectiles (empty if none due).
 */
export function stepGunBurstOnSphere(gun, pos, dir, opts = {}) {
  if (!gun || (gun.burstRemaining ?? 0) <= 0 || (gun.burstTimer ?? 0) > 0) return [];
  gun.burstRemaining -= 1;
  gun.burstTimer = gun.burstRemaining > 0 ? (gun.burstInterval || 0.06) : 0;
  return buildVolleyOnSphere(gun, pos, dir, opts);
}

/**
 * Attempt to fire a spherical projectile along a unit tangent direction.
 * @param {GunState} gun
 * @param {{ x: number, y: number, z: number }} pos unit sphere position
 * @param {{ x: number, y: number, z: number }} dir tangent direction
 * @param {{ speed?: number, range?: number, carVelocity?: { x: number, y: number, z: number }, originPos?: { x: number, y: number, z: number } }} [opts]
 */
export function tryFireOnSphere(gun, pos, dir, opts = {}) {
  if (!consumeShot(gun)) return null;
  const frame = localFrame(pos, dir);
  const baseSpeed = Number.isFinite(opts.speed) && opts.speed > 0 ? opts.speed : PROJECTILE_SPEED;
  const speed = baseSpeed + inheritedForwardSpeed(opts.carVelocity ?? null, frame.forward);
  const maxRange = Number.isFinite(opts.range) && opts.range > 0 ? opts.range : PROJECTILE_RANGE;
  const originPos = opts.originPos ? normalize(opts.originPos) : frame.up;
  const elevationOffset = Number.isFinite(opts.elevationOffset) ? opts.elevationOffset : 0;
  return {
    pos: frame.up,
    prevPos: originPos,
    stepped: false,
    dir: frame.forward,
    speed,
    remainingRange: maxRange,
    maxRange,
    ttl: maxRange / speed,
    elevationOffset,
  };
}

/**
 * Advance spherical projectiles along great circles; expired shots are removed.
 * @param {{ pos: { x: number, y: number, z: number }, prevPos?: { x: number, y: number, z: number }, stepped?: boolean, dir: { x: number, y: number, z: number }, speed?: number, remainingRange?: number, ttl?: number }[]} shots
 * @param {number} dt seconds
 * @param {number} [planetRadius]
 */
export function stepProjectilesOnSphere(shots, dt, planetRadius = PLANET_RADIUS) {
  for (const s of shots) {
    if (s.stepped || !s.prevPos) {
      s.prevPos = s.pos;
    }
    s.stepped = true;
    const speed = Number.isFinite(s.speed) && s.speed > 0 ? s.speed : PROJECTILE_SPEED;
    const dist = speed * dt;
    const moved = advanceOnSphere(
      s.pos,
      { x: s.dir.x * dist, y: s.dir.y * dist, z: s.dir.z * dist },
      [s.dir],
      planetRadius,
    );
    s.pos = moved.pos;
    s.dir = moved.vectors[0];
    if (s.remainingRange !== undefined) {
      s.remainingRange -= dist;
      s.ttl = Math.max(0, s.remainingRange / speed);
    } else if (s.ttl !== undefined) {
      s.ttl -= dt;
    }
  }
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i];
    const expired = s.remainingRange !== undefined ? s.remainingRange <= 0 : (s.ttl ?? 0) <= 0;
    if (expired) shots.splice(i, 1);
  }
  return shots;
}

/**
 * Shortest great-circle distance (meters) from unit point `p` to the shortest
 * great-circle segment `[a, b]` on a sphere of `radius`, plus normalized parameter
 * `t` in [0, 1] along `[a, b]` of the closest point.
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {{ x: number, y: number, z: number }} p
 * @param {number} [radius]
 * @returns {{ dist: number, t: number }}
 */
export function pointToGreatCircleSegment(a, b, p, radius = PLANET_RADIUS) {
  const ua = normalize(a);
  const ub = normalize(b);
  const up = normalize(p);
  const axb = cross(ua, ub);
  const sinAB = Math.hypot(axb.x, axb.y, axb.z);
  if (sinAB < 1e-12) {
    return { dist: greatCircleDistance(ua, up, radius), t: 0 };
  }
  const abAngle = Math.atan2(sinAB, dot(ua, ub));
  const n = { x: axb.x / sinAB, y: axb.y / sinAB, z: axb.z / sinAB };
  const pDotN = dot(up, n);
  const px = up.x - n.x * pDotN;
  const py = up.y - n.y * pDotN;
  const pz = up.z - n.z * pDotN;
  const projLen = Math.hypot(px, py, pz);
  if (projLen < 1e-12) {
    return { dist: (Math.PI / 2) * radius, t: 0 };
  }
  const q = { x: px / projLen, y: py / projLen, z: pz / projLen };
  const tangent = cross(n, ua);
  const angle = Math.atan2(dot(q, tangent), dot(q, ua));
  if (angle >= 0 && angle <= abAngle) {
    return {
      dist: Math.atan2(Math.abs(pDotN), projLen) * radius,
      t: abAngle > 0 ? angle / abAngle : 0,
    };
  }
  const da = greatCircleDistance(ua, up, radius);
  const db = greatCircleDistance(ub, up, radius);
  return da <= db ? { dist: da, t: 0 } : { dist: db, t: 1 };
}

function isNonZombieEntity(target) {
  return Boolean(
    target?.isPlayer ||
    target?.isCar ||
    target?.kind === 'player' ||
    target?.kind === 'car',
  );
}

function resolveTargetElevation(target) {
  if (Number.isFinite(target?.y)) return target.y;
  if (Number.isFinite(target?.elevationOffset)) return target.elevationOffset;
  return 0;
}

function resolveTargetHitRadius(target, baseRadius) {
  let scale = Number.isFinite(target?.scale) && target.scale > 0 ? target.scale : null;
  if (scale === null) {
    if (target?.type === 'boss' || target?.isBoss) scale = 2.4;
    else if (target?.type === 'brute') scale = 1.55;
    else scale = 1;
  }
  return baseRadius * Math.max(1, scale);
}

/**
 * Detect hits between spherical projectiles and targets using swept great-circle
 * segments from each shot's `prevPos` (body/muzzle on its first tick) to `pos`.
 * Prefers the earliest hit along the segment (tie-broken by closest distance).
 * Projectiles with `splashRadius > 0` also emit Zombie-only `splashHits` and
 * `explosions` around the impact point (never damaging player or Car entities).
 * @param {{ pos: { x: number, y: number, z: number }, prevPos?: { x: number, y: number, z: number }, splashRadius?: number, splashDamage?: number, elevationOffset?: number }[]} shots
 * @param {{ pos: { x: number, y: number, z: number }, y?: number, scale?: number, type?: string, isBoss?: boolean }[]} targets
 * @param {number} [radius]
 * @param {number} [planetRadius]
 */
export function detectHitsOnSphere(shots, targets, radius = HIT_RADIUS, planetRadius = PLANET_RADIUS) {
  const hits = [];
  const hitDetails = [];
  const remaining = [];
  const splashHits = [];
  const explosions = [];
  for (const s of shots) {
    const startPos = s.prevPos ?? s.pos;
    const shotElev = Number.isFinite(s.elevationOffset) ? s.elevationOffset : 0;
    let best = null;
    let bestT = Infinity;
    let bestDist = Infinity;
    for (const t of targets) {
      if (isNonZombieEntity(t)) continue;
      if (s.hitIds && t.id !== undefined && s.hitIds.has(t.id)) continue;
      const targetElev = resolveTargetElevation(t);
      if (Math.abs(shotElev - targetElev) > PROJECTILE_HIT_ELEVATION_TOLERANCE) continue;
      const targetRadius = resolveTargetHitRadius(t, radius);
      const { dist, t: segT } = pointToGreatCircleSegment(startPos, s.pos, t.pos, planetRadius);
      if (dist <= targetRadius) {
        if (segT < bestT - 1e-6 || (Math.abs(segT - bestT) <= 1e-6 && dist < bestDist)) {
          best = t;
          bestT = segT;
          bestDist = dist;
        }
      }
    }
    if (best) {
      hits.push(best);
      hitDetails.push({ target: best, damage: s.damage ?? 1, shot: s });
      if ((s.splashRadius ?? 0) > 0) {
        const center = best.pos;
        const centerElev = resolveTargetElevation(best);
        const splashRadius = s.splashRadius;
        const splashDamage = s.splashDamage ?? s.damage ?? 1;
        explosions.push({ pos: center, radius: splashRadius, elevationOffset: centerElev });
        for (const t of targets) {
          if (t === best || isNonZombieEntity(t)) continue;
          if (best.id !== undefined && t.id === best.id) continue;
          if (Math.abs(centerElev - resolveTargetElevation(t)) > PROJECTILE_HIT_ELEVATION_TOLERANCE) continue;
          if (greatCircleDistance(center, t.pos, planetRadius) <= splashRadius) {
            splashHits.push({ target: t, damage: splashDamage, center });
          }
        }
      }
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
  return { hits, hitDetails, remaining, splashHits, explosions };
}
