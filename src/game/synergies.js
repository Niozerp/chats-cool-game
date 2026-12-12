// Logic layer: 5 automatic Synergies, Perk card Synergy hints, Pause Current Build
// formatter, and pure gameplay resolvers for the 6 Behavior Perks (spec #111, ticket #124).
// Pure, zero Three.js or DOM dependencies.

import { BASE_CAR_STATS, CAR_PASSIVES, CAR_VARIANTS } from './carModel.js';
import { fireCoverVolleyOnSphere, PROJECTILE_RANGE } from './gun.js';
import { resolveChainExplosions } from './hazards.js';
import { PERKS, getPerkModifiers } from './progression.js';
import { GEAR_SLOTS, getEquippedGun, resolveGunId } from './shop.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localFrame,
  tangentDirection,
  withinChordDistance,
} from './sphere.js';
import { CAR_CONTACT_RADIUS } from './survival.js';
import { RAM_MIN_SPEED, ZOMBIE_HIT_FLASH_DURATION } from './zombies.js';

export const AFTERBURNER_TIER1_SHOCKWAVE_RADIUS = 5;
export const ROAD_ROLLER_RAM_SPEED_LOSS_MULTIPLIER = 0.5;
export const ROAD_ROLLER_BRUTE_KNOCKBACK_SPEED = 7.5;
export const ROAD_ROLLER_BRUTE_KNOCKBACK_DURATION = 0.22;
export const FIREWORKS_BLAST_RADIUS_MULTIPLIER = 1.35;
export const MOBILE_FORTRESS_TURRET_RANGE = 26;
export const MOBILE_FORTRESS_EXTRA_PROJECTILES = 1;
export const EXPRESS_COURIER_OFFROAD_SECONDS = 4.0;
export const DRIFT_SHOCKWAVE_KNOCKBACK_SPEED = 14;
export const DRIFT_SHOCKWAVE_KNOCKBACK_DURATION = 0.28;
export const CHAIN_POP_MAX_DEPTH = 3;

/**
 * The 5 automatic Synergies (spec #111, ticket #124).
 */
export const SYNERGIES = Object.freeze([
  Object.freeze({
    id: 'afterburner',
    name: 'Afterburner',
    requirement: 'Drift Shockwave + Tires T2+',
    description: 'Tier-1 Drift Boost also fires a 5 m mini shockwave',
    perkIds: Object.freeze(['driftShockwave']),
    check(perks, gear) {
      return (perks.driftShockwave ?? 0) >= 1 && (gear.tires ?? 0) >= 2;
    },
  }),
  Object.freeze({
    id: 'roadRoller',
    name: 'Road Roller',
    requirement: 'Bumper Bounty + Bumper T2+',
    description: 'Ramming slows the Car 50% less and knocks back Brutes slightly',
    perkIds: Object.freeze(['bumperBounty']),
    check(perks, gear) {
      return (perks.bumperBounty ?? 0) >= 1 && (gear.bumper ?? 0) >= 2;
    },
  }),
  Object.freeze({
    id: 'fireworksDelivery',
    name: 'Fireworks Delivery',
    requirement: 'Chain Pop + Splash Launcher or Piercing Lv 2+',
    description: 'Chain Pop triggers explosive barrels and ignites Bombers at +35% radius',
    perkIds: Object.freeze(['chainPop', 'piercing']),
    check(perks, _gear, gunId) {
      return (perks.chainPop ?? 0) >= 1 && (gunId === 'splash' || (perks.piercing ?? 0) >= 2);
    },
  }),
  Object.freeze({
    id: 'mobileFortress',
    name: 'Mobile Fortress',
    requirement: 'Roof Turret + Armor T2+',
    description: 'Roof Turret range extends to 26 m and gains +1 projectile per burst',
    perkIds: Object.freeze(['roofTurret']),
    check(perks, gear) {
      return (perks.roofTurret ?? 0) >= 1 && (gear.armor ?? 0) >= 2;
    },
  }),
  Object.freeze({
    id: 'expressCourier',
    name: 'Express Courier',
    requirement: 'Pit Crew + Catering Bag T2+',
    description: 'Hot Deliveries grant 4 s of full-speed Off-road traction',
    perkIds: Object.freeze(['pitCrew']),
    check(perks, gear) {
      return (perks.pitCrew ?? 0) >= 1 && (gear.cateringBag ?? 0) >= 2;
    },
  }),
]);

/**
 * Evaluate all 5 automatic Synergies live from current Run progression & Shop state.
 */
