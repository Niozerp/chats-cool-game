// Logic layer: shared idempotent BFS chain-explosion resolver, player-triggered
// player-safe explosive hazard barrels, shootable Cash crates, and hazard damage
// helpers (ticket #123). Pure, zero three.js or DOM dependencies.

import {
  BREAKABLE_PROP_SPECS,
  CRATE_COIN_DROP_CHANCE,
  CRATE_COIN_VALUE,
} from './breakables.js';
import { exitCarOnSphere } from './carModel.js';
import { pointToGreatCircleSegment } from './gun.js';
import { spawnCoin } from './progression.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  moveOnSphere,
  normalize,
  rotateInTangentPlane,
  tangentDirection,
  withinChordDistance,
} from './sphere.js';
import { PLAYER_HIT_GRACE_SECONDS } from './survival.js';
import { mulberry32 } from './terrain.js';
import { overlapsYardFootprint } from './yard.js';
import {
  BOMBER_BLAST_DAMAGE,
  BOMBER_BLAST_RADIUS,
  ZOMBIE_HIT_FLASH_DURATION,
} from './zombies.js';

/** Literal GLB asset key for explosive hazard barrels (bundled by asset pruning). */
export const EXPLOSIVE_BARREL_ASSET = 'barrel';
export const EXPLOSIVE_BARREL_KIND = 'explosive-barrel';
export const EXPLOSIVE_BARREL_RADIUS = 0.85;
export const EXPLOSIVE_BARREL_SCALE = 1.35;
export const EXPLOSIVE_BARREL_TINT = 0xff3b30;
/** Blast radius (meters) of an explosive hazard barrel against Zombies & chain targets. */
export const EXPLOSIVE_BARREL_BLAST_RADIUS = 7;
/** Damage dealt by an explosive hazard barrel to Zombies (0 to Car or On-foot player). */
export const EXPLOSIVE_BARREL_BLAST_DAMAGE = 12;

/** Literal GLB asset keys for countryside smashable Cash crate clusters. */
export const CASH_CRATE_ASSETS = ['crate-small', 'crate-medium', 'crate-wide'];
/** Default Cash value dropped by countryside Cash crate clusters. */
export const CASH_CRATE_COIN_VALUE = 5;
/** Projectile hit padding (meters) added to shootable barrel/crate prop radius. */
export const SHOT_BREAKABLE_HIT_PADDING = 0.45;
/** Vertical clearance (meters) for projectile hits on ground breakables and chain blasts. */
export const SHOT_BREAKABLE_ELEVATION_TOLERANCE = 2.5;
export const EXPLOSION_ELEVATION_TOLERANCE = 2.5;

export function isExplosiveBarrel(prop) {
  return Boolean(prop && (prop.explosive === true || prop.kind === EXPLOSIVE_BARREL_KIND));
}

export function isShootableBreakable(prop) {
  if (!prop) return false;
  if (isExplosiveBarrel(prop)) return true;
  if (prop.kind === 'crate') return true;
  const spec = BREAKABLE_PROP_SPECS[prop.asset];
  return Boolean(spec?.canDropCoin);
}

/**
 * Create a player-triggered explosive hazard barrel prop record.
 */
export function makeExplosiveBarrelProp(id, pos, forward = null, opts = {}) {
  const frame = localFrame(normalize(pos), forward);
  return {
    id,
    kind: EXPLOSIVE_BARREL_KIND,
    asset: EXPLOSIVE_BARREL_ASSET,
    pos: frame.up,
    forward: frame.forward,
    radius: opts.radius ?? EXPLOSIVE_BARREL_RADIUS,
    scale: opts.scale ?? EXPLOSIVE_BARREL_SCALE,
    solid: false,
    breakable: true,
    explosive: true,
    blastRadius: opts.blastRadius ?? EXPLOSIVE_BARREL_BLAST_RADIUS,
    blastDamage: opts.blastDamage ?? EXPLOSIVE_BARREL_BLAST_DAMAGE,
    tint: opts.tint ?? EXPLOSIVE_BARREL_TINT,
    zone: opts.zone ?? 'countryside',
    ...(opts.townId ? { townId: opts.townId } : {}),
  };
}

