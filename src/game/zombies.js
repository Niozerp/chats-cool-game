// Logic layer: Zombie swarm simulation, endless horizon-biased spawning,
// targeting, ramming, Gun damage, and Radar projection (ticket #49).
// Pure, zero three.js or DOM dependencies.

import {
  PLANET_RADIUS,
  dot,
  normalize,
  localFrame,
  rotateInTangentPlane,
  advanceOnSphere,
  moveOnSphere,
  greatCircleDistance,
  distanceToGreatCircleSegment,
  withinChordDistance,
  tangentDirection,
} from './sphere.js';
import { mulberry32 } from './terrain.js';
import { querySolidObstacles } from './survival.js';
import {
  overlapsYardFootprint,
  resolveBossYardExclusion,
  resolveCircleYardCollision,
  YARD_BROADPHASE_RADIUS,
} from './yard.js';

/** Logical asset name from Kenney's Animated Characters Survivors kit. */
export const ZOMBIE_ASSET = 'zombie-a';
/** Maximum live Zombies on the Planet at once (mobile-first budget). */
export const ZOMBIE_CAP = 150;
/** Opening Run grace period in seconds before Zombies begin spawning. */
export const GRACE_PERIOD_SECONDS = 15;
/** Run time (seconds) when Runner Zombies enter the horizon spawn pool (0:45). */
export const RUNNER_INTRO_SECONDS = 45;
/** Run time (seconds) when Spitter Zombies enter the horizon spawn pool (1:30). */
export const SPITTER_INTRO_SECONDS = 90;
/** Run time (seconds) when Bomber Zombies enter the horizon spawn pool (2:15). */
export const BOMBER_INTRO_SECONDS = 135;
/** Run time (seconds) when Brute Zombies enter the horizon spawn pool (2:45). */
export const BRUTE_INTRO_SECONDS = 165;
/** Range (meters) at which a Spitter stops to telegraph its lobbed goo attack. */
export const SPITTER_STOP_RANGE = 14;
/** Telegraph duration (seconds) before a Spitter launches its goo arc. */
export const SPITTER_TELEGRAPH_SECONDS = 0.85;
/** Flight duration (seconds) for a lobbed Spitter goo projectile. */
export const SPITTER_GOO_FLIGHT_SECONDS = 0.6;
/** Cooldown (seconds) between Spitter attacks. */
export const SPITTER_COOLDOWN_SECONDS = 2.4;
/** Ground landing ring radius (meters) for Spitter goo impact. */
export const SPITTER_LANDING_RADIUS = 2.2;
/** Car health chip damage dealt by a Spitter goo impact. */
export const SPITTER_CAR_DAMAGE = 8;
/** Peak parabolic arc height (meters) of a lobbed Spitter goo projectile. */
export const SPITTER_GOO_ARC_HEIGHT = 4.2;
/** Flat Car damage dealt when ramming an unrammable Bomber. */
export const BOMBER_RAM_CAR_DAMAGE = 28;
/** Outward bump impulse speed (m/s) applied to the Car when ramming a Bomber. */
export const BOMBER_RAM_BUMP_SPEED = 7.5;
/** Blast radius (meters) of a Bomber explosion against nearby Zombies and barrels. */
export const BOMBER_BLAST_RADIUS = 6;
/** Damage dealt by a Bomber explosion to nearby Zombies. */
export const BOMBER_BLAST_DAMAGE = 8;
/** Distance (meters) at which a Bomber triggers its On-foot proximity fuse. */
export const BOMBER_FUSE_TRIGGER_RADIUS = 3.2;
/** Telegraph duration (seconds) of a Bomber's On-foot pulsing fuse before detonation. */
export const BOMBER_FUSE_SECONDS = 0.75;
/** Blast radius (meters) within which a Bomber's On-foot fuse hits the player for 1 Heart. */
export const BOMBER_FUSE_PLAYER_HIT_RADIUS = 3.5;
/** Base horizon spawn waves per second right after the grace period ends. */
export const SPAWN_RATE_BASE = 0.8;
/** Additional spawn waves per second added per minute of Run time. */
export const SPAWN_RATE_PER_MINUTE = 0.7;
/** Maximum continuous spawn wave rate (waves per second). */
export const SPAWN_RATE_MAX = 6;
/** Run seconds required for Zombie health multiplier to double. */
export const HEALTH_SCALE_DOUBLE_SECONDS = 180;
/** Minimum meters past the visual horizon where new Zombies appear. */
export const SPAWN_HORIZON_MARGIN_MIN = 8;
/** Maximum meters past the visual horizon where new Zombies appear. */
export const SPAWN_HORIZON_MARGIN_MAX = 28;
/** Share of horizon spawns biased into the forward travel arc. */
export const SPAWN_AHEAD_BIAS = 0.75;
/** Half-angle (radians) of the forward travel spawn cone. */
export const SPAWN_AHEAD_HALF_ANGLE = Math.PI * 0.4;
/** Min/max Walkers spawned together when a Walker crowd arrives. */
export const WALKER_CROWD_MIN = 3;
export const WALKER_CROWD_MAX = 5;
/** Distance past the horizon at which straggler Zombies recycle. */
export const DESPAWN_HORIZON_MARGIN = 110;
/** Range at which approaching a Customer home triggers its seeded crowd. */
export const CUSTOMER_SEED_RADIUS = 140;
/** Min/max Zombies seeded around each Customer's home. */
export const CUSTOMER_CROWD_MIN = 6;
export const CUSTOMER_CROWD_MAX = 10;
/** Seeded Yard crowd multiplier for Crowded Yard Deliveries (ticket #121). */
export const CROWDED_YARD_MULTIPLIER = 1.75;
/** Run time (seconds) after which Crowded Yard guarantees at least 1 Runner or Spitter. */
export const CROWDED_YARD_ELITE_MIN_RUN_TIME = 180;
/** Minimum Car speed (m/s) to ram-kill a Walker or Runner. */
export const RAM_MIN_SPEED = 8;
/** Small fractional Car speed loss per rammed Zombie. */
export const RAM_SPEED_LOSS = 0.08;
/** Base ram kill damage dealt to rammable Zombies (Walker/Runner/Spitter) at ramming speed. */
export const RAM_BASE_DAMAGE = 3;
/** Contact radius (meters) between Car center and a rammed Zombie. */
export const RAM_HIT_RADIUS = 2.1;
/** Outward knockback impulse for rammable Zombies that survive a high-HP ram hit. */
const RAM_KNOCKBACK_SPEED = 14;
const RAM_KNOCKBACK_DURATION = 0.22;
const RAM_HIT_COOLDOWN = 0.22;
/** Default Gun damage per projectile hit. */
export const GUN_BASE_DAMAGE = 1;
/** White hit-flash duration (seconds) on non-lethal Zombie hits (60-80 ms, ticket #120). */
export const ZOMBIE_HIT_FLASH_DURATION = 0.07;
/** Directional Gun hit knockback profiles (lighter flinch on Brutes, none on Bosses). */
export const ZOMBIE_HIT_KNOCKBACK = Object.freeze({
  default: Object.freeze({ speed: 5.5, duration: 0.12 }),
  brute: Object.freeze({ speed: 1.8, duration: 0.08 }),
  boss: Object.freeze({ speed: 0, duration: 0 }),
});
/** Radar detection radius around the active body, in meters. */
export const RADAR_RANGE = 90;
/** Base solid body radius (meters) of a Zombie for obstacle and crowd separation. */
export const ZOMBIE_BODY_RADIUS = 0.45;
/** Minimum solid separation (meters) between a Zombie and the player On foot. */
export const ZOMBIE_PLAYER_MIN_DIST = 0.95;
/** Minimum solid separation (meters) between a Zombie and a Car hull when not rammed. */
export const ZOMBIE_CAR_MIN_DIST = 2.0;
/** Vertical elevation clearance (meters) for Zombie/hazard/separation isolation. */
export const ZOMBIE_ELEVATION_CLEARANCE = 2.5;
/** Optional Boss Zombie combat & clearance constants (ticket #125). */
export const BOSS_BODY_RADIUS = ZOMBIE_BODY_RADIUS * 2.4;
export const BOSS_SLAM_TRIGGER_RANGE = 6.5;
export const BOSS_SLAM_TELEGRAPH_SECONDS = 1.1;
export const BOSS_SLAM_RADIUS = 6.0;
export const BOSS_SLAM_CAR_DAMAGE = 25;
export const BOSS_SLAM_KNOCKBACK_SPEED = 9.0;
export const BOSS_CHARGE_MIN_RANGE = 10;
export const BOSS_CHARGE_MAX_RANGE = 22;
export const BOSS_CHARGE_TELEGRAPH_SECONDS = 1.1;
export const BOSS_CHARGE_DURATION = 0.9;
export const BOSS_CHARGE_SPEED = 7.5;
export const BOSS_CHARGE_HIT_RADIUS = 2.6;
export const BOSS_CHARGE_CAR_DAMAGE = 20;
export const BOSS_ATTACK_COOLDOWN_SECONDS = 2.6;
export const BOSS_YARD_GATE_EXCLUSION_RADIUS = 7.0;
export const BOSS_YARD_SPAWN_GATE_CLEARANCE = 18.0;
export const BOSS_RESTAURANT_SPAWN_CLEARANCE = 16.0;