export function evaluateSynergies(progression = null, shopState = null) {
  const perks = progression?.perks ?? {};
  const gear = shopState?.gear ?? {};
  const gunId = shopState ? resolveGunId(shopState) : 'dart';

  const active = [];
  const activeIds = [];
  const byId = {
    afterburner: false,
    roadRoller: false,
    fireworksDelivery: false,
    mobileFortress: false,
    expressCourier: false,
  };

  for (let i = 0; i < SYNERGIES.length; i++) {
    const syn = SYNERGIES[i];
    const isActive = Boolean(syn.check(perks, gear, gunId));
    byId[syn.id] = isActive;
    if (isActive) {
      active.push({
        id: syn.id,
        name: syn.name,
        requirement: syn.requirement,
        description: syn.description,
      });
      activeIds.push(syn.id);
    }
  }

  const baseTurretRange = (perks.roofTurret ?? 0) >= 1 ? 18 : 0;
  return {
    active,
    activeIds,
    byId,
    effects: {
      afterburnerTier1Radius: byId.afterburner ? AFTERBURNER_TIER1_SHOCKWAVE_RADIUS : 0,
      ramSpeedLossMultiplier: byId.roadRoller ? ROAD_ROLLER_RAM_SPEED_LOSS_MULTIPLIER : 1,
      bruteKnockback: byId.roadRoller,
      chainPopTriggersHazards: byId.fireworksDelivery,
      chainBlastRadiusMultiplier: byId.fireworksDelivery ? FIREWORKS_BLAST_RADIUS_MULTIPLIER : 1,
      roofTurretRange: byId.mobileFortress ? MOBILE_FORTRESS_TURRET_RANGE : baseTurretRange,
      roofTurretExtraProjectiles: byId.mobileFortress ? MOBILE_FORTRESS_EXTRA_PROJECTILES : 0,
      hotDeliveryOffRoadSeconds: byId.expressCourier ? EXPRESS_COURIER_OFFROAD_SECONDS : 0,
    },
  };
}

/**
 * Evaluate Synergies and record any newly activated Synergy into
 * `progression.announcedSynergies` so its banner + chime fires at most once per Run.
 */
export function detectNewlyActivatedSynergies(progression, shopState) {
  const evaluation = evaluateSynergies(progression, shopState);
  if (!progression) {
    return { evaluation, newlyActivated: [] };
  }
  if (!Array.isArray(progression.announcedSynergies)) {
    progression.announcedSynergies = [];
  }
  const announced = new Set(progression.announcedSynergies);
  const newlyActivated = [];
  for (let i = 0; i < evaluation.active.length; i++) {
    const syn = evaluation.active[i];
    if (!announced.has(syn.id)) {
      announced.add(syn.id);
      progression.announcedSynergies.push(syn.id);
      newlyActivated.push(syn);
    }
  }
  return { evaluation, newlyActivated };
}

/**
 * Return Synergy hint badges for a Level-Up Perk card (`perkId`), including
 * whether picking this Perk right now immediately activates the Synergy.
 */
export function getPerkSynergyHints(perkId, progression = null, shopState = null) {
  const perks = progression?.perks ?? {};
  const gear = shopState?.gear ?? {};
  const gunId = shopState ? resolveGunId(shopState) : 'dart';
  const simulatedPerks = { ...perks, [perkId]: (perks[perkId] ?? 0) + 1 };

  const hints = [];
  for (let i = 0; i < SYNERGIES.length; i++) {
    const syn = SYNERGIES[i];
    if (!syn.perkIds.includes(perkId)) continue;
    const active = Boolean(syn.check(perks, gear, gunId));
    const afterPick = Boolean(syn.check(simulatedPerks, gear, gunId));
    hints.push({
      id: syn.id,
      name: syn.name,
      requirement: syn.requirement,
      active,
      readyNow: !active && afterPick,
    });
  }
  return hints;
}

/**
 * Build a concise, structured Current Build summary for the Pause screen.
 */