function collectCandidateBreakables(breakablesState, extraBreakables, chunkPropStream, pos, queryDist, radius) {
  const lists = [];
  if (Array.isArray(breakablesState?.props) && breakablesState.props.length > 0) {
    lists.push(breakablesState.props);
  }
  if (Array.isArray(extraBreakables) && extraBreakables.length > 0) {
    lists.push(extraBreakables);
  }
  if (chunkPropStream && typeof chunkPropStream.queryBreakables === 'function' && pos) {
    const nearby = chunkPropStream.queryBreakables(pos, queryDist, radius);
    if (nearby.length > 0) lists.push(nearby);
  }
  return lists;
}

/**
 * Shared idempotent BFS chain-explosion resolver (ticket #123).
 * Handles Bomber deaths, explosive barrel detonations, and chained Bomber/barrel
 * detonations in a single tick with zero infinite loops, double-kills, or
 * double-rewards. Never damages the player's Car or On-foot character.
 */
export function resolveChainExplosions({
  initialBlasts = [],
  swarm = null,
  breakablesState = null,
  extraBreakables = null,
  chunkPropStream = null,
  radius = PLANET_RADIUS,
  initialDeadZombieIds = null,
  blastRadiusMultiplier = 1,
} = {}) {
  const chainRadiusMult = Math.max(0.1, Number(blastRadiusMultiplier) || 1);
  const killed = [];
  const damaged = [];
  const explodedBarrels = [];
  const explosions = [];
  if (!Array.isArray(initialBlasts) || initialBlasts.length === 0) {
    return { killed, damaged, explodedBarrels, explosions };
  }

  const processedZombieIds = new Set(initialDeadZombieIds ?? []);
  const detonatedBomberIds = new Set();
  const processedBarrelIds = new Set();
  const queue = [];

  for (let i = 0; i < initialBlasts.length; i++) {
    const b = initialBlasts[i];
    if (!b || !b.pos) continue;
    if (b.source === 'bomber' && b.sourceId != null) {
      detonatedBomberIds.add(b.sourceId);
      processedZombieIds.add(b.sourceId);
    }
    if (b.source === 'barrel' && b.sourceId != null) {
      processedBarrelIds.add(b.sourceId);
    }
    queue.push(b);
  }

  const newlyKilledIds = new Set();
  let head = 0;
  while (head < queue.length) {
    const blast = queue[head++];
    const blastRadius = Math.max(0, Number(blast.radius) || 0);
    const blastDamage = Math.max(0, Number(blast.damage) || 0);
    const blastElev = Number.isFinite(blast.elevationOffset) ? blast.elevationOffset : 0;
    explosions.push({
      pos: { x: blast.pos.x, y: blast.pos.y, z: blast.pos.z },
      radius: blastRadius,
      damage: blastDamage,
      source: blast.source ?? 'explosion',
      elevationOffset: blastElev,
    });

    // 1. Damage live Zombies inside blast radius (skipping already-dead / processed IDs).
    const zombies = swarm?.zombies ?? [];
    for (let i = 0; i < zombies.length; i++) {
      const z = zombies[i];
      if (!z || z.health <= 0 || processedZombieIds.has(z.id)) continue;
      const zElev = Number.isFinite(z.y) ? z.y : 0;
      if (Math.abs(blastElev - zElev) > EXPLOSION_ELEVATION_TOLERANCE) continue;
      if (!withinChordDistance(blast.pos, z.pos, blastRadius + 0.25, radius)) continue;
      if (greatCircleDistance(blast.pos, z.pos, radius) > blastRadius) continue;

      const outDir = tangentDirection(blast.pos, z.pos);
      if (outDir) z.lastHitDir = outDir;

      if (z.type === 'bomber') {
        // Chained Bomber ignites and detonates immediately (at most once).
        z.health = 0;
        processedZombieIds.add(z.id);
        newlyKilledIds.add(z.id);
        killed.push(z);
        if (!detonatedBomberIds.has(z.id)) {
          detonatedBomberIds.add(z.id);
          queue.push({
            pos: { x: z.pos.x, y: z.pos.y, z: z.pos.z },
            radius: BOMBER_BLAST_RADIUS * chainRadiusMult,
            damage: BOMBER_BLAST_DAMAGE,
            source: 'bomber',
            sourceId: z.id,
            elevationOffset: zElev,
          });
        }
      } else {
        z.health -= blastDamage;
        if (z.health <= 0) {
          z.health = 0;
          processedZombieIds.add(z.id);
          newlyKilledIds.add(z.id);
          killed.push(z);
        } else {
          z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
          damaged.push(z);
        }
      }
    }

    // 2. Chain-detonate unbroken explosive barrels inside blast radius.
    const lists = collectCandidateBreakables(
      breakablesState,
      extraBreakables,
      chunkPropStream,
      blast.pos,
      blastRadius + 2.0,
      radius,
    );
    for (let l = 0; l < lists.length; l++) {
      const list = lists[l];
      for (let i = 0; i < list.length; i++) {
        const prop = list[i];
        if (!isExplosiveBarrel(prop)) continue;
        if (processedBarrelIds.has(prop.id) || breakablesState?.brokenIds?.has(prop.id)) continue;
        const propElev = Number.isFinite(prop.elevationOffset)
          ? prop.elevationOffset
          : Number.isFinite(prop.y)
            ? prop.y
            : 0;
        if (Math.abs(blastElev - propElev) > EXPLOSION_ELEVATION_TOLERANCE) continue;
        const reach = blastRadius + (prop.radius ?? EXPLOSIVE_BARREL_RADIUS);
        if (!withinChordDistance(blast.pos, prop.pos, reach + 0.25, radius)) continue;
        if (greatCircleDistance(blast.pos, prop.pos, radius) > reach) continue;

        processedBarrelIds.add(prop.id);
        if (breakablesState?.brokenIds) {
          breakablesState.brokenIds.add(prop.id);
          breakablesState.brokenCount = (breakablesState.brokenCount ?? 0) + 1;
        }
        explodedBarrels.push(prop);
        queue.push({
          pos: { x: prop.pos.x, y: prop.pos.y, z: prop.pos.z },
          radius: (prop.blastRadius ?? EXPLOSIVE_BARREL_BLAST_RADIUS) * chainRadiusMult,
          damage: prop.blastDamage ?? EXPLOSIVE_BARREL_BLAST_DAMAGE,
          source: 'barrel',
          sourceId: prop.id,
          elevationOffset: propElev,
        });
      }
    }
  }

  if (newlyKilledIds.size > 0 && swarm && Array.isArray(swarm.zombies)) {
    for (let i = swarm.zombies.length - 1; i >= 0; i--) {
      if (newlyKilledIds.has(swarm.zombies[i].id)) {
        swarm.zombies.splice(i, 1);
      }
    }
    swarm.killedCount = (swarm.killedCount ?? 0) + killed.length;
  }

  return { killed, damaged, explodedBarrels, explosions };
}