/** Dedicated optional Boss Zombie archetype (kept outside ordinary 5-type swarm pool). */
export const BOSS_ZOMBIE_SPEC = Object.freeze({
  type: 'boss',
  speed: 2.6,
  baseHealth: 90,
  rammable: false,
  isBoss: true,
  scale: 2.4,
  tint: 0xfbbf24,
  radarColor: '#fbbf24',
  radarShape: 'crown',
  radarRadius: 5.2,
  introTime: Infinity,
});

const SWARM_SEED_SALT = 0x51f15e1d;

/**
 * The three Zombie types (GLOSSARY.md):
 * - Walker: slow (~2 m/s), weak, arrives in crowds, rammable.
 * - Runner: fast (~7 m/s), fragile, rammable.
 * - Brute: slow (~1.5 m/s), tough, cannot be rammed.
 */
export const ZOMBIE_TYPES = {
  walker: {
    type: 'walker',
    speed: 2.0,
    baseHealth: 2,
    rammable: true,
    scale: 1.0,
    tint: 0x8fd175,
    radarColor: '#4ade80',
    radarShape: 'circle',
    radarRadius: 2.8,
    introTime: GRACE_PERIOD_SECONDS,
  },
  runner: {
    type: 'runner',
    speed: 7.0,
    baseHealth: 1,
    rammable: true,
    scale: 0.88,
    tint: 0xff7a59,
    radarColor: '#fb7185',
    radarShape: 'triangle',
    radarRadius: 3.1,
    introTime: RUNNER_INTRO_SECONDS,
  },
  spitter: {
    type: 'spitter',
    speed: 2.4,
    baseHealth: 3,
    rammable: true,
    scale: 1.05,
    tint: 0xa3e635,
    radarColor: '#a3e635',
    radarShape: 'diamond',
    radarRadius: 3.3,
    introTime: SPITTER_INTRO_SECONDS,
  },
  bomber: {
    type: 'bomber',
    speed: 3.2,
    baseHealth: 4,
    rammable: false,
    scale: 1.15,
    tint: 0xfb923c,
    radarColor: '#fb923c',
    radarShape: 'starburst',
    radarRadius: 3.8,
    introTime: BOMBER_INTRO_SECONDS,
  },
  brute: {
    type: 'brute',
    speed: 1.5,
    baseHealth: 12,
    rammable: false,
    scale: 1.55,
    tint: 0x9b6bff,
    radarColor: '#c084fc',
    radarShape: 'square',
    radarRadius: 4.2,
    introTime: BRUTE_INTRO_SECONDS,
  },
};

function offsetOnSphere(originPos, refForward, angle, dist, radius = PLANET_RADIUS) {
  const frame = localFrame(originPos, refForward);
  const dir = rotateInTangentPlane(frame.forward, frame.up, angle);
  return moveOnSphere(frame.up, { x: dir.x * dist, y: dir.y * dist, z: dir.z * dist }, radius);
}

function pushZombieFromPoint(z, centerPos, minDist, radius = PLANET_RADIUS) {
  if (!withinChordDistance(z.pos, centerPos, minDist, radius)) return false;
  const dist = greatCircleDistance(centerPos, z.pos, radius);
  if (dist >= minDist) return false;
  const push = minDist - dist + 1e-4;
  const inward = tangentDirection(z.pos, centerPos);
  const outDir = inward
    ? { x: -inward.x, y: -inward.y, z: -inward.z }
    : localFrame(z.pos, z.forward).forward;
  const moved = advanceOnSphere(
    z.pos,
    { x: outDir.x * push, y: outDir.y * push, z: outDir.z * push },
    [z.forward],
    radius,
  );
  z.pos = moved.pos;
  z.forward = moved.vectors[0];
  return true;
}

function separateZombieCrowd(zombies, focusPos, radius = PLANET_RADIUS) {
  const n = zombies.length;
  if (n < 2) return;
  const frame = localFrame(focusPos);
  const cellSize = 2.0;
  const invCell = 1 / cellSize;

  for (let iter = 0; iter < 2; iter++) {
    const grid = new Map();
    const cellCoords = new Int32Array(n * 2);

    for (let i = 0; i < n; i++) {
      const p = zombies[i].pos;
      const lx = (p.x * frame.right.x + p.y * frame.right.y + p.z * frame.right.z) * radius;
      const lz = (p.x * frame.forward.x + p.y * frame.forward.y + p.z * frame.forward.z) * radius;
      const cx = Math.floor(lx * invCell);
      const cz = Math.floor(lz * invCell);
      cellCoords[i * 2] = cx;
      cellCoords[i * 2 + 1] = cz;
      const key = (cx + 16384) * 32768 + (cz + 16384);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(i);
    }

    for (let i = 0; i < n; i++) {
      const a = zombies[i];
      const cx = cellCoords[i * 2];
      const cz = cellCoords[i * 2 + 1];

      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = grid.get((cx + ox + 16384) * 32768 + (cz + oz + 16384));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const j = bucket[k];
            if (j <= i) continue;
            const b = zombies[j];
            const minDist = ZOMBIE_BODY_RADIUS * ((a.scale ?? 1) + (b.scale ?? 1));
            const dx = b.pos.x - a.pos.x;
            const dy = b.pos.y - a.pos.y;
            const dz = b.pos.z - a.pos.z;
            const chordSq = dx * dx + dy * dy + dz * dz;
            const maxChord = minDist / radius;
            if (chordSq >= maxChord * maxChord) continue;

            const dist = Math.sqrt(chordSq) * radius;
            const halfPush = (minDist - dist) * 0.5 + 1e-4;
            let dir = dist > 1e-4 ? tangentDirection(a.pos, b.pos) : null;
            if (!dir) {
              const aFrame = localFrame(a.pos, a.forward);
              const angle = ((a.id * 7 + b.id * 13) % 16) * (Math.PI / 8);
              dir = rotateInTangentPlane(aFrame.forward, aFrame.up, angle);
            }

            const movedA = advanceOnSphere(
              a.pos,
              { x: -dir.x * halfPush, y: -dir.y * halfPush, z: -dir.z * halfPush },
              [a.forward],
              radius,
            );
            a.pos = movedA.pos;
            a.forward = movedA.vectors[0];

            const movedB = advanceOnSphere(
              b.pos,
              { x: dir.x * halfPush, y: dir.y * halfPush, z: dir.z * halfPush },
              [b.forward],
              radius,
            );
            b.pos = movedB.pos;
            b.forward = movedB.vectors[0];
          }
        }
      }
    }
  }
}

/**
 * Create a freshly seeded Zombie swarm state for a Run.
 * @param {number} [seed]
 */
export function createZombieSwarm(seed = 1) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  return {
    zombies: [],
    gooProjectiles: [],
    runTime: 0,
    spawnBudget: 0,
    killedCount: 0,
    nextId: 1,
    nextGooId: 1,
    seededCustomerIds: new Set(),
    seededCrowdedDeliveryIds: new Set(),
    _rand: mulberry32((normalizedSeed ^ SWARM_SEED_SALT) >>> 0),
  };
}

/**
 * Spawn a single Zombie of `type` at unit sphere `pos`, respecting ZOMBIE_CAP.
 * Returns the new Zombie or null when at cap.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 * @param {'walker' | 'runner' | 'brute'} type
 * @param {{ x: number, y: number, z: number }} pos
 * @param {{ forward?: { x: number, y: number, z: number }, healthScale?: number }} [opts]
 */
/** Resolve solid body radius (meters) for obstacle/yard separation by Zombie scale/type. */
export function getZombieBodyRadius(z) {
  if (!z) return ZOMBIE_BODY_RADIUS;
  if (z.type === 'boss' || z.isBoss) return BOSS_BODY_RADIUS;
  const scale = Number.isFinite(z.scale) && z.scale > 0 ? Math.max(1, z.scale) : 1;
  return ZOMBIE_BODY_RADIUS * scale;
}