export function formatCurrentBuildSummary({ progression = null, shopState = null, activeCar = null } = {}) {
  const archetype = activeCar?.archetype ?? activeCar?.stats?.archetype ?? null;
  const carStats = archetype && CAR_VARIANTS[archetype] ? CAR_VARIANTS[archetype] : BASE_CAR_STATS;
  const carPassiveEntry =
    archetype && CAR_PASSIVES[archetype] ? CAR_PASSIVES[archetype] : CAR_PASSIVES.base;
  const equippedGun = getEquippedGun(shopState);
  const gearState = shopState?.gear ?? {};
  const gear = GEAR_SLOTS.map((slot) => ({
    id: slot.id,
    name: slot.name,
    tier: Math.max(0, Math.min(slot.maxTier, Math.floor(Number(gearState[slot.id]) || 0))),
    maxTier: slot.maxTier,
  }));

  const rawPerks = progression?.perks ?? {};
  const perks = [];
  for (let i = 0; i < PERKS.length; i++) {
    const def = PERKS[i];
    const level = Math.max(0, Math.min(def.maxLevel, Math.floor(Number(rawPerks[def.id]) || 0)));
    if (level > 0) {
      perks.push({
        id: def.id,
        name: def.name,
        category: def.category,
        level,
        maxLevel: def.maxLevel,
      });
    }
  }
  // Behavior Perks first, then highest rank first
  perks.sort((a, b) => {
    if (a.category !== b.category) return a.category === 'behavior' ? -1 : 1;
    return b.level - a.level;
  });

  const synEval = evaluateSynergies(progression, shopState);
  return {
    car: {
      archetype,
      name: carStats.label,
      passive: carPassiveEntry.summary,
    },
    gun: {
      id: equippedGun.id,
      name: equippedGun.name,
      trait: equippedGun.trait,
    },
    gear,
    perks,
    synergies: synEval.active,
  };
}

/**
 * Drift Shockwave Behavior Perk (+ Afterburner Tier-1 mini shockwave):
 * Blasts live Zombies within `radius` around `pos` for `damage` + outward knockback.
 * Idempotent: skips already-dead Zombies (`health <= 0`).
 */
export function applyDriftShockwave({
  pos,
  radius,
  damage,
  swarm,
  planetRadius = PLANET_RADIUS,
} = {}) {
  const killed = [];
  const damaged = [];
  if (!pos || !swarm || !Array.isArray(swarm.zombies) || radius <= 0 || damage <= 0) {
    return { killed, damaged, radius: 0, damage: 0 };
  }
  for (let i = swarm.zombies.length - 1; i >= 0; i--) {
    const z = swarm.zombies[i];
    if (!z || z.health <= 0) continue;
    if (!withinChordDistance(pos, z.pos, radius + 0.25, planetRadius)) continue;
    if (greatCircleDistance(pos, z.pos, planetRadius) > radius) continue;

    const outDir = tangentDirection(pos, z.pos) ?? localFrame(z.pos, z.forward).forward;
    z.lastHitDir = outDir;
    z.health -= damage;
    if (z.health <= 0) {
      z.health = 0;
      swarm.zombies.splice(i, 1);
      swarm.killedCount = (swarm.killedCount ?? 0) + 1;
      killed.push(z);
    } else {
      z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
      z.pushback = {
        dir: outDir,
        speed: DRIFT_SHOCKWAVE_KNOCKBACK_SPEED,
        time: DRIFT_SHOCKWAVE_KNOCKBACK_DURATION,
        duration: DRIFT_SHOCKWAVE_KNOCKBACK_DURATION,
      };
      damaged.push(z);
    }
  }
  return { killed, damaged, radius, damage };
}

/**
 * Bumper Bounty Behavior Perk: bonus Cash and XP per rammed Zombie kill.
 */
export function getBumperBountyReward(perkMods) {
  const bb = perkMods?.bumperBounty;
  if (!bb || bb.rank <= 0) return { cash: 0, xp: 0 };
  return { cash: bb.cash ?? 0, xp: bb.xp ?? 0 };
}

/**
 * Road Roller Synergy: knocks back contacted Brutes slightly when ramming at speed.
 * Operates without modifying `zombies.js` (uses existing `z.pushback` pipeline).
 */
export function applyRoadRollerBruteKnockback(car, zombies, planetRadius = PLANET_RADIUS) {
  const knocked = [];
  if (!car || car.wrecked || !Array.isArray(zombies) || zombies.length === 0) return knocked;
  const carSpeed = Math.hypot(car.vf ?? 0, car.vl ?? 0);
  if (carSpeed < RAM_MIN_SPEED * 0.5) return knocked;
  const reach = CAR_CONTACT_RADIUS + 0.35;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (!z || z.type !== 'brute' || z.health <= 0) continue;
    if (!withinChordDistance(car.pos, z.pos, reach + 0.25, planetRadius)) continue;
    if (greatCircleDistance(car.pos, z.pos, planetRadius) > reach) continue;
    if (z.pushback && z.pushback.time > 0.08) continue;
    const outDir =
      tangentDirection(car.pos, z.pos) ??
      (car.forward ? localFrame(z.pos, car.forward).forward : localFrame(z.pos, z.forward).forward);
    z.pushback = {
      dir: outDir,
      speed: ROAD_ROLLER_BRUTE_KNOCKBACK_SPEED,
      time: ROAD_ROLLER_BRUTE_KNOCKBACK_DURATION,
      duration: ROAD_ROLLER_BRUTE_KNOCKBACK_DURATION,
    };
    z.hitFlashTimer = Math.max(z.hitFlashTimer ?? 0, ZOMBIE_HIT_FLASH_DURATION);
    knocked.push(z);
  }
  return knocked;
}