/**
 * Detect player projectile hits against unbroken explosive hazard barrels and
 * smashable Cash crates. Returns hit props, initial barrel blast specs, spawned
 * coins, and surviving projectiles.
 */
export function detectShotBreakableHits(shots, breakablesState, opts = {}) {
  const broken = [];
  const detonatedBarrels = [];
  const initialBlasts = [];
  const coinsSpawned = [];
  const remaining = [];
  if (!Array.isArray(shots) || shots.length === 0 || !breakablesState) {
    return { broken, detonatedBarrels, initialBlasts, coinsSpawned, remaining: shots ? [...shots] : [] };
  }

  const planetRadius = opts.planetRadius ?? PLANET_RADIUS;
  const progression = opts.progression ?? null;
  const baseDropChance = opts.coinDropChance ?? CRATE_COIN_DROP_CHANCE;
  const dropMult = opts.dropChanceMultiplier ?? 1;
  const baseCoinValue = opts.coinValue ?? CRATE_COIN_VALUE;
  const valueMult = opts.valueMultiplier ?? 1;

  const staticTargets = [];
  const seenIds = new Set();
  const addCandidates = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.id || seenIds.has(p.id) || breakablesState.brokenIds.has(p.id)) continue;
      if (!isShootableBreakable(p)) continue;
      seenIds.add(p.id);
      staticTargets.push(p);
    }
  };
  addCandidates(breakablesState.props);
  addCandidates(opts.extraProps);

  for (let sIdx = 0; sIdx < shots.length; sIdx++) {
    const s = shots[sIdx];
    const shotElev = Number.isFinite(s.elevationOffset) ? s.elevationOffset : 0;
    const startPos = s.prevPos ?? s.pos;
    let chunkCandidates = null;
    if (
      Math.abs(shotElev) <= SHOT_BREAKABLE_ELEVATION_TOLERANCE &&
      opts.chunkPropStream &&
      typeof opts.chunkPropStream.queryBreakables === 'function'
    ) {
      const segLen = greatCircleDistance(startPos, s.pos, planetRadius);
      const midSum = {
        x: startPos.x + s.pos.x,
        y: startPos.y + s.pos.y,
        z: startPos.z + s.pos.z,
      };
      const midLen = Math.hypot(midSum.x, midSum.y, midSum.z);
      const queryCenter = midLen > 1e-6 ? normalize(midSum) : s.pos;
      const queryRadius = Math.max(6.0, segLen * 0.5 + 3.0);
      chunkCandidates = opts.chunkPropStream.queryBreakables(queryCenter, queryRadius, planetRadius);
    }

    let best = null;
    let bestT = Infinity;
    let bestDist = Infinity;

    const scanList = (list) => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const prop = list[i];
        if (!prop || breakablesState.brokenIds.has(prop.id) || !isShootableBreakable(prop)) continue;
        if (s.hitIds && s.hitIds.has(prop.id)) continue;
        const propElev = Number.isFinite(prop.elevationOffset)
          ? prop.elevationOffset
          : Number.isFinite(prop.y)
            ? prop.y
            : 0;
        if (Math.abs(shotElev - propElev) > SHOT_BREAKABLE_ELEVATION_TOLERANCE) continue;
        const hitRadius = (prop.radius ?? 0.85) + SHOT_BREAKABLE_HIT_PADDING;
        const { dist, t: segT } = pointToGreatCircleSegment(startPos, s.pos, prop.pos, planetRadius);
        if (dist <= hitRadius) {
          if (segT < bestT - 1e-6 || (Math.abs(segT - bestT) <= 1e-6 && dist < bestDist)) {
            best = prop;
            bestT = segT;
            bestDist = dist;
          }
        }
      }
    };
    scanList(staticTargets);
    scanList(chunkCandidates);

    if (best) {
      breakablesState.brokenIds.add(best.id);
      breakablesState.brokenCount = (breakablesState.brokenCount ?? 0) + 1;
      const spec = BREAKABLE_PROP_SPECS[best.asset];
      const explosive = isExplosiveBarrel(best);
      let droppedCoin = null;

      if (explosive) {
        detonatedBarrels.push(best);
        initialBlasts.push({
          pos: { x: best.pos.x, y: best.pos.y, z: best.pos.z },
          radius: best.blastRadius ?? EXPLOSIVE_BARREL_BLAST_RADIUS,
          damage: best.blastDamage ?? EXPLOSIVE_BARREL_BLAST_DAMAGE,
          source: 'barrel',
          sourceId: best.id,
        });
      } else {
        const rawChance = typeof best.coinDropChance === 'number' ? best.coinDropChance : baseDropChance;
        const dropChance = Math.max(0, Math.min(1, rawChance * dropMult));
        const rawValue = typeof best.coinValue === 'number' ? best.coinValue : baseCoinValue;
        const coinValue = Math.max(1, Math.round(rawValue * valueMult));
        if (breakablesState._rand() < dropChance) {
          const coin = progression ? spawnCoin(progression, best.pos, coinValue) : null;
          droppedCoin = {
            propId: best.id,
            pos: { x: best.pos.x, y: best.pos.y, z: best.pos.z },
            value: coinValue,
            coin,
          };
          breakablesState.coinsDropped = (breakablesState.coinsDropped ?? 0) + 1;
          coinsSpawned.push(droppedCoin);
        }
      }

      broken.push({
        prop: best,
        tint: best.tint ?? spec?.tint ?? 0xf97316,
        droppedCoin,
        explosive,
      });

      if ((s.pierceLeft ?? 0) > 0) {
        s.pierceLeft -= 1;
        if (!s.hitIds) s.hitIds = new Set();
        s.hitIds.add(best.id);
        remaining.push(s);
      }
    } else {
      remaining.push(s);
    }
  }

  return { broken, detonatedBarrels, initialBlasts, coinsSpawned, remaining };
}