/** Resolve spec for ordinary Zombie types or the optional Boss Zombie. */
export function getZombieSpec(type) {
  if (type === 'boss') return BOSS_ZOMBIE_SPEC;
  return ZOMBIE_TYPES[type] ?? null;
}

/** Return true when a live optional Boss Zombie is currently on the Planet. */
export function hasActiveBoss(swarm) {
  const list = swarm?.zombies ?? [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].type === 'boss' && list[i].health > 0) return true;
  }
  return false;
}

export function spawnZombie(swarm, type, pos, opts = {}) {
  if (swarm.zombies.length >= ZOMBIE_CAP) return null;
  const spec = getZombieSpec(type);
  if (!spec) throw new RangeError(`Unknown Zombie type: ${type}`);
  const healthScale = opts.healthScale ?? 1;
  const maxHealth = Math.max(1, Math.ceil(spec.baseHealth * healthScale));
  const frame = localFrame(normalize(pos), opts.forward ?? null);
  const zombie = {
    id: swarm.nextId++,
    type: spec.type,
    pos: frame.up,
    forward: frame.forward,
    speed: spec.speed,
    health: maxHealth,
    maxHealth,
    rammable: spec.rammable,
    isBoss: Boolean(spec.isBoss),
    scale: spec.scale,
    tint: spec.tint,
    shamblePhase: swarm._rand() * Math.PI * 2,
    hitFlashTimer: 0,
    lastHitDir: null,
    ...(spec.type === 'spitter'
      ? { spitState: 'chase', spitTimer: 0, spitTargetPos: null }
      : {}),
    ...(spec.type === 'bomber'
      ? { fuseActive: false, fuseTimer: 0, fuseDuration: BOMBER_FUSE_SECONDS }
      : {}),
    ...(spec.type === 'boss'
      ? {
          bossState: 'chase',
          bossTimer: 0,
          bossAttackCooldown: 1.4,
          bossNextAttack: 'slam',
          bossSlamPos: null,
          bossChargeDir: null,
          bossChargeHitApplied: false,
        }
      : {}),
  };
  swarm.zombies.push(zombie);
  return zombie;
}

/**
 * Continuous Zombie spawn rate (waves per second) at `runTime` seconds into a Run.
 * Zero during the 15 s grace period; scales smoothly upward thereafter.
 * @param {number} runTime seconds
 */
export function spawnRateForTime(runTime) {
  if (runTime < GRACE_PERIOD_SECONDS) return 0;
  const activeMinutes = (runTime - GRACE_PERIOD_SECONDS) / 60;
  return Math.min(SPAWN_RATE_MAX, SPAWN_RATE_BASE + activeMinutes * SPAWN_RATE_PER_MINUTE);
}

/**
 * Zombie health multiplier at `runTime` seconds into a Run.
 * @param {number} runTime seconds
 */
export function healthScaleForTime(runTime) {
  if (runTime <= 0) return 1;
  return Math.pow(2, runTime / HEALTH_SCALE_DOUBLE_SECONDS);
}

function pickZombieType(rand, runTime, dinnerRushActive = false) {
  const minutes = Math.max(0, (runTime - GRACE_PERIOD_SECONDS) / 60);
  const eliteScale = dinnerRushActive ? 0.55 : 1;
  const bruteChance =
    runTime >= BRUTE_INTRO_SECONDS
      ? Math.min(0.12, 0.05 + Math.max(0, (runTime - BRUTE_INTRO_SECONDS) / 60) * 0.02) * eliteScale
      : 0;
  const bomberChance =
    runTime >= BOMBER_INTRO_SECONDS
      ? Math.min(0.13, 0.07 + Math.max(0, (runTime - BOMBER_INTRO_SECONDS) / 60) * 0.02) * eliteScale
      : 0;
  const spitterChance =
    runTime >= SPITTER_INTRO_SECONDS
      ? Math.min(0.16, 0.09 + Math.max(0, (runTime - SPITTER_INTRO_SECONDS) / 60) * 0.02) * eliteScale
      : 0;
  const baseRunnerChance =
    runTime >= RUNNER_INTRO_SECONDS ? Math.min(0.28, 0.16 + minutes * 0.025) : 0;
  const runnerChance = dinnerRushActive
    ? Math.min(0.42, baseRunnerChance + 0.12)
    : baseRunnerChance;
  const r = rand();
  let acc = bruteChance;
  if (r < acc) return 'brute';
  acc += bomberChance;
  if (r < acc) return 'bomber';
  acc += spitterChance;
  if (r < acc) return 'spitter';
  acc += runnerChance;
  if (r < acc) return 'runner';
  return 'walker';
}

function pickHorizonSpawnPos(originPos, travelForward, horizonDist, rand, radius = PLANET_RADIUS) {
  const biasedAhead = rand() < SPAWN_AHEAD_BIAS;
  const angle = biasedAhead
    ? (rand() * 2 - 1) * SPAWN_AHEAD_HALF_ANGLE
    : (rand() * 2 - 1) * Math.PI;
  const dist = horizonDist + SPAWN_HORIZON_MARGIN_MIN + rand() * (SPAWN_HORIZON_MARGIN_MAX - SPAWN_HORIZON_MARGIN_MIN);
  return offsetOnSphere(originPos, travelForward, angle, dist, radius);
}

function makeRoomForCrowd(swarm, needed, anchorPos, radius) {
  const overflow = swarm.zombies.length + needed - ZOMBIE_CAP;
  if (overflow <= 0) return;
  const ranked = swarm.zombies
    .map((z, idx) => ({ idx, isBoss: z.type === 'boss', dist: greatCircleDistance(anchorPos, z.pos, radius) }))
    .filter((entry) => !entry.isBoss)
    .sort((a, b) => b.dist - a.dist)
    .slice(0, overflow)
    .map((entry) => entry.idx)
    .sort((a, b) => b - a);
  for (const idx of ranked) {
    swarm.zombies.splice(idx, 1);
  }
}