/**
 * Chain Pop Behavior Perk (+ Fireworks Delivery Synergy):
 * Each killed Zombie has `chance` (20%/35%/50%) to pop nearby Zombies in `radius`
 * (4/5/6 m) for `damage` (2/3/4). When Fireworks Delivery is active, Chain Pop blasts
 * also trigger explosive barrels and ignite Bombers at +35% blast radius.
 * Strictly idempotent: tracks `deadIds` so no Zombie is killed or rewarded twice.
 */
export function resolveChainPop({
  killedZombies = [],
  swarm = null,
  progression = null,
  synergies = null,
  breakablesState = null,
  extraBreakables = null,
  chunkPropStream = null,
  radius = PLANET_RADIUS,
  deadIds = null,
} = {}) {
  const killed = [];
  const damaged = [];
  const explodedBarrels = [];
  const explosions = [];
  const mods = getPerkModifiers(progression);
  const cp = mods.chainPop;
  if (!cp || cp.rank <= 0 || !swarm || !Array.isArray(killedZombies) || killedZombies.length === 0) {
    return { killed, damaged, explodedBarrels, explosions };
  }

  const seenDead = new Set(deadIds ?? []);
  for (const z of killedZombies) {
    if (z?.id != null) seenDead.add(z.id);
  }
  const rand = typeof progression?._rand === 'function' ? progression._rand : Math.random;
  const triggersHazards = Boolean(synergies?.effects?.chainPopTriggersHazards);
  const radiusMult = synergies?.effects?.chainBlastRadiusMultiplier ?? 1;

  let frontier = killedZombies.slice();
  for (let depth = 0; depth < CHAIN_POP_MAX_DEPTH && frontier.length > 0; depth++) {
    const blasts = [];
    for (let i = 0; i < frontier.length; i++) {
      const victim = frontier[i];
      if (!victim?.pos) continue;
      if (rand() < cp.chance) {
        blasts.push({
          pos: { x: victim.pos.x, y: victim.pos.y, z: victim.pos.z },
          radius: cp.radius,
          damage: cp.damage,
          source: 'chain-pop',
        });
      }
    }
    if (blasts.length === 0) break;

    const waveKilled = [];
    if (triggersHazards) {
      const chain = resolveChainExplosions({
        initialBlasts: blasts,
        swarm,
        breakablesState,
        extraBreakables,
        chunkPropStream,
        radius,
        initialDeadZombieIds: seenDead,
        blastRadiusMultiplier: radiusMult,
      });
      for (const z of chain.killed) {
        if (seenDead.has(z.id)) continue;
        seenDead.add(z.id);
        killed.push(z);
        waveKilled.push(z);
      }
      damaged.push(...chain.damaged);
      explodedBarrels.push(...chain.explodedBarrels);
      explosions.push(...chain.explosions);
    } else {
      const zombies = swarm.zombies ?? [];
      const newlyKilledIds = new Set();
      for (let b = 0; b < blasts.length; b++) {
        const blast = blasts[b];
        explosions.push(blast);
        for (let i = 0; i < zombies.length; i++) {
          const z = zombies[i];
          if (!z || z.health <= 0 || seenDead.has(z.id)) continue;
          if (!withinChordDistance(blast.pos, z.pos, blast.radius + 0.25, radius)) continue;
          if (greatCircleDistance(blast.pos, z.pos, radius) > blast.radius) continue;
          const outDir = tangentDirection(blast.pos, z.pos);
          if (outDir) z.lastHitDir = outDir;
          z.health -= blast.damage;
          if (z.health <= 0) {
            z.health = 0;
            seenDead.add(z.id);
            newlyKilledIds.add(z.id);
            killed.push(z);
            waveKilled.push(z);
          } else {
            z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
            damaged.push(z);
          }
        }
      }
      if (newlyKilledIds.size > 0) {
        for (let i = zombies.length - 1; i >= 0; i--) {
          if (newlyKilledIds.has(zombies[i].id)) zombies.splice(i, 1);
        }
        swarm.killedCount = (swarm.killedCount ?? 0) + newlyKilledIds.size;
      }
    }
    frontier = waveKilled;
  }

  return { killed, damaged, explodedBarrels, explosions };
}