/**
 * Apply flat hazard damage (Spitter goo 8 dmg, Bomber ram 28 dmg) to the active
 * Car, wrecking and safely ejecting the player if health reaches 0.
 */
export function applyHazardCarDamage(car, player, amount, planetRadius = PLANET_RADIUS) {
  const dmg = Math.max(0, Number(amount) || 0);
  if (!car || car.wrecked || dmg <= 0) {
    return { damage: 0, wrecked: false, ejected: false };
  }
  car.health = Math.max(0, car.health - dmg);
  if (car.health <= 0) {
    car.health = 0;
    car.wrecked = true;
    if (player) {
      exitCarOnSphere(player, car, planetRadius);
      player.hitGraceTimer = Math.max(player.hitGraceTimer ?? 0, PLAYER_HIT_GRACE_SECONDS);
    } else {
      car.vf = 0;
      car.vl = 0;
      car.drifting = false;
    }
    return { damage: dmg, wrecked: true, ejected: Boolean(player) };
  }
  return { damage: dmg, wrecked: false, ejected: false };
}

/**
 * Apply 1 Heart of hazard damage (Spitter goo, Bomber fuse, or Boss attack) to an On-foot
 * player, respecting `hitGraceTimer` and `playerInvulnTimer` (Quick Dash Rank 3 / Wreck eject),
 * and marking death at 0 Hearts.
 */