function isBossSpawnPositionClear(pos, ctx, radius) {
  const yards = ctx.yards ?? ctx.layout?.customers ?? ctx.customers ?? [];
  for (let i = 0; i < yards.length; i++) {
    const y = yards[i];
    if (!y) continue;
    if (y.center && typeof y.halfWidth === 'number' && overlapsYardFootprint(y, pos, 6, radius)) {
      return false;
    }
    if (y.gatePos && greatCircleDistance(pos, y.gatePos, radius) < BOSS_YARD_SPAWN_GATE_CLEARANCE) {
      return false;
    }
    if (y.doorPos && greatCircleDistance(pos, y.doorPos, radius) < BOSS_YARD_SPAWN_GATE_CLEARANCE) {
      return false;
    }
  }
  const towns = ctx.layout?.towns ?? [];
  for (let i = 0; i < towns.length; i++) {
    const rest = towns[i]?.restaurant;
    if (rest?.pickupPos && greatCircleDistance(pos, rest.pickupPos, radius) < BOSS_RESTAURANT_SPAWN_CLEARANCE) {
      return false;
    }
  }
  if (ctx.layout || ctx.solidObstacles) {
    const nearby = querySolidObstacles(pos, 16, ctx.layout ?? null, ctx.solidObstacles ?? null, radius);
    for (let i = 0; i < nearby.length; i++) {
      const obs = nearby[i];
      if (greatCircleDistance(pos, obs.pos, radius) < obs.radius + BOSS_BODY_RADIUS + 2.0) {
        return false;
      }
    }
  }
  const roads = ctx.roads ?? ctx.layout?.roads ?? [];
  for (let i = 0; i < roads.length; i++) {
    const road = roads[i];
    if (road?.startPos && road?.endPos) {
      const roadHalf = (road.width ?? 10) * 0.5;
      if (distanceToGreatCircleSegment(pos, road.startPos, road.endPos, radius) < roadHalf + BOSS_BODY_RADIUS + 2.0) {
        return false;
      }
    }
    const shoulder = road?.shoulderBreakables;
    if (Array.isArray(shoulder)) {
      for (let j = 0; j < shoulder.length; j++) {
        const prop = shoulder[j];
        if (!prop?.pos) continue;
        const minClear = (prop.radius ?? 0.9) + BOSS_BODY_RADIUS + 2.0;
        if (withinChordDistance(pos, prop.pos, minClear, radius) && greatCircleDistance(pos, prop.pos, radius) < minClear) {
          return false;
        }
      }
    }
  }
  const propLists = [
    ctx.breakableProps ?? ctx.layout?.breakableProps,
    ctx.hazardProps ?? ctx.layout?.hazardProps,
  ];
  for (let l = 0; l < propLists.length; l++) {
    const list = propLists[l];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const prop = list[i];
      if (!prop?.pos) continue;
      const minClear = (prop.radius ?? 0.9) + BOSS_BODY_RADIUS + 2.0;
      if (withinChordDistance(pos, prop.pos, minClear, radius) && greatCircleDistance(pos, prop.pos, radius) < minClear) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Spawn one optional Boss Zombie near the forward horizon, recycling 1 farthest
 * ordinary Zombie if at ZOMBIE_CAP (150) and guaranteeing full clearance from
 * Yards, Yard gates, Restaurant pickups, and solid obstacles (ticket #125).
 */
export function spawnBossZombie(swarm, ctx = {}) {
  if (!swarm || hasActiveBoss(swarm)) return null;
  const radius = ctx.radius ?? PLANET_RADIUS;
  const focusPos = ctx.focusPos ?? ctx.carPos ?? ctx.playerPos ?? { x: 0, y: 1, z: 0 };
  const travelForward = ctx.travelForward ?? localFrame(focusPos).forward;
  const horizonDist = ctx.horizonDist ?? 110;
  const healthScale =
    healthScaleForTime(swarm.runTime) * Math.max(0.1, Number(ctx.healthScaleMultiplier) || 1);

  let chosenPos = null;
  // Try deterministic candidates near the forward horizon, widening arc if blocked.
  for (let attempt = 0; attempt < 28; attempt++) {
    const spread = attempt < 10 ? SPAWN_AHEAD_HALF_ANGLE * 0.55 : attempt < 20 ? Math.PI * 0.75 : Math.PI;
    const angle = (swarm._rand() * 2 - 1) * spread;
    const dist = horizonDist + 8 + swarm._rand() * 16;
    const candidate = offsetOnSphere(focusPos, travelForward, angle, dist, radius);
    if (isBossSpawnPositionClear(candidate, ctx, radius)) {
      chosenPos = candidate;
      break;
    }
  }
  if (!chosenPos) return null;
  makeRoomForCrowd(swarm, 1, focusPos, radius);
  return spawnZombie(swarm, 'boss', chosenPos, { healthScale });
}

/**
 * Seed a crowd of Zombies around a Customer's home once per Customer.
 * Recycles farthest Zombies if near ZOMBIE_CAP so every Customer gets a crowd.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 * @param {{ id: string, gatePos: { x: number, y: number, z: number }, doorPos?: { x: number, y: number, z: number } }} customer
 * @param {{ radius?: number }} [opts]
 */
export function seedCustomerCrowd(swarm, customer, opts = {}) {
  if (!customer) return [];
  const crowded = Boolean(opts.crowded);
  const deliveryId = opts.deliveryId ?? null;
  if (crowded) {
    if (deliveryId != null && swarm.seededCrowdedDeliveryIds?.has(deliveryId)) return [];
  } else if (swarm.seededCustomerIds.has(customer.id)) {
    return [];
  }
  const radius = opts.radius ?? PLANET_RADIUS;
  const anchor = customer.gatePos ?? customer.doorPos;
  if (!anchor) return [];
  const baseCount =
    CUSTOMER_CROWD_MIN + Math.floor(swarm._rand() * (CUSTOMER_CROWD_MAX - CUSTOMER_CROWD_MIN + 1));
  const crowdMult = crowded ? (opts.crowdMultiplier ?? CROWDED_YARD_MULTIPLIER) : 1;
  const count = Math.round(baseCount * crowdMult);
  makeRoomForCrowd(swarm, count, anchor, radius);
  swarm.seededCustomerIds.add(customer.id);
  if (crowded && deliveryId != null) {
    swarm.seededCrowdedDeliveryIds?.add(deliveryId);
  }
  const healthScale =
    healthScaleForTime(swarm.runTime) * Math.max(0.1, Number(opts.healthScaleMultiplier) || 1);
  const eliteTypes = ZOMBIE_TYPES.spitter ? ['runner', 'spitter'] : ['runner'];
  const guaranteeElite = crowded && swarm.runTime >= CROWDED_YARD_ELITE_MIN_RUN_TIME;
  const spawned = [];
  for (let i = 0; i < count; i++) {
    if (swarm.zombies.length >= ZOMBIE_CAP) break;
    const angle = swarm._rand() * Math.PI * 2;
    const dist = 4 + swarm._rand() * 14;
    const pos = offsetOnSphere(anchor, null, angle, dist, radius);
    let type;
    if (i === 0 && guaranteeElite) {
      type = eliteTypes[Math.floor(swarm._rand() * eliteTypes.length)];
    } else {
      type = i === 0 && swarm._rand() < 0.35 ? 'runner' : 'walker';
    }
    const z = spawnZombie(swarm, type, pos, { healthScale });
    if (z) spawned.push(z);
  }
  return spawned;
}

/**
 * Resolve the active target position for Zombies:
 * - On foot (`driving === false`): the player (empty Cars are ignored).
 * - Inside a Car (`driving === true`): the Car.
 * @param {{ driving: boolean, playerPos: { x: number, y: number, z: number }, carPos: { x: number, y: number, z: number } }} pose
 */
export function resolveZombieTarget({ driving, playerPos, carPos }) {
  return driving ? carPos : playerPos;
}

/**
 * Step the Zombie swarm one fixed tick.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 * @param {number} dt seconds
 * @param {{
 *   driving: boolean,
 *   car: { pos: { x: number, y: number, z: number }, forward?: { x: number, y: number, z: number }, vf?: number, vl?: number },
 *   playerPos: { x: number, y: number, z: number },
 *   travelForward?: { x: number, y: number, z: number },
 *   horizonDist?: number,
 *   customers?: Array<{ id: string, gatePos: { x: number, y: number, z: number }, doorPos?: { x: number, y: number, z: number } }>,
 *   radius?: number,
 * }} ctx
 */
export function stepZombies(swarm, dt, ctx) {
  const radius = ctx.radius ?? PLANET_RADIUS;
  const horizonDist = ctx.horizonDist ?? 110;
  const playerElev = Number.isFinite(ctx.playerElevation)
    ? ctx.playerElevation
    : Number.isFinite(ctx.player?.y)
      ? ctx.player.y
      : Number.isFinite(ctx.playerPos?.elevationOffset)
        ? ctx.playerPos.elevationOffset
        : 0;
  const targetPos = resolveZombieTarget({
    driving: ctx.driving,
    playerPos: ctx.playerPos,
    carPos: ctx.car?.pos ?? ctx.playerPos,
  });
  const focusPos = targetPos;
  const travelForward = ctx.travelForward ?? ctx.car?.forward ?? localFrame(focusPos).forward;

  swarm.runTime += dt;
  const spawned = [];

  // Despawn stragglers far behind the horizon so the cap stays active nearby.
  const despawnDist = horizonDist + DESPAWN_HORIZON_MARGIN;
  for (let i = swarm.zombies.length - 1; i >= 0; i--) {
    if (greatCircleDistance(focusPos, swarm.zombies[i].pos, radius) > despawnDist) {
      swarm.zombies.splice(i, 1);
    }
  }

  // Seed nearby Customer homes once the grace period ends.
  if (swarm.runTime >= GRACE_PERIOD_SECONDS && ctx.customers) {
    const crowdedYard = ctx.crowdedYard ?? null;
    for (const c of ctx.customers) {
      const isCrowdedTarget = Boolean(
        crowdedYard &&
          crowdedYard.customerId === c.id &&
          !swarm.seededCrowdedDeliveryIds?.has(crowdedYard.deliveryId),
      );
      if (!isCrowdedTarget && swarm.seededCustomerIds.has(c.id)) continue;
      if (greatCircleDistance(focusPos, c.gatePos, radius) <= CUSTOMER_SEED_RADIUS) {
        spawned.push(
          ...seedCustomerCrowd(swarm, c, {
            radius,
            crowded: isCrowdedTarget,
            deliveryId: isCrowdedTarget ? crowdedYard.deliveryId : null,
            healthScaleMultiplier: ctx.healthScaleMultiplier,
          }),
        );
      }
    }
  }

  const healthScaleMultiplier = Math.max(0.1, Number(ctx.healthScaleMultiplier) || 1);
  const spawnRateMultiplier = Math.max(0, Number(ctx.spawnRateMultiplier ?? 1));
  const dinnerRushActive = Boolean(ctx.dinnerRushActive);

  // Endless horizon-biased spawning after the grace period.
  // Walkers arrive in tight crowds; Runners and Brutes arrive individually.
  const rate = spawnRateForTime(swarm.runTime) * spawnRateMultiplier;
  if (rate > 0 && swarm.zombies.length < ZOMBIE_CAP) {
    swarm.spawnBudget += rate * dt;
    const healthScale = healthScaleForTime(swarm.runTime) * healthScaleMultiplier;
    while (swarm.spawnBudget >= 1 && swarm.zombies.length < ZOMBIE_CAP) {
      swarm.spawnBudget -= 1;
      const anchor = pickHorizonSpawnPos(focusPos, travelForward, horizonDist, swarm._rand, radius);
      const type = pickZombieType(swarm._rand, swarm.runTime, dinnerRushActive);
      if (type === 'walker') {
        const crowdSize = WALKER_CROWD_MIN + Math.floor(swarm._rand() * (WALKER_CROWD_MAX - WALKER_CROWD_MIN + 1));
        for (let i = 0; i < crowdSize && swarm.zombies.length < ZOMBIE_CAP; i++) {
          const memberPos = i === 0
            ? anchor
            : offsetOnSphere(anchor, null, swarm._rand() * Math.PI * 2, 2 + swarm._rand() * 5, radius);
          const finalPos = greatCircleDistance(focusPos, memberPos, radius) > horizonDist ? memberPos : anchor;
          const z = spawnZombie(swarm, 'walker', finalPos, { healthScale });
          if (z) spawned.push(z);
        }
      } else {
        const z = spawnZombie(swarm, type, anchor, { healthScale });
        if (z) spawned.push(z);
      }
    }
  } else if (swarm.zombies.length >= ZOMBIE_CAP) {
    swarm.spawnBudget = Math.min(swarm.spawnBudget, 1);
  }

  if (!Array.isArray(swarm.gooProjectiles)) swarm.gooProjectiles = [];
  const bossSlams = [];
  const bossChargeHits = [];
  // Converge every live Zombie on the resolved target at its per-type speed,
  // or slide outward when under a Heart-hit pushback impulse. Spitters stop at
  // SPITTER_STOP_RANGE (14 m), telegraph for 0.85 s, then lob a goo arc.
  // Optional Boss Zombies alternate telegraphed 1.1 s ground slams and short charges.
  for (const z of swarm.zombies) {
    if (z.pushback && z.pushback.time > 0) {
      const frac = z.pushback.time / Math.max(1e-6, z.pushback.duration);
      const step = z.pushback.speed * frac * dt;
      if (step > 1e-6) {
        const moved = advanceOnSphere(
          z.pos,
          {
            x: z.pushback.dir.x * step,
            y: z.pushback.dir.y * step,
            z: z.pushback.dir.z * step,
          },
          [z.forward, z.pushback.dir],
          radius,
        );
        z.pos = moved.pos;
        z.forward = moved.vectors[0];
        z.pushback.dir = moved.vectors[1];
      }
      z.pushback.time -= dt;
      if (z.pushback.time <= 0) z.pushback = null;
    } else if (z.type === 'spitter') {
      const dist = greatCircleDistance(z.pos, targetPos, radius);
      if (z.spitState === 'telegraph') {
        const aimDir = tangentDirection(z.pos, z.spitTargetPos ?? targetPos);
        if (aimDir) z.forward = aimDir;
        z.spitTimer -= dt;
        if (z.spitTimer <= 0) {
          const landPos = z.spitTargetPos ? { ...z.spitTargetPos } : { ...targetPos };
          const gooId = (swarm.nextGooId ?? 0) + 1;
          swarm.nextGooId = gooId;
          swarm.gooProjectiles.push({
            id: gooId,
            spitterId: z.id,
            startPos: { ...z.pos },
            targetPos: landPos,
            pos: { ...z.pos },
            elapsed: 0,
            duration: SPITTER_GOO_FLIGHT_SECONDS,
            radius: SPITTER_LANDING_RADIUS,
            carDamage: SPITTER_CAR_DAMAGE,
            arcHeight: SPITTER_GOO_ARC_HEIGHT,
            altitude: 0.9,
            elevationOffset: Number.isFinite(z.y) ? z.y : 0,
          });
          z.spitState = 'cooldown';
          z.spitTimer = SPITTER_COOLDOWN_SECONDS;
          z.spitTargetPos = null;
        }
      } else {
        if (z.spitState === 'cooldown') {
          z.spitTimer -= dt;
          if (z.spitTimer <= 0) {
            z.spitState = 'chase';
            z.spitTimer = 0;
          }
        }
        if (dist <= SPITTER_STOP_RANGE) {
          const dir = tangentDirection(z.pos, targetPos);
          if (dir) z.forward = dir;
          if (z.spitState === 'chase') {
            z.spitState = 'telegraph';
            z.spitTimer = SPITTER_TELEGRAPH_SECONDS;
            z.spitTargetPos = { x: targetPos.x, y: targetPos.y, z: targetPos.z };
          }
        } else {
          const dir = tangentDirection(z.pos, targetPos);
          if (dir) {
            const step = Math.min(dist - SPITTER_STOP_RANGE, z.speed * dt);
            if (step > 1e-6) {
              const moved = advanceOnSphere(
                z.pos,
                { x: dir.x * step, y: dir.y * step, z: dir.z * step },
                [dir],
                radius,
              );
              z.pos = moved.pos;
              z.forward = moved.vectors[0];
            }
            if (greatCircleDistance(z.pos, targetPos, radius) <= SPITTER_STOP_RANGE + 1e-3 && z.spitState === 'chase') {
              z.spitState = 'telegraph';
              z.spitTimer = SPITTER_TELEGRAPH_SECONDS;
              z.spitTargetPos = { x: targetPos.x, y: targetPos.y, z: targetPos.z };
            }
          }
        }
      }
    } else if (z.type === 'boss') {
      z.bossAttackCooldown = Math.max(0, (z.bossAttackCooldown ?? 0) - dt);
      const dist = greatCircleDistance(z.pos, targetPos, radius);
      if (z.bossState === 'slamTelegraph') {
        const aimDir = tangentDirection(z.pos, z.bossSlamPos ?? targetPos);
        if (aimDir) z.forward = aimDir;
        z.bossTimer = (z.bossTimer ?? 0) - dt;
        if (z.bossTimer <= 0) {
          const slamCenter = z.bossSlamPos ? { ...z.bossSlamPos } : { ...z.pos };
          const carHit = Boolean(
            ctx.driving &&
              ctx.car &&
              !ctx.car.wrecked &&
              ctx.car.pos &&
              greatCircleDistance(ctx.car.pos, slamCenter, radius) <= BOSS_SLAM_RADIUS,
          );
          const playerHit = Boolean(
            !ctx.driving &&
              ctx.playerPos &&
              greatCircleDistance(ctx.playerPos, slamCenter, radius) <= BOSS_SLAM_RADIUS,
          );
          if (carHit && ctx.car) {
            const carFrame = localFrame(ctx.car.pos, ctx.car.forward ?? null);
            const knockDir =
              tangentDirection(slamCenter, ctx.car.pos) ?? {
                x: -carFrame.forward.x,
                y: -carFrame.forward.y,
                z: -carFrame.forward.z,
              };
            if (typeof ctx.car.vf === 'number') {
              ctx.car.vf += dot(knockDir, carFrame.forward) * BOSS_SLAM_KNOCKBACK_SPEED;
            }
            if (typeof ctx.car.vl === 'number') {
              ctx.car.vl -= dot(knockDir, carFrame.right) * BOSS_SLAM_KNOCKBACK_SPEED;
            }
          }
          bossSlams.push({
            zombieId: z.id,
            pos: slamCenter,
            radius: BOSS_SLAM_RADIUS,
            carHit,
            carDamage: carHit ? BOSS_SLAM_CAR_DAMAGE : 0,
            playerHit,
            attackerType: 'boss',
          });
          z.bossState = 'chase';
          z.bossTimer = 0;
          z.bossSlamPos = null;
          z.bossAttackCooldown = BOSS_ATTACK_COOLDOWN_SECONDS;
          z.bossNextAttack = 'charge';
        }
      } else if (z.bossState === 'chargeTelegraph') {
        if (z.bossChargeDir) z.forward = localFrame(z.pos, z.bossChargeDir).forward;
        z.bossTimer = (z.bossTimer ?? 0) - dt;
        if (z.bossTimer <= 0) {
          z.bossState = 'charging';
          z.bossTimer = BOSS_CHARGE_DURATION;
          z.bossChargeHitApplied = false;
        }
      } else if (z.bossState === 'charging') {
        const dir = z.bossChargeDir ?? tangentDirection(z.pos, targetPos) ?? localFrame(z.pos, z.forward).forward;
        const step = BOSS_CHARGE_SPEED * dt;
        if (step > 1e-6 && dir) {
          const moved = advanceOnSphere(
            z.pos,
            { x: dir.x * step, y: dir.y * step, z: dir.z * step },
            [dir],
            radius,
          );
          z.pos = moved.pos;
          z.forward = moved.vectors[0];
          z.bossChargeDir = moved.vectors[0];
        }
        if (!z.bossChargeHitApplied) {
          const hitDist = greatCircleDistance(z.pos, targetPos, radius);
          if (hitDist <= BOSS_CHARGE_HIT_RADIUS) {
            z.bossChargeHitApplied = true;
            bossChargeHits.push({
              zombieId: z.id,
              pos: { ...z.pos },
              carHit: Boolean(ctx.driving && ctx.car && !ctx.car.wrecked),
              carDamage: ctx.driving && ctx.car && !ctx.car.wrecked ? BOSS_CHARGE_CAR_DAMAGE : 0,
              playerHit: Boolean(!ctx.driving && ctx.playerPos),
              attackerType: 'boss',
            });
          }
        }
        z.bossTimer = (z.bossTimer ?? 0) - dt;
        if (z.bossTimer <= 0) {
          z.bossState = 'chase';
          z.bossTimer = 0;
          z.bossChargeDir = null;
          z.bossAttackCooldown = BOSS_ATTACK_COOLDOWN_SECONDS;
          z.bossNextAttack = 'slam';
        }
      } else {
        if (z.bossAttackCooldown <= 0 && dist <= BOSS_SLAM_TRIGGER_RANGE) {
          const aimDir = tangentDirection(z.pos, targetPos);
          if (aimDir) z.forward = aimDir;
          z.bossState = 'slamTelegraph';
          z.bossTimer = BOSS_SLAM_TELEGRAPH_SECONDS;
          z.bossSlamPos = { x: z.pos.x, y: z.pos.y, z: z.pos.z };
        } else if (
          z.bossAttackCooldown <= 0 &&
          dist >= BOSS_CHARGE_MIN_RANGE &&
          dist <= BOSS_CHARGE_MAX_RANGE
        ) {
          const lockDir = tangentDirection(z.pos, targetPos);
          if (lockDir) {
            z.forward = lockDir;
            z.bossChargeDir = { ...lockDir };
            z.bossState = 'chargeTelegraph';
            z.bossTimer = BOSS_CHARGE_TELEGRAPH_SECONDS;
          }
        } else if (dist > 0.25) {
          const dir = tangentDirection(z.pos, targetPos);
          if (dir) {
            const step = Math.min(dist, z.speed * dt);
            const moved = advanceOnSphere(
              z.pos,
              { x: dir.x * step, y: dir.y * step, z: dir.z * step },
              [dir],
              radius,
            );
            z.pos = moved.pos;
            z.forward = moved.vectors[0];
          }
        }
      }
    } else if (z.type === 'bomber' && z.fuseActive) {
      const dir = tangentDirection(z.pos, targetPos);
      if (dir) z.forward = dir;
      z.fuseTimer = Math.max(0, z.fuseTimer - dt);
    } else {
      const dist = greatCircleDistance(z.pos, targetPos, radius);
      const bomberElevOk = Math.abs(playerElev - (z.y ?? 0)) <= ZOMBIE_ELEVATION_CLEARANCE;
      if (z.type === 'bomber' && !ctx.driving && ctx.playerPos && bomberElevOk && dist <= BOMBER_FUSE_TRIGGER_RADIUS) {
        const dir = tangentDirection(z.pos, targetPos);
        if (dir) z.forward = dir;
        z.fuseActive = true;
        z.fuseTimer = BOMBER_FUSE_SECONDS;
        z.fuseDuration = BOMBER_FUSE_SECONDS;
      } else if (dist > 0.25) {
        const dir = tangentDirection(z.pos, targetPos);
        if (dir) {
          const step = Math.min(dist, z.speed * dt);
          const moved = advanceOnSphere(
            z.pos,
            { x: dir.x * step, y: dir.y * step, z: dir.z * step },
            [dir],
            radius,
          );
          z.pos = moved.pos;
          z.forward = moved.vectors[0];
          if (
            z.type === 'bomber' &&
            !ctx.driving &&
            ctx.playerPos &&
            bomberElevOk &&
            greatCircleDistance(z.pos, ctx.playerPos, radius) <= BOMBER_FUSE_TRIGGER_RADIUS
          ) {
            z.fuseActive = true;
            z.fuseTimer = BOMBER_FUSE_SECONDS;
            z.fuseDuration = BOMBER_FUSE_SECONDS;
          }
        }
      }
    }
    z.shamblePhase += dt * (4 + z.speed * 1.4);
  }

  for (const z of swarm.zombies) {
    if (z.ramHitCooldown > 0) {
      z.ramHitCooldown = Math.max(0, z.ramHitCooldown - dt);
    }
    if (z.hitFlashTimer > 0) {
      z.hitFlashTimer = Math.max(0, z.hitFlashTimer - dt);
    }
  }

  // Bomber detonations: On-foot fuse expiration and unrammable Car contact blast.
  const bomberDetonations = [];
  for (let i = swarm.zombies.length - 1; i >= 0; i--) {
    const z = swarm.zombies[i];
    if (z.type !== 'bomber' || z.health <= 0) continue;
    if (z.fuseActive && z.fuseTimer <= 0) {
      z.health = 0;
      swarm.zombies.splice(i, 1);
      const zElev = Number.isFinite(z.y) ? z.y : 0;
      const playerHit = Boolean(
        !ctx.driving &&
          ctx.playerPos &&
          Math.abs(playerElev - zElev) <= ZOMBIE_ELEVATION_CLEARANCE &&
          greatCircleDistance(ctx.playerPos, z.pos, radius) <= BOMBER_FUSE_PLAYER_HIT_RADIUS,
      );
      bomberDetonations.push({
        zombie: z,
        pos: { x: z.pos.x, y: z.pos.y, z: z.pos.z },
        radius: BOMBER_BLAST_RADIUS,
        damage: BOMBER_BLAST_DAMAGE,
        cause: 'fuse',
        playerHit,
        attackerType: 'bomber',
        elevationOffset: zElev,
      });
    }
  }

  let prevCarPos = ctx.prevCarPos ?? ctx.car?.prevPos ?? null;
  if (!prevCarPos && ctx.car?.pos && swarm._prevCarPos && swarm._prevCarRef === ctx.car) {
    const carSpeed = Math.hypot(ctx.car.vf ?? 0, ctx.car.vl ?? 0);
    const maxStep = Math.max(15, (carSpeed + 10) * Math.max(dt, 0.05) * 2);
    if (greatCircleDistance(swarm._prevCarPos, ctx.car.pos, radius) <= maxStep) {
      prevCarPos = swarm._prevCarPos;
    }
  }
  const carDistToZombie = (zPos) =>
    prevCarPos
      ? distanceToGreatCircleSegment(zPos, prevCarPos, ctx.car.pos, radius)
      : greatCircleDistance(ctx.car.pos, zPos, radius);

  if (ctx.driving && ctx.car && !ctx.car.wrecked && ctx.car.pos) {
    const carElev = ctx.car.elevationOffset ?? 0;
    for (let i = swarm.zombies.length - 1; i >= 0; i--) {
      const z = swarm.zombies[i];
      if (z.type !== 'bomber' || z.health <= 0) continue;
      if (Math.abs(carElev - (z.y ?? 0)) > 2.2) continue;
      if (carDistToZombie(z.pos) <= RAM_HIT_RADIUS) {
        z.health = 0;
        swarm.zombies.splice(i, 1);
        const carFrame = localFrame(ctx.car.pos, ctx.car.forward ?? null);
        const bumpDir =
          tangentDirection(z.pos, ctx.car.pos) ?? {
            x: -carFrame.forward.x,
            y: -carFrame.forward.y,
            z: -carFrame.forward.z,
          };
        const forwardBump = dot(bumpDir, carFrame.forward);
        const rightBump = dot(bumpDir, carFrame.right);
        if (typeof ctx.car.vf === 'number') {
          ctx.car.vf = ctx.car.vf * 0.65 + forwardBump * BOMBER_RAM_BUMP_SPEED;
        }
        if (typeof ctx.car.vl === 'number') {
          ctx.car.vl = ctx.car.vl * 0.65 - rightBump * BOMBER_RAM_BUMP_SPEED;
        }
        bomberDetonations.push({
          zombie: z,
          pos: { x: z.pos.x, y: z.pos.y, z: z.pos.z },
          radius: BOMBER_BLAST_RADIUS,
          damage: BOMBER_BLAST_DAMAGE,
          cause: 'car-ram',
          carDamage: BOMBER_RAM_CAR_DAMAGE,
          bumpDir,
          attackerType: 'bomber',
          elevationOffset: Number.isFinite(z.y) ? z.y : 0,
        });
      }
    }
  }

  // Ramming: a Car moving above RAM_MIN_SPEED deals ram damage to rammable Zombies
  // on contact with a small speed loss, re-checking speed after each hit. Brutes survive.
  const rammed = [];
  const ramDamaged = [];
  if (ctx.driving && ctx.car) {
    const carElev = ctx.car.elevationOffset ?? 0;
    const ramSpeedLossMult = ctx.ramSpeedLossMultiplier ?? 1;
    const effectiveLoss = Math.min(0.95, Math.max(0, RAM_SPEED_LOSS * ramSpeedLossMult));
    const damp = 1 - effectiveLoss;
    const ramDamage = RAM_BASE_DAMAGE + Math.max(0, ctx.ramBonusDamage ?? 0);
    for (let i = swarm.zombies.length - 1; i >= 0; i--) {
      const carSpeed = Math.hypot(ctx.car.vf ?? 0, ctx.car.vl ?? 0);
      if (carSpeed < RAM_MIN_SPEED) break;
      const z = swarm.zombies[i];
      if (!z.rammable || z.health <= 0 || (z.ramHitCooldown ?? 0) > 0) continue;
      if (Math.abs(carElev - (z.y ?? 0)) > 2.2) continue;
      if (carDistToZombie(z.pos) <= RAM_HIT_RADIUS) {
        z.health -= ramDamage;
        if (typeof ctx.car.vf === 'number') ctx.car.vf *= damp;
        if (typeof ctx.car.vl === 'number') ctx.car.vl *= damp;
        const ramDir =
          (ctx.car.forward ? localFrame(z.pos, ctx.car.forward).forward : null) ??
          tangentDirection(ctx.car.pos, z.pos) ??
          localFrame(z.pos, z.forward).forward;
        z.lastHitDir = ramDir;
        if (z.health <= 0) {
          z.health = 0;
          swarm.zombies.splice(i, 1);
          swarm.killedCount += 1;
          rammed.push(z);
        } else {
          z.ramHitCooldown = RAM_HIT_COOLDOWN;
          z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
          const away = tangentDirection(ctx.car.pos, z.pos) ?? ramDir;
          z.pushback = {
            dir: away,
            speed: RAM_KNOCKBACK_SPEED,
            time: RAM_KNOCKBACK_DURATION,
            duration: RAM_KNOCKBACK_DURATION,
          };
          pushZombieFromPoint(z, ctx.car.pos, ZOMBIE_CAR_MIN_DIST, radius);
          ramDamaged.push(z);
        }
      }
    }
  }

  const enforceCarAndPlayerRings = () => {
    if (ctx.car && ctx.car.pos) {
      const carElev = Number.isFinite(ctx.car.elevationOffset) ? ctx.car.elevationOffset : 0;
      const carSpeed = Math.hypot(ctx.car.vf ?? 0, ctx.car.vl ?? 0);
      for (let i = 0; i < swarm.zombies.length; i++) {
        const z = swarm.zombies[i];
        if (Math.abs(carElev - (z.y ?? 0)) > ZOMBIE_ELEVATION_CLEARANCE) continue;
        if (!ctx.driving || carSpeed < RAM_MIN_SPEED || !z.rammable) {
          pushZombieFromPoint(z, ctx.car.pos, ZOMBIE_CAR_MIN_DIST, radius);
        }
      }
    }
    if (!ctx.driving && ctx.playerPos) {
      for (let i = 0; i < swarm.zombies.length; i++) {
        const z = swarm.zombies[i];
        if (Math.abs(playerElev - (z.y ?? 0)) > ZOMBIE_ELEVATION_CLEARANCE) continue;
        pushZombieFromPoint(z, ctx.playerPos, ZOMBIE_PLAYER_MIN_DIST, radius);
      }
    }
  };

  // Solid separation:
  // 1) Keep Zombies outside Car/Player before crowd separation so inner-ring crowds spread tangentially.
  enforceCarAndPlayerRings();

  // 2) Separate neighboring Zombies so crowds stay readable.
  if (swarm.zombies.length > 1) {
    separateZombieCrowd(swarm.zombies, focusPos, radius);
  }

  // 3) Enforce world obstacles, Yard fences, and final Car/Player rings.
  if (swarm.zombies.length > 0 && (ctx.layout || ctx.solidObstacles)) {
    const nearbyObstacles = querySolidObstacles(
      focusPos,
      despawnDist,
      ctx.layout ?? null,
      ctx.solidObstacles ?? null,
      radius,
    );
    if (nearbyObstacles.length > 0) {
      for (let i = 0; i < swarm.zombies.length; i++) {
        const z = swarm.zombies[i];
        const zRadius = getZombieBodyRadius(z);
        for (let j = 0; j < nearbyObstacles.length; j++) {
          const obs = nearbyObstacles[j];
          pushZombieFromPoint(z, obs.pos, obs.radius + zRadius, radius);
        }
      }
    }
  }

  const rawYards = ctx.yards ?? ctx.layout?.customers ?? ctx.customers;
  if (swarm.zombies.length > 0 && rawYards && rawYards.length > 0) {
    const yardQueryDist = despawnDist + YARD_BROADPHASE_RADIUS;
    const nearbyYards = [];
    for (let i = 0; i < rawYards.length; i++) {
      const y = rawYards[i];
      if (!y || !y.center || typeof y.halfWidth !== 'number') continue;
      if (withinChordDistance(y.center, focusPos, yardQueryDist, radius)) {
        nearbyYards.push(y);
      }
    }
    if (nearbyYards.length > 0) {
      for (let i = 0; i < swarm.zombies.length; i++) {
        const z = swarm.zombies[i];
        if (z.type === 'boss') {
          resolveBossYardExclusion(
            z,
            nearbyYards,
            BOSS_BODY_RADIUS,
            BOSS_YARD_GATE_EXCLUSION_RADIUS,
            radius,
          );
        } else {
          resolveCircleYardCollision(z, nearbyYards, getZombieBodyRadius(z), radius);
        }
      }
    }
  }

  enforceCarAndPlayerRings();

  // Step in-flight Spitter goo projectiles along parabolic arcs and resolve landing-ring impacts.
  const gooImpacts = [];
  const spitterCarHits = [];
  const spitterPlayerHits = [];
  for (let i = swarm.gooProjectiles.length - 1; i >= 0; i--) {
    const g = swarm.gooProjectiles[i];
    g.elapsed += dt;
    const frac = Math.min(1, g.elapsed / Math.max(1e-6, g.duration));
    const totalDist = greatCircleDistance(g.startPos, g.targetPos, radius);
    if (totalDist > 1e-4 && frac < 1) {
      const dir = tangentDirection(g.startPos, g.targetPos);
      if (dir) {
        const d = totalDist * frac;
        g.pos = moveOnSphere(g.startPos, { x: dir.x * d, y: dir.y * d, z: dir.z * d }, radius);
      }
    } else {
      g.pos = { x: g.targetPos.x, y: g.targetPos.y, z: g.targetPos.z };
    }
    g.altitude = 0.9 * (1 - frac) + Math.sin(Math.PI * frac) * (g.arcHeight ?? SPITTER_GOO_ARC_HEIGHT);
    if (g.elapsed >= g.duration) {
      swarm.gooProjectiles.splice(i, 1);
      const hitRadius = g.radius ?? SPITTER_LANDING_RADIUS;
      gooImpacts.push({
        id: g.id,
        pos: g.targetPos,
        radius: hitRadius,
      });
      const gooElev = Number.isFinite(g.elevationOffset) ? g.elevationOffset : 0;
      if (ctx.driving && ctx.car && !ctx.car.wrecked && ctx.car.pos) {
        const carElev = Number.isFinite(ctx.car.elevationOffset) ? ctx.car.elevationOffset : 0;
        if (
          Math.abs(carElev - gooElev) <= ZOMBIE_ELEVATION_CLEARANCE &&
          greatCircleDistance(ctx.car.pos, g.targetPos, radius) <= hitRadius
        ) {
          spitterCarHits.push({
            pos: g.targetPos,
            damage: g.carDamage ?? SPITTER_CAR_DAMAGE,
            attackerType: 'spitter',
          });
        }
      } else if (!ctx.driving && ctx.playerPos) {
        if (
          Math.abs(playerElev - gooElev) <= ZOMBIE_ELEVATION_CLEARANCE &&
          greatCircleDistance(ctx.playerPos, g.targetPos, radius) <= hitRadius
        ) {
          spitterPlayerHits.push({
            pos: g.targetPos,
            attackerType: 'spitter',
          });
        }
      }
    }
  }

  swarm._prevCarPos = ctx.car?.pos ? { ...ctx.car.pos } : null;
  swarm._prevCarRef = ctx.car ?? null;

  return {
    spawned,
    rammed,
    ramDamaged,
    gooImpacts,
    spitterCarHits,
    spitterPlayerHits,
    bomberDetonations,
    bossSlams,
    bossChargeHits,
  };
}

/**
 * Return all active Boss ground-slam and charge telegraphs for ground-ring rendering.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 */
export function getActiveBossTelegraphs(swarm) {
  const rings = [];
  if (!swarm) return rings;
  const list = swarm.zombies ?? [];
  for (let i = 0; i < list.length; i++) {
    const z = list[i];
    if (!z || z.type !== 'boss' || z.health <= 0) continue;
    if (z.bossState === 'slamTelegraph' && z.bossSlamPos) {
      const progress = Math.max(
        0,
        Math.min(1, 1 - (z.bossTimer ?? 0) / BOSS_SLAM_TELEGRAPH_SECONDS),
      );
      rings.push({
        id: `boss-slam-${z.id}`,
        zombieId: z.id,
        kind: 'slam',
        pos: z.bossSlamPos,
        radius: BOSS_SLAM_RADIUS,
        progress,
      });
    } else if (z.bossState === 'chargeTelegraph') {
      const progress = Math.max(
        0,
        Math.min(1, 1 - (z.bossTimer ?? 0) / BOSS_CHARGE_TELEGRAPH_SECONDS),
      );
      rings.push({
        id: `boss-charge-${z.id}`,
        zombieId: z.id,
        kind: 'charge',
        pos: z.pos,
        dir: z.bossChargeDir ?? z.forward,
        radius: 2.4,
        progress,
      });
    }
  }
  return rings;
}

/**
 * Return all active Bomber On-foot pulsing fuse telegraphs for ground-ring rendering.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 */
export function getActiveBomberFuses(swarm) {
  const fuses = [];
  if (!swarm) return fuses;
  for (let i = 0; i < swarm.zombies.length; i++) {
    const z = swarm.zombies[i];
    if (z.type === 'bomber' && z.fuseActive && z.health > 0) {
      const dur = z.fuseDuration ?? BOMBER_FUSE_SECONDS;
      const progress = Math.max(0, Math.min(1, 1 - z.fuseTimer / Math.max(1e-6, dur)));
      fuses.push({
        id: `bomber-fuse-${z.id}`,
        zombieId: z.id,
        pos: z.pos,
        radius: BOMBER_FUSE_PLAYER_HIT_RADIUS,
        progress,
        remaining: z.fuseTimer,
      });
    }
  }
  return fuses;
}

/**
 * Return all active Spitter ground landing-ring telegraphs (both during the
 * 0.85 s pre-shot windup and while lobbed goo projectiles are in flight).
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 */
export function getActiveSpitterTelegraphs(swarm) {
  const rings = [];
  if (!swarm) return rings;
  for (let i = 0; i < swarm.zombies.length; i++) {
    const z = swarm.zombies[i];
    if (z.type === 'spitter' && z.spitState === 'telegraph' && z.spitTargetPos) {
      const progress = Math.max(0, Math.min(1, 1 - z.spitTimer / SPITTER_TELEGRAPH_SECONDS));
      rings.push({
        id: `spit-telegraph-${z.id}`,
        pos: z.spitTargetPos,
        radius: SPITTER_LANDING_RADIUS,
        phase: 'telegraph',
        progress,
      });
    }
  }
  const gooList = swarm.gooProjectiles ?? [];
  for (let i = 0; i < gooList.length; i++) {
    const g = gooList[i];
    const progress = Math.max(0, Math.min(1, g.elapsed / Math.max(1e-6, g.duration)));
    rings.push({
      id: `spit-flight-${g.id}`,
      pos: g.targetPos,
      radius: g.radius ?? SPITTER_LANDING_RADIUS,
      phase: 'flight',
      progress,
    });
  }
  return rings;
}

/**
 * Apply Gun projectile hits to Zombies, removing any whose health reaches 0.
 * Accepts either Zombie objects or `{ target, damage }` entries so per-shot
 * damage is respected. Already-dead Zombies (`health <= 0`) are skipped so a
 * direct hit + splash blast in the same tick can never double-kill or reward
 * a Zombie twice.
 * @param {ReturnType<typeof createZombieSwarm>} swarm
 * @param {Array<{ id: number, health: number } | { target: { id: number, health: number }, damage?: number }>} hitZombies
 * @param {number} [damage]
 * @returns {{ killed: object[] }}
 */
function resolveHitImpulseDir(entry, z) {
  if (!entry || !z?.pos) return null;
  const rawDir = entry.dir ?? entry.shot?.dir ?? null;
  if (rawDir && Number.isFinite(rawDir.x) && Number.isFinite(rawDir.y) && Number.isFinite(rawDir.z)) {
    return localFrame(z.pos, rawDir).forward;
  }
  if (entry.center) {
    return tangentDirection(entry.center, z.pos);
  }
  return null;
}

export function applyGunHitsToZombies(swarm, hitZombies, damage = GUN_BASE_DAMAGE) {
  if (!hitZombies || hitZombies.length === 0) return { killed: [] };
  const deadIds = new Set();
  const killed = [];
  for (const entry of hitZombies) {
    if (!entry) continue;
    const isDetail = entry.target && typeof entry.target === 'object';
    const z = isDetail ? entry.target : entry;
    if (!z || z.health <= 0 || deadIds.has(z.id)) continue;
    const hitDamage = isDetail && Number.isFinite(entry.damage) ? entry.damage : damage;
    const hitDir = isDetail ? resolveHitImpulseDir(entry, z) : null;
    if (hitDir) z.lastHitDir = hitDir;
    z.health -= hitDamage;
    if (z.health <= 0) {
      z.health = 0;
      deadIds.add(z.id);
      killed.push(z);
    } else {
      z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
      if (hitDir) {
        const kb = ZOMBIE_HIT_KNOCKBACK[z.type] ?? ZOMBIE_HIT_KNOCKBACK.default;
        if (kb.speed > 0 && kb.duration > 0 && (!z.pushback || z.pushback.speed <= kb.speed)) {
          z.pushback = {
            dir: hitDir,
            speed: kb.speed,
            time: kb.duration,
            duration: kb.duration,
          };
        }
      }
    }
  }
  if (deadIds.size > 0) {
    for (let i = swarm.zombies.length - 1; i >= 0; i--) {
      if (deadIds.has(swarm.zombies[i].id)) {
        swarm.zombies.splice(i, 1);
      }
    }
    swarm.killedCount += killed.length;
  }
  return { killed };
}

/**
 * Project nearby Zombies onto normalized Radar ring coordinates in [-1, 1]
 * relative to `viewForward` (nx > 0 is right, ny < 0 is ahead/top of ring).
 * Zombies beyond `range` are omitted.
 * @param {{ x: number, y: number, z: number }} originPos
 * @param {{ x: number, y: number, z: number }} viewForward
 * @param {Array<{ id: number, type: string, pos: { x: number, y: number, z: number } }>} zombies
 * @param {{ range?: number, radius?: number }} [opts]
 */
export function computeRadarBlips(originPos, viewForward, zombies, opts = {}) {
  const range = opts.range ?? RADAR_RANGE;
  const radius = opts.radius ?? PLANET_RADIUS;
  if (!zombies || zombies.length === 0 || range <= 0) return [];
  const frame = localFrame(originPos, viewForward);
  const blips = [];
  const bossBlips = [];
  for (const z of zombies) {
    const isBoss = z.type === 'boss';
    const distance = greatCircleDistance(originPos, z.pos, radius);
    const maxDist = isBoss ? range * 2 : range;
    if (distance > maxDist) continue;
    const frac = Math.min(1, distance / range);
    const spec = getZombieSpec(z.type);
    const shape = spec?.radarShape ?? 'circle';
    const color = spec?.radarColor ?? '#f87171';
    const dir = tangentDirection(originPos, z.pos);
    const targetList = isBoss ? bossBlips : blips;
    if (!dir) {
      targetList.push({ id: z.id, type: z.type, shape, color, nx: 0, ny: 0, distance, isBoss });
      continue;
    }
    const rightDot = dot(dir, frame.right);
    const forwardDot = dot(dir, frame.forward);
    targetList.push({
      id: z.id,
      type: z.type,
      shape,
      color,
      nx: rightDot * frac,
      ny: -forwardDot * frac,
      distance,
      isBoss,
    });
  }
  if (bossBlips.length > 0) blips.push(...bossBlips);
  return blips;
}