/**
 * Roof Turret Behavior Perk (+ Mobile Fortress Synergy):
 * While On foot within range (18 m, or 26 m with Mobile Fortress) of a non-wrecked Car,
 * fires 1 cover burst every 2.0 / 1.4 / 0.9 s toward the nearest Zombie within Gun range.
 */
export function stepRoofTurret(
  turretState,
  {
    driving = true,
    player = null,
    car = null,
    zombies = [],
    equippedGun = null,
    perkMods = null,
    synergyEffects = null,
    dt = 0,
    planetRadius = PLANET_RADIUS,
  } = {},
) {
  const state = turretState ?? { cooldown: 0, shotSeq: 0 };
  const rt = perkMods?.roofTurret;
  if (driving || !car || car.wrecked || !player || !rt || rt.rank <= 0) {
    state.cooldown = 0;
    return { fired: false, shots: [], target: null };
  }
  const safeDt = Math.max(0, Number(dt) || 0);
  state.cooldown = Math.max(0, (state.cooldown ?? 0) - safeDt);
  if (state.cooldown > 0 || !Array.isArray(zombies) || zombies.length === 0) {
    return { fired: false, shots: [], target: null };
  }

  const turretRange = synergyEffects?.roofTurretRange || rt.range || 18;
  if (greatCircleDistance(player.pos, car.pos, planetRadius) > turretRange) {
    return { fired: false, shots: [], target: null };
  }

  const gun = equippedGun ?? getEquippedGun(null);
  const baseGunRange =
    Number.isFinite(gun.range) && gun.range > 0
      ? gun.range
      : PROJECTILE_RANGE * Math.max(0.1, gun.rangeMultiplier ?? 1);
  const maxTargetRange = baseGunRange * Math.max(0.1, perkMods?.shotRangeMultiplier ?? 1);

  let nearest = null;
  let nearestDist = maxTargetRange;
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (!z || z.health <= 0) continue;
    if (!withinChordDistance(car.pos, z.pos, nearestDist + 0.25, planetRadius)) continue;
    const d = greatCircleDistance(car.pos, z.pos, planetRadius);
    if (d <= nearestDist) {
      nearestDist = d;
      nearest = z;
    }
  }
  if (!nearest) return { fired: false, shots: [], target: null };

  const aimDir = tangentDirection(car.pos, nearest.pos) ?? car.forward;
  const extraProjectiles =
    (perkMods?.extraProjectiles ?? 0) + (synergyEffects?.roofTurretExtraProjectiles ?? 0);
  const shots = fireCoverVolleyOnSphere(state, car.pos, aimDir, {
    projectiles: gun.projectiles ?? 1,
    extraProjectiles,
    spreadRad: gun.spreadRad,
    lateralOffset: gun.lateralOffset,
    jitterRad: gun.jitterRad,
    piercing: gun.piercing ?? 0,
    extraPiercing: perkMods?.piercing ?? 0,
    speed: gun.speed,
    range: gun.range,
    rangeMultiplier: gun.rangeMultiplier,
    shotRangeMultiplier: perkMods?.shotRangeMultiplier ?? 1,
    damage: gun.damage,
    splashRadius: gun.splashRadius,
    splashDamage: gun.splashDamage,
    originPos: car.pos,
    elevationOffset: car.elevationOffset ?? 0,
    planetRadius,
  });
  state.cooldown = rt.interval;
  return { fired: shots.length > 0, shots, target: nearest };
}

/**
 * Pit Crew Behavior Perk + Express Courier Synergy on hot Deliveries:
 * Heals 10/20/30 Car HP on hot Delivery and grants 4 s full-speed Off-road traction.
 */
export function applyHotDeliveryPerkEffects({
  isHotDrop = false,
  car = null,
  perkMods = null,
  synergyEffects = null,
  applyHeal = true,
} = {}) {
  if (!isHotDrop || !car || car.wrecked) {
    return { carHealed: 0, offRoadBypassSeconds: 0 };
  }
  let carHealed = 0;
  const healAmount = applyHeal ? (perkMods?.pitCrew?.hotDeliveryHeal ?? 0) : 0;
  if (healAmount > 0 && Number.isFinite(car.health) && Number.isFinite(car.maxHealth)) {
    const before = car.health;
    car.health = Math.min(car.maxHealth, car.health + healAmount);
    carHealed = Math.max(0, car.health - before);
  }
  const offRoadSec = synergyEffects?.hotDeliveryOffRoadSeconds ?? 0;
  if (offRoadSec > 0) {
    car.offRoadBypassTimer = Math.max(car.offRoadBypassTimer ?? 0, offRoadSec);
  }
  return { carHealed, offRoadBypassSeconds: offRoadSec };
}