export function applyHazardHeartHit(player, attackerType = 'spitter') {
  if (
    !player ||
    player.dead ||
    player.hearts <= 0 ||
    (player.hitGraceTimer ?? 0) > 0 ||
    (player.playerInvulnTimer ?? 0) > 0
  ) {
    return { hit: false, died: false, attackerType: null };
  }
  player.hearts = Math.max(0, player.hearts - 1);
  player.hitGraceTimer = PLAYER_HIT_GRACE_SECONDS;
  const died = player.hearts <= 0;
  if (died) player.dead = true;
  return { hit: true, died, attackerType };
}

const HAZARDS_SEED_SALT = 0x71c4a23d;
const TOWN_OUTSKIRT_BARRELS_PER_TOWN = 3;
const COUNTRYSIDE_BARREL_TARGET = 28;
const CASH_CRATE_CLUSTER_TARGET = 14;

function randomUnitSpherePoint(rand) {
  const z = rand() * 2 - 1;
  const theta = rand() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return { x: r * Math.cos(theta), y: z, z: r * Math.sin(theta) };
}

function isHazardSpotClear(pos, propRadius, context, existing, sameClusterId, radius) {
  const {
    hqStart,
    towns,
    roads,
    roadWidth,
    distanceToRoadSegment,
    farmhouses,
    customers,
    foundCars,
    foundGuns,
    solidProps,
    breakableProps,
    roadShoulderProps,
    countrysideLandmarks,
    verticalLandmarks,
    biomeLandmarks,
  } = context;

  if (hqStart?.pos && greatCircleDistance(pos, hqStart.pos, radius) < propRadius + 14) {
    return false;
  }
  if (typeof distanceToRoadSegment === 'function') {
    const roadMin = roadWidth * 0.5 + propRadius + 2.5;
    for (let i = 0; i < roads.length; i++) {
      const r = roads[i];
      if (distanceToRoadSegment(pos, r.startPos, r.endPos, radius) < roadMin) return false;
    }
  }
  for (let i = 0; i < towns.length; i++) {
    const t = towns[i];
    const padR = t.padRadius ?? 105;
    if (greatCircleDistance(pos, t.center, radius) < padR + propRadius + 5.0) return false;
  }
  for (let i = 0; i < farmhouses.length; i++) {
    const fh = farmhouses[i];
    if (greatCircleDistance(pos, fh.center, radius) < (fh.padRadius ?? 26) + propRadius + 6.0) {
      return false;
    }
  }
  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    if (overlapsYardFootprint(c, pos, propRadius + 3.0, radius)) return false;
    if (c.gatePos && greatCircleDistance(pos, c.gatePos, radius) < propRadius + 10.0) return false;
    if (c.roadApproachPos && greatCircleDistance(pos, c.roadApproachPos, radius) < propRadius + 8.0) {
      return false;
    }
  }
  for (let i = 0; i < foundCars.length; i++) {
    if (greatCircleDistance(pos, foundCars[i].pos, radius) < propRadius + 8.0) return false;
  }
  for (let i = 0; i < foundGuns.length; i++) {
    if (greatCircleDistance(pos, foundGuns[i].pos, radius) < propRadius + 7.0) return false;
  }
  for (let i = 0; i < solidProps.length; i++) {
    const sp = solidProps[i];
    const minD = propRadius + (sp.radius ?? 1.2) + 2.0;
    if (withinChordDistance(pos, sp.pos, minD + 0.5, radius) && greatCircleDistance(pos, sp.pos, radius) < minD) {
      return false;
    }
  }
  for (let i = 0; i < breakableProps.length; i++) {
    const bp = breakableProps[i];
    const minD = propRadius + (bp.radius ?? 0.9) + 1.5;
    if (withinChordDistance(pos, bp.pos, minD + 0.5, radius) && greatCircleDistance(pos, bp.pos, radius) < minD) {
      return false;
    }
  }
  for (let i = 0; i < roadShoulderProps.length; i++) {
    const rsp = roadShoulderProps[i];
    const minD = propRadius + (rsp.radius ?? 1.0) + 1.5;
    if (withinChordDistance(pos, rsp.pos, minD + 0.5, radius) && greatCircleDistance(pos, rsp.pos, radius) < minD) {
      return false;
    }
  }
  for (let i = 0; i < countrysideLandmarks.length; i++) {
    const lm = countrysideLandmarks[i];
    const props = lm?.props ?? [];
    for (let j = 0; j < props.length; j++) {
      const lp = props[j];
      const minD = propRadius + (lp.radius ?? 1.2) + 2.0;
      if (withinChordDistance(pos, lp.pos, minD + 0.5, radius) && greatCircleDistance(pos, lp.pos, radius) < minD) {
        return false;
      }
    }
  }
  for (let i = 0; i < verticalLandmarks.length; i++) {
    const vl = verticalLandmarks[i];
    if (vl?.center && greatCircleDistance(pos, vl.center, radius) < (vl.padRadius ?? 30) + propRadius + 4.0) {
      return false;
    }
  }
  for (let i = 0; i < biomeLandmarks.length; i++) {
    const bl = biomeLandmarks[i];
    if (bl?.center && greatCircleDistance(pos, bl.center, radius) < (bl.radius ?? 16) + propRadius + 3.0) {
      return false;
    }
  }
  for (let i = 0; i < existing.length; i++) {
    const ex = existing[i];
    const pad = sameClusterId && ex.clusterId === sameClusterId ? 0.45 : 2.0;
    const minD = propRadius + (ex.radius ?? 0.9) + pad;
    if (withinChordDistance(pos, ex.pos, minD + 0.5, radius) && greatCircleDistance(pos, ex.pos, radius) < minD) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministically generate explosive hazard barrels (Town outskirts + countryside)
 * and countryside smashable Cash crate clusters, strictly clear of Roads, Towns,
 * Yards, Yard gates, Found Cars, Found Guns, and all sibling prop lists.
 */
export function buildWorldHazards({
  seed = 1,
  radius = PLANET_RADIUS,
  hqStart = null,
  towns = [],
  roads = [],
  roadWidth = 12,
  distanceToRoadSegment = null,
  farmhouses = [],
  customers = [],
  foundCars = [],
  foundGuns = [],
  solidProps = [],
  breakableProps = [],
  roadShoulderProps = [],
  countrysideLandmarks = [],
  verticalLandmarks = [],
  biomeLandmarks = [],
} = {}) {
  const normalizedSeed = Math.trunc(Number(seed)) >>> 0;
  const rand = mulberry32((normalizedSeed ^ HAZARDS_SEED_SALT) >>> 0);
  const context = {
    hqStart,
    towns,
    roads,
    roadWidth,
    distanceToRoadSegment,
    farmhouses,
    customers,
    foundCars,
    foundGuns,
    solidProps,
    breakableProps,
    roadShoulderProps,
    countrysideLandmarks,
    verticalLandmarks,
    biomeLandmarks,
  };

  const explosiveBarrels = [];
  const cashCrates = [];
  const cashCrateClusters = [];
  const allProps = [];
  let barrelSeq = 0;
  let crateSeq = 0;

  // 1. Town outskirts explosive barrels (outside town.padRadius, clear of Roads & Yard gates).
  for (let tIdx = 0; tIdx < towns.length; tIdx++) {
    const town = towns[tIdx];
    const frame = localFrame(town.center, town.forward);
    const padR = town.padRadius ?? 105;
    let placedForTown = 0;
    for (let attempt = 0; attempt < 36 && placedForTown < TOWN_OUTSKIRT_BARRELS_PER_TOWN; attempt++) {
      const angle = rand() * Math.PI * 2;
      const dist = padR + 8 + rand() * 26;
      const dir = rotateInTangentPlane(frame.forward, frame.up, angle);
      const pos = moveOnSphere(town.center, { x: dir.x * dist, y: dir.y * dist, z: dir.z * dist }, radius);
      if (!isHazardSpotClear(pos, EXPLOSIVE_BARREL_RADIUS, context, allProps, null, radius)) continue;
      const yawDir = rotateInTangentPlane(localFrame(pos).forward, pos, rand() * Math.PI * 2);
      const barrel = makeExplosiveBarrelProp(`hazard-barrel-${barrelSeq++}`, pos, yawDir, {
        zone: 'town-outskirts',
        townId: town.id,
      });
      explosiveBarrels.push(barrel);
      allProps.push(barrel);
      placedForTown += 1;
    }
  }

  // 2. Countryside explosive barrels (with occasional 2-barrel chain pairs).
  let countrysideBarrels = 0;
  for (let attempt = 0; attempt < 260 && countrysideBarrels < COUNTRYSIDE_BARREL_TARGET; attempt++) {
    const anchor = randomUnitSpherePoint(rand);
    if (!isHazardSpotClear(anchor, EXPLOSIVE_BARREL_RADIUS, context, allProps, null, radius)) continue;
    const frame = localFrame(anchor);
    const primaryFwd = rotateInTangentPlane(frame.forward, frame.up, rand() * Math.PI * 2);
    const primary = makeExplosiveBarrelProp(`hazard-barrel-${barrelSeq++}`, anchor, primaryFwd, {
      zone: 'countryside',
    });
    explosiveBarrels.push(primary);
    allProps.push(primary);
    countrysideBarrels += 1;

    // 45% chance to place a partner barrel 3.8-5.2 m away for chain-reaction setups.
    if (countrysideBarrels < COUNTRYSIDE_BARREL_TARGET && rand() < 0.45) {
      for (let pTry = 0; pTry < 6; pTry++) {
        const ang = rand() * Math.PI * 2;
        const d = 3.8 + rand() * 1.4;
        const dir = rotateInTangentPlane(frame.forward, frame.up, ang);
        const partnerPos = moveOnSphere(anchor, { x: dir.x * d, y: dir.y * d, z: dir.z * d }, radius);
        if (!isHazardSpotClear(partnerPos, EXPLOSIVE_BARREL_RADIUS, context, allProps, null, radius)) continue;
        const partnerFwd = rotateInTangentPlane(localFrame(partnerPos).forward, partnerPos, rand() * Math.PI * 2);
        const partner = makeExplosiveBarrelProp(`hazard-barrel-${barrelSeq++}`, partnerPos, partnerFwd, {
          zone: 'countryside',
        });
        explosiveBarrels.push(partner);
        allProps.push(partner);
        countrysideBarrels += 1;
        break;
      }
    }
  }

  // 3. Countryside smashable Cash crate clusters (3-4 crates mixing small, medium, and wide).
  for (let attempt = 0; attempt < 240 && cashCrateClusters.length < CASH_CRATE_CLUSTER_TARGET; attempt++) {
    const anchor = randomUnitSpherePoint(rand);
    const anchorRadius = BREAKABLE_PROP_SPECS['crate-wide'].radius;
    if (!isHazardSpotClear(anchor, anchorRadius, context, allProps, null, radius)) continue;

    const clusterId = `cash-cluster-${cashCrateClusters.length}`;
    const frame = localFrame(anchor);
    const desiredCount = 3 + (rand() < 0.45 ? 1 : 0);
    const clusterCrates = [];

    for (let k = 0; k < desiredCount; k++) {
      // Guarantee 'crate-wide' appears regularly alongside small & medium crates.
      const asset =
        k === 0
          ? 'crate-wide'
          : CASH_CRATE_ASSETS[Math.floor(rand() * CASH_CRATE_ASSETS.length)];
      const spec = BREAKABLE_PROP_SPECS[asset];
      let pos = null;
      if (k === 0) {
        pos = anchor;
      } else {
        for (let sTry = 0; sTry < 10; sTry++) {
          const ang = (k / desiredCount) * Math.PI * 2 + (rand() - 0.5) * 0.9;
          const dist = 2.4 + rand() * 1.3;
          const dir = rotateInTangentPlane(frame.forward, frame.up, ang);
          const cand = moveOnSphere(anchor, { x: dir.x * dist, y: dir.y * dist, z: dir.z * dist }, radius);
          if (isHazardSpotClear(cand, spec.radius, context, allProps, clusterId, radius)) {
            pos = cand;
            break;
          }
        }
      }
      if (!pos) continue;
      const cFrame = localFrame(pos);
      const forward = rotateInTangentPlane(cFrame.forward, cFrame.up, rand() * Math.PI * 2);
      const crate = {
        id: `cash-crate-${crateSeq++}`,
        clusterId,
        kind: 'crate',
        asset,
        pos,
        forward,
        radius: spec.radius,
        scale: spec.scale,
        solid: false,
        breakable: true,
        cashCluster: true,
        coinDropChance: 1.0,
        coinValue: CASH_CRATE_COIN_VALUE,
        tint: spec.tint,
      };
      clusterCrates.push(crate);
      cashCrates.push(crate);
      allProps.push(crate);
    }

    if (clusterCrates.length >= 2) {
      cashCrateClusters.push({
        id: clusterId,
        center: anchor,
        radius: 4.5,
        crates: clusterCrates,
      });
    }
  }

  return {
    explosiveBarrels,
    cashCrates,
    cashCrateClusters,
    allProps,
  };
}
