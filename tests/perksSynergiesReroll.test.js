import { describe, it, expect } from 'vitest';
import {
  PERKS,
  STAT_PERKS,
  BEHAVIOR_PERKS,
  PERK_MAX_LEVEL,
  BEHAVIOR_PERK_MAX_LEVEL,
  REROLL_BASE_COST,
  getUnlockedBehaviorPerks,
  createProgressionState,
  rollPerkOffer,
  addXp,
  choosePerk,
  getPerkModifiers,
  getRerollCost,
  canRerollPerkOffer,
  rerollPerkOffer,
} from '../src/game/progression.js';
import { createMetaState } from '../src/game/metaProgression.js';
import {
  SYNERGIES,
  evaluateSynergies,
  detectNewlyActivatedSynergies,
  getPerkSynergyHints,
  formatCurrentBuildSummary,
  applyDriftShockwave,
  getBumperBountyReward,
  applyRoadRollerBruteKnockback,
  resolveChainPop,
  stepRoofTurret,
  applyHotDeliveryPerkEffects,
} from '../src/game/synergies.js';
import { createShopState, getEquippedGun } from '../src/game/shop.js';
import { createZombieSwarm, spawnZombie, BOMBER_BLAST_RADIUS } from '../src/game/zombies.js';
import { createBreakablesState } from '../src/game/breakables.js';
import { makeExplosiveBarrelProp, EXPLOSIVE_BARREL_BLAST_RADIUS } from '../src/game/hazards.js';
import { createPlayerOnSphere, stepQuickDash, resetPlayerDash } from '../src/game/player.js';
import { stepPlayerHearts, HEART_REFILL_SECONDS } from '../src/game/survival.js';
import { BASE_CAR_STATS, createCarOnSphere, stepCarOnSphere, OFF_ROAD_SPEED_FACTOR } from '../src/game/carModel.js';
import { PLANET_RADIUS, moveOnSphere } from '../src/game/sphere.js';
import {
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
  normalizeCheckpoint,
} from '../src/game/checkpoint.js';
import { createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { createModals } from '../src/ui/modals.js';
import {
  SYNERGY_BANNER_DURATION,
  createSynergyBannerState,
  triggerSynergyBanner,
  stepSynergyBanner,
  resetSynergyBanner,
} from '../src/ui/hud.js';

describe('Behavior Perks catalog and Milestone unlock gating (ticket #124)', () => {
  it('defines 12 stat Perks (max 5) and 6 Behavior Perks (max 3) with category tags', () => {
    expect(STAT_PERKS).toHaveLength(12);
    expect(BEHAVIOR_PERKS).toHaveLength(6);
    expect(PERKS).toHaveLength(18);
    expect(PERK_MAX_LEVEL).toBe(5);
    expect(BEHAVIOR_PERK_MAX_LEVEL).toBe(3);

    for (const p of STAT_PERKS) {
      expect(p.category).toBe('stat');
      expect(p.maxLevel).toBe(5);
    }
    const behaviorIds = BEHAVIOR_PERKS.map((p) => p.id);
    expect(behaviorIds).toEqual([
      'driftShockwave',
      'bumperBounty',
      'chainPop',
      'roofTurret',
      'quickDash',
      'pitCrew',
    ]);
    for (const p of BEHAVIOR_PERKS) {
      expect(p.category).toBe('behavior');
      expect(p.maxLevel).toBe(3);
    }
  });

  it('locks chainPop and pitCrew by default until unlocked via meta.milestones.unlockedPerks', () => {
    const freshMeta = createMetaState();
    expect(getUnlockedBehaviorPerks(freshMeta)).toEqual([
      'driftShockwave',
      'bumperBounty',
      'roofTurret',
      'quickDash',
    ]);

    const progLocked = createProgressionState(101, { metaState: freshMeta });
    for (let i = 0; i < 60; i++) {
      const offer = rollPerkOffer(progLocked, 4);
      const ids = offer.map((o) => o.id);
      expect(ids).not.toContain('chainPop');
      expect(ids).not.toContain('pitCrew');
    }

    // Unlock via meta.milestones.unlockedPerks
    const unlockedMeta = createMetaState();
    unlockedMeta.milestones.unlockedPerks.push('chainPop', 'pitCrew');
    expect(getUnlockedBehaviorPerks(unlockedMeta)).toEqual([
      'driftShockwave',
      'bumperBounty',
      'roofTurret',
      'quickDash',
      'chainPop',
      'pitCrew',
    ]);

    const progUnlocked = createProgressionState(101, { metaState: unlockedMeta });
    // Max out the other 16 Perks so only chainPop and pitCrew remain eligible
    for (const p of PERKS) {
      if (p.id !== 'chainPop' && p.id !== 'pitCrew') {
        progUnlocked.perks[p.id] = p.maxLevel;
      }
    }
    const offer = rollPerkOffer(progUnlocked, 3);
    expect(offer.map((o) => o.id).sort()).toEqual(['chainPop', 'pitCrew']);
  });

  it('exposes exact rank tables in getPerkModifiers for all 6 Behavior Perks', () => {
    const base = getPerkModifiers(createProgressionState(1));
    expect(base.driftShockwave).toEqual({ rank: 0, radius: 0, damage: 0 });
    expect(base.bumperBounty).toEqual({ rank: 0, cash: 0, xp: 0 });
    expect(base.chainPop).toEqual({ rank: 0, chance: 0, radius: 0, damage: 0 });
    expect(base.roofTurret).toEqual({ rank: 0, range: 0, interval: 0 });
    expect(base.quickDash).toEqual({ rank: 0, duration: 0, speedMultiplier: 1, cooldown: 0, invuln: false });
    expect(base.pitCrew).toEqual({ rank: 0, refillSpeedBonus: 0, refillRateMultiplier: 1, hotDeliveryHeal: 0 });

    const r1 = getPerkModifiers({
      perks: {
        driftShockwave: 1,
        bumperBounty: 1,
        chainPop: 1,
        roofTurret: 1,
        quickDash: 1,
        pitCrew: 1,
      },
    });
    expect(r1.driftShockwave).toEqual({ rank: 1, radius: 6, damage: 3 });
    expect(r1.bumperBounty).toEqual({ rank: 1, cash: 3, xp: 2 });
    expect(r1.chainPop).toEqual({ rank: 1, chance: 0.2, radius: 4, damage: 2 });
    expect(r1.roofTurret).toEqual({ rank: 1, range: 18, interval: 2.0 });
    expect(r1.quickDash).toEqual({ rank: 1, duration: 0.35, speedMultiplier: 1.8, cooldown: 5.0, invuln: false });
    expect(r1.pitCrew).toEqual({ rank: 1, refillSpeedBonus: 0.25, refillRateMultiplier: 1.25, hotDeliveryHeal: 10 });

    const r2 = getPerkModifiers({
      perks: {
        driftShockwave: 2,
        bumperBounty: 2,
        chainPop: 2,
        roofTurret: 2,
        quickDash: 2,
        pitCrew: 2,
      },
    });
    expect(r2.driftShockwave).toEqual({ rank: 2, radius: 8, damage: 5 });
    expect(r2.bumperBounty).toEqual({ rank: 2, cash: 6, xp: 4 });
    expect(r2.chainPop).toEqual({ rank: 2, chance: 0.35, radius: 5, damage: 3 });
    expect(r2.roofTurret).toEqual({ rank: 2, range: 18, interval: 1.4 });
    expect(r2.quickDash).toEqual({ rank: 2, duration: 0.35, speedMultiplier: 1.8, cooldown: 3.8, invuln: false });
    expect(r2.pitCrew).toEqual({ rank: 2, refillSpeedBonus: 0.5, refillRateMultiplier: 1.5, hotDeliveryHeal: 20 });

    const r3 = getPerkModifiers({
      perks: {
        driftShockwave: 3,
        bumperBounty: 3,
        chainPop: 3,
        roofTurret: 3,
        quickDash: 3,
        pitCrew: 3,
      },
    });
    expect(r3.driftShockwave).toEqual({ rank: 3, radius: 10, damage: 8 });
    expect(r3.bumperBounty).toEqual({ rank: 3, cash: 10, xp: 6 });
    expect(r3.chainPop).toEqual({ rank: 3, chance: 0.5, radius: 6, damage: 4 });
    expect(r3.roofTurret).toEqual({ rank: 3, range: 18, interval: 0.9 });
    expect(r3.quickDash).toEqual({ rank: 3, duration: 0.35, speedMultiplier: 1.8, cooldown: 2.6, invuln: true });
    expect(r3.pitCrew).toEqual({ rank: 3, refillSpeedBonus: 0.75, refillRateMultiplier: 1.75, hotDeliveryHeal: 30 });
  });

  it('caps Behavior Perks at rank 3 and removes maxed Behavior Perks from offers', () => {
    const prog = createProgressionState(55);
    prog.perks.driftShockwave = 2;
    prog.pendingLevels = 1;
    prog.activeOffer = [{ id: 'driftShockwave', name: 'Drift Shockwave', currentLevel: 2, nextLevel: 3, maxLevel: 3 }];
    const pick = choosePerk(prog, 'driftShockwave');
    expect(pick.newLevel).toBe(3);
    expect(prog.perks.driftShockwave).toBe(3);

    for (let i = 0; i < 40; i++) {
      const offer = rollPerkOffer(prog, 3);
      expect(offer.map((o) => o.id)).not.toContain('driftShockwave');
    }
  });
});

describe('Doubling Cash Reroll on Level-Up (ticket #124)', () => {
  it('prices rerolls as 25 * 2^rerollsUsedInRun and resets to $25 on a new Run', () => {
    expect(REROLL_BASE_COST).toBe(25);
    expect(getRerollCost(0)).toBe(25);
    expect(getRerollCost(1)).toBe(50);
    expect(getRerollCost(2)).toBe(100);
    expect(getRerollCost(3)).toBe(200);
    expect(getRerollCost(4)).toBe(400);

    const prog = createProgressionState(77);
    const delivery = { cash: 180 };
    addXp(prog, 100);
    expect(prog.activeOffer).toHaveLength(3);
    const initialIds = prog.activeOffer.map((o) => o.id);

    // Reroll #1: $25
    expect(canRerollPerkOffer(prog, delivery.cash)).toBe(true);
    const r1 = rerollPerkOffer(prog, delivery);
    expect(r1.rerolled).toBe(true);
    expect(r1.cost).toBe(25);
    expect(r1.nextCost).toBe(50);
    expect(delivery.cash).toBe(155);
    expect(prog.rerollsUsedInRun).toBe(1);
    expect(prog.activeOffer).toHaveLength(3);
    // Distinct offer avoiding previous cards when pool allows
    expect(prog.activeOffer.every((o) => !initialIds.includes(o.id))).toBe(true);

    // Reroll #2: $50
    const r2 = rerollPerkOffer(prog, delivery);
    expect(r2.rerolled).toBe(true);
    expect(r2.cost).toBe(50);
    expect(delivery.cash).toBe(105);
    expect(prog.rerollsUsedInRun).toBe(2);

    // Reroll #3: $100
    const r3 = rerollPerkOffer(prog, delivery);
    expect(r3.rerolled).toBe(true);
    expect(r3.cost).toBe(100);
    expect(delivery.cash).toBe(5);
    expect(prog.rerollsUsedInRun).toBe(3);

    // Reroll #4: $200 — insufficient Cash ($5)
    expect(canRerollPerkOffer(prog, delivery.cash)).toBe(false);
    const offerBeforeFail = prog.activeOffer;
    const r4 = rerollPerkOffer(prog, delivery);
    expect(r4.rerolled).toBe(false);
    expect(r4.reason).toBe('unaffordable');
    expect(r4.cost).toBe(200);
    expect(delivery.cash).toBe(5);
    expect(prog.rerollsUsedInRun).toBe(3);
    expect(prog.activeOffer).toBe(offerBeforeFail);

    // Fresh Run resets rerollsUsedInRun to 0 ($25)
    const freshProg = createProgressionState(78);
    expect(freshProg.rerollsUsedInRun).toBe(0);
    expect(getRerollCost(freshProg.rerollsUsedInRun)).toBe(25);
  });
});

const NORTH = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('5 Automatic Synergies & one-time announcement dedupe (ticket #124)', () => {
  it('evaluates all 5 Synergy prerequisites accurately', () => {
    expect(SYNERGIES).toHaveLength(5);

    const prog = createProgressionState(1);
    const shop = createShopState(1);
    expect(evaluateSynergies(prog, shop).activeIds).toEqual([]);

    // 1. Afterburner: driftShockwave >= 1 + tires >= 2
    prog.perks.driftShockwave = 1;
    shop.gear.tires = 1;
    expect(evaluateSynergies(prog, shop).byId.afterburner).toBe(false);
    shop.gear.tires = 2;
    expect(evaluateSynergies(prog, shop).byId.afterburner).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.afterburnerTier1Radius).toBe(5);

    // 2. Road Roller: bumperBounty >= 1 + bumper >= 2
    prog.perks.bumperBounty = 1;
    shop.gear.bumper = 2;
    expect(evaluateSynergies(prog, shop).byId.roadRoller).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.ramSpeedLossMultiplier).toBe(0.5);
    expect(evaluateSynergies(prog, shop).effects.bruteKnockback).toBe(true);

    // 3. Fireworks Delivery: chainPop >= 1 + (splash OR piercing >= 2)
    prog.perks.chainPop = 1;
    expect(evaluateSynergies(prog, shop).byId.fireworksDelivery).toBe(false);
    shop.gunId = 'splash';
    expect(evaluateSynergies(prog, shop).byId.fireworksDelivery).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.chainPopTriggersHazards).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.chainBlastRadiusMultiplier).toBeCloseTo(1.35, 5);
    // Swapping off Splash without piercing >= 2 deactivates it; piercing >= 2 reactivates it
    shop.gunId = 'dart';
    expect(evaluateSynergies(prog, shop).byId.fireworksDelivery).toBe(false);
    prog.perks.piercing = 2;
    expect(evaluateSynergies(prog, shop).byId.fireworksDelivery).toBe(true);

    // 4. Mobile Fortress: roofTurret >= 1 + armor >= 2
    prog.perks.roofTurret = 1;
    shop.gear.armor = 2;
    expect(evaluateSynergies(prog, shop).byId.mobileFortress).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.roofTurretRange).toBe(26);
    expect(evaluateSynergies(prog, shop).effects.roofTurretExtraProjectiles).toBe(1);

    // 5. Express Courier: pitCrew >= 1 + cateringBag >= 2
    prog.perks.pitCrew = 1;
    shop.gear.cateringBag = 2;
    expect(evaluateSynergies(prog, shop).byId.expressCourier).toBe(true);
    expect(evaluateSynergies(prog, shop).effects.hotDeliveryOffRoadSeconds).toBe(4);
    expect(evaluateSynergies(prog, shop).activeIds).toHaveLength(5);
  });

  it('announces each Synergy at most once per Run even across gun swaps', () => {
    const prog = createProgressionState(2);
    const shop = createShopState(2);
    prog.perks.chainPop = 1;
    shop.gunId = 'splash';

    const first = detectNewlyActivatedSynergies(prog, shop);
    expect(first.newlyActivated.map((s) => s.id)).toEqual(['fireworksDelivery']);
    expect(prog.announcedSynergies).toEqual(['fireworksDelivery']);

    // Re-evaluating does not re-announce
    const second = detectNewlyActivatedSynergies(prog, shop);
    expect(second.newlyActivated).toEqual([]);

    // Deactivate then reactivate Fireworks Delivery: still does not re-announce
    shop.gunId = 'dart';
    expect(evaluateSynergies(prog, shop).byId.fireworksDelivery).toBe(false);
    shop.gunId = 'splash';
    const third = detectNewlyActivatedSynergies(prog, shop);
    expect(third.newlyActivated).toEqual([]);
    expect(prog.announcedSynergies).toEqual(['fireworksDelivery']);
  });

  it('computes Synergy hints and readyNow badges for Perk cards', () => {
    const prog = createProgressionState(3);
    const shop = createShopState(3);
    shop.gear.tires = 2;
    const hints = getPerkSynergyHints('driftShockwave', prog, shop);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ id: 'afterburner', name: 'Afterburner', readyNow: true, active: false });

    // Piercing also hints Fireworks Delivery when Chain Pop is active and Piercing is rank 1
    prog.perks.chainPop = 1;
    prog.perks.piercing = 1;
    const pierceHints = getPerkSynergyHints('piercing', prog, shop);
    expect(pierceHints[0]).toMatchObject({ id: 'fireworksDelivery', readyNow: true, active: false });
  });
});

describe('Behavior Perk & Synergy gameplay effects (ticket #124)', () => {
  it('Drift Shockwave blasts Zombies in rank radius with knockback; Afterburner enables Tier-1 5 m shockwave', () => {
    const swarm = createZombieSwarm(10);
    const zNear = spawnZombie(swarm, 'walker', moveOnSphere(NORTH, { x: 0, y: 0, z: 4.5 }, PLANET_RADIUS));
    const zMid = spawnZombie(swarm, 'brute', moveOnSphere(NORTH, { x: 0, y: 0, z: 5.8 }, PLANET_RADIUS));
    const zFar = spawnZombie(swarm, 'walker', moveOnSphere(NORTH, { x: 0, y: 0, z: 9.0 }, PLANET_RADIUS));

    // Rank 1 Tier-2 shockwave: 6 m, 3 dmg -> kills Walker (2 HP), damages + knocks back Brute, spares 9 m Walker
    const r1 = applyDriftShockwave({ pos: NORTH, radius: 6, damage: 3, swarm, planetRadius: PLANET_RADIUS });
    expect(r1.killed.map((z) => z.id)).toEqual([zNear.id]);
    expect(r1.damaged.map((z) => z.id)).toEqual([zMid.id]);
    expect(zMid.pushback).toBeTruthy();
    expect(zFar.health).toBe(2);

    // Afterburner Tier-1 mini shockwave (5 m): hits z at 4.5 m, misses z at 5.8 m
    const zTier1 = spawnZombie(swarm, 'walker', moveOnSphere(NORTH, { x: 0, y: 0, z: 4.5 }, PLANET_RADIUS));
    const rAfter = applyDriftShockwave({ pos: NORTH, radius: 5, damage: 3, swarm, planetRadius: PLANET_RADIUS });
    expect(rAfter.killed.map((z) => z.id)).toEqual([zTier1.id]);
    expect(rAfter.damaged).toHaveLength(0);
  });

  it('Bumper Bounty rewards Cash/XP per rank and Road Roller knocks back Brutes on contact', () => {
    expect(getBumperBountyReward(getPerkModifiers({ perks: { bumperBounty: 1 } }))).toEqual({ cash: 3, xp: 2 });
    expect(getBumperBountyReward(getPerkModifiers({ perks: { bumperBounty: 2 } }))).toEqual({ cash: 6, xp: 4 });
    expect(getBumperBountyReward(getPerkModifiers({ perks: { bumperBounty: 3 } }))).toEqual({ cash: 10, xp: 6 });

    const car = createCarOnSphere(NORTH, FORWARD);
    car.vf = 12;
    const swarm = createZombieSwarm(11);
    const brute = spawnZombie(swarm, 'brute', moveOnSphere(NORTH, { x: 0, y: 0, z: 1.5 }, PLANET_RADIUS));
    const knocked = applyRoadRollerBruteKnockback(car, swarm.zombies, PLANET_RADIUS);
    expect(knocked).toHaveLength(1);
    expect(brute.pushback).toBeTruthy();
    expect(brute.pushback.speed).toBeGreaterThan(0);
  });

  it('Chain Pop pops nearby Zombies idempotently, and Fireworks Delivery chains barrels & Bombers at +35% radius', () => {
    // Without Fireworks Delivery: Chain Pop damages Zombies only, does NOT detonate explosive barrel
    const prog = createProgressionState(12);
    prog.perks.chainPop = 3; // 50% chance, 6 m, 4 dmg
    prog._rand = () => 0.01; // force proc
    const swarm = createZombieSwarm(12);
    const victim = { id: 999, type: 'walker', pos: NORTH, health: 0 };
    const zIn = spawnZombie(swarm, 'walker', moveOnSphere(NORTH, { x: 0, y: 0, z: 4.5 }, PLANET_RADIUS));
    const barrel = makeExplosiveBarrelProp('barrel-1', moveOnSphere(NORTH, { x: 0, y: 0, z: 3.0 }, PLANET_RADIUS));
    const breakables = createBreakablesState([barrel], 12);
    const shopPlain = createShopState(12);

    const resPlain = resolveChainPop({
      killedZombies: [victim],
      swarm,
      progression: prog,
      synergies: evaluateSynergies(prog, shopPlain),
      breakablesState: breakables,
      radius: PLANET_RADIUS,
    });
    expect(resPlain.killed.map((z) => z.id)).toEqual([zIn.id]);
    expect(resPlain.explodedBarrels).toHaveLength(0);
    expect(breakables.brokenIds.has('barrel-1')).toBe(false);

    // With Fireworks Delivery (Splash Launcher): triggers barrel AND boosts Bomber/barrel radius by +35%
    const shopFireworks = createShopState(12);
    shopFireworks.gunId = 'splash';
    const swarm2 = createZombieSwarm(13);
    // Place a Bomber within Chain Pop reach and a far Walker at 7.4 m from Bomber (> 6 m base, <= 6 * 1.35 = 8.1 m boosted!)
    const bomberPos = moveOnSphere(NORTH, { x: 0, y: 0, z: 4.0 }, PLANET_RADIUS);
    const bomber = spawnZombie(swarm2, 'bomber', bomberPos);
    const farFromBomber = spawnZombie(swarm2, 'walker', moveOnSphere(bomberPos, { x: 0, y: 0, z: 7.4 }, PLANET_RADIUS));
    const barrel2 = makeExplosiveBarrelProp('barrel-2', moveOnSphere(NORTH, { x: 0, y: 0, z: 3.5 }, PLANET_RADIUS));
    const breakables2 = createBreakablesState([barrel2], 13);
    expect(BOMBER_BLAST_RADIUS * 1.35).toBeGreaterThan(7.4);
    expect(EXPLOSIVE_BARREL_BLAST_RADIUS * 1.35).toBeCloseTo(9.45, 2);

    const resFw = resolveChainPop({
      killedZombies: [victim],
      swarm: swarm2,
      progression: prog,
      synergies: evaluateSynergies(prog, shopFireworks),
      breakablesState: breakables2,
      radius: PLANET_RADIUS,
    });
    expect(resFw.explodedBarrels.map((b) => b.id)).toEqual(['barrel-2']);
    expect(resFw.killed.map((z) => z.id)).toContain(bomber.id);
    expect(resFw.killed.map((z) => z.id)).toContain(farFromBomber.id);
    // Idempotent: no duplicate IDs in killed
    expect(new Set(resFw.killed.map((z) => z.id)).size).toBe(resFw.killed.length);
  });

  it('Roof Turret fires cover bursts On foot within 18 m, and Mobile Fortress extends to 26 m with +1 projectile', () => {
    const player = createPlayerOnSphere(moveOnSphere(NORTH, { x: 0, y: 0, z: 15 }, PLANET_RADIUS), FORWARD);
    const car = createCarOnSphere(NORTH, FORWARD);
    const swarm = createZombieSwarm(14);
    spawnZombie(swarm, 'walker', moveOnSphere(NORTH, { x: 10, y: 0, z: 0 }, PLANET_RADIUS));
    const shop = createShopState(14);
    const gun = getEquippedGun(shop);
    const prog = createProgressionState(14);
    prog.perks.roofTurret = 1; // 18 m, 2.0 s
    const turret = { cooldown: 0, shotSeq: 0 };

    const fire1 = stepRoofTurret(turret, {
      driving: false,
      player,
      car,
      zombies: swarm.zombies,
      equippedGun: gun,
      perkMods: getPerkModifiers(prog),
      synergyEffects: evaluateSynergies(prog, shop).effects,
      dt: 0.1,
      planetRadius: PLANET_RADIUS,
    });
    expect(fire1.shots).toHaveLength(1);
    expect(turret.cooldown).toBeCloseTo(2.0, 5);

    // Player moves to 22 m (> 18 m): silent without Mobile Fortress
    player.pos = moveOnSphere(NORTH, { x: 0, y: 0, z: 22 }, PLANET_RADIUS);
    turret.cooldown = 0;
    const silent = stepRoofTurret(turret, {
      driving: false,
      player,
      car,
      zombies: swarm.zombies,
      equippedGun: gun,
      perkMods: getPerkModifiers(prog),
      synergyEffects: evaluateSynergies(prog, shop).effects,
      dt: 0.1,
      planetRadius: PLANET_RADIUS,
    });
    expect(silent.shots).toHaveLength(0);

    // Enable Mobile Fortress (armor >= 2): fires at 22 m (<= 26 m) with +1 projectile!
    shop.gear.armor = 2;
    const fortified = stepRoofTurret(turret, {
      driving: false,
      player,
      car,
      zombies: swarm.zombies,
      equippedGun: gun,
      perkMods: getPerkModifiers(prog),
      synergyEffects: evaluateSynergies(prog, shop).effects,
      dt: 0.1,
      planetRadius: PLANET_RADIUS,
    });
    expect(fortified.shots).toHaveLength(2);

    // Wrecked Car or driving never fires turret
    car.wrecked = true;
    turret.cooldown = 0;
    const wreckedRes = stepRoofTurret(turret, {
      driving: false,
      player,
      car,
      zombies: swarm.zombies,
      equippedGun: gun,
      perkMods: getPerkModifiers(prog),
      synergyEffects: evaluateSynergies(prog, shop).effects,
      dt: 0.1,
      planetRadius: PLANET_RADIUS,
    });
    expect(wreckedRes.shots).toHaveLength(0);
  });

  it('Quick Dash triggers 0.35 s +80% sprint burst on Handbrake edge, respects cooldown, and grants R3 invuln', () => {
    const player = createPlayerOnSphere(NORTH, FORWARD);
    const r1Mods = getPerkModifiers({ perks: { quickDash: 1 } });
    const r3Mods = getPerkModifiers({ perks: { quickDash: 3 } });

    // Rising edge triggers dash
    const d1 = stepQuickDash(player, { handbrakeHeld: true, perkMods: r1Mods, dt: 1 / 60 });
    expect(d1.triggered).toBe(true);
    expect(d1.speedMultiplier).toBeCloseTo(1.8, 5);
    expect(player.dashTimer).toBeCloseTo(0.35, 5);
    expect(player.dashCooldown).toBeCloseTo(5.0, 5);
    expect(player.hitGraceTimer).toBe(0);

    // Holding handbrake does not re-trigger; after 0.36 s burst ends, cooldown still active
    const dMid = stepQuickDash(player, { handbrakeHeld: true, perkMods: r1Mods, dt: 0.36 });
    expect(dMid.triggered).toBe(false);
    expect(dMid.speedMultiplier).toBe(1);
    expect(player.dashCooldown).toBeGreaterThan(4.0);

    // Reset and test Rank 3: 2.6 s CD + invuln frames
    resetPlayerDash(player);
    const d3 = stepQuickDash(player, { handbrakeHeld: true, perkMods: r3Mods, dt: 1 / 60 });
    expect(d3.triggered).toBe(true);
    expect(d3.invuln).toBe(true);
    expect(player.dashCooldown).toBeCloseTo(2.6, 5);
    expect(player.hitGraceTimer).toBeGreaterThanOrEqual(0.35);
    expect(player.playerInvulnTimer).toBeGreaterThanOrEqual(0.35);
  });

  it('Pit Crew speeds Heart refill & heals Car on hot Delivery; Express Courier grants 4 s full-speed Off-road traction', () => {
    // Heart refill speed: +50% at Rank 2 -> 2.0 / 1.5 = 1.333 s
    const player = createPlayerOnSphere(NORTH, FORWARD);
    player.hearts = 3;
    const pc2 = getPerkModifiers({ perks: { pitCrew: 2 } });
    const refilled = stepPlayerHearts(player, [], 1.35, {
      driving: true,
      heartRefillRateMultiplier: pc2.pitCrew.refillRateMultiplier,
    });
    expect(refilled.refilled).toBe(1);
    expect(player.hearts).toBe(4);
    expect(HEART_REFILL_SECONDS).toBe(2.0);

    // Hot Delivery heal + Express Courier 4 s full-speed Off-road traction
    const car = createCarOnSphere(NORTH, FORWARD);
    car.health = 60;
    const prog = createProgressionState(15);
    prog.perks.pitCrew = 2; // +20 Car HP
    const shop = createShopState(15);
    shop.gear.cateringBag = 2; // activates Express Courier
    const syn = evaluateSynergies(prog, shop);

    // Lukewarm delivery does NOT heal or trigger Express Courier
    const coldRes = applyHotDeliveryPerkEffects({
      isHotDrop: false,
      car,
      perkMods: getPerkModifiers(prog),
      synergyEffects: syn.effects,
    });
    expect(coldRes.carHealed).toBe(0);
    expect(car.health).toBe(60);
    expect(car.offRoadBypassTimer ?? 0).toBe(0);

    // Hot delivery heals +20 Car HP and grants 4.0 s full-speed Off-road traction
    const hotRes = applyHotDeliveryPerkEffects({
      isHotDrop: true,
      car,
      perkMods: getPerkModifiers(prog),
      synergyEffects: syn.effects,
    });
    expect(hotRes.carHealed).toBe(20);
    expect(car.health).toBe(80);
    expect(car.offRoadBypassTimer).toBeCloseTo(4.0, 5);

    // Driving Off-road with offRoadBypassTimer > 0 reaches full Road speed (> OFF_ROAD_SPEED_FACTOR * maxSpeed)
    const offRoadPlain = createCarOnSphere(NORTH, FORWARD);
    for (let i = 0; i < 180; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0 }, 1 / 60, BASE_CAR_STATS, PLANET_RADIUS, null, { onRoad: false });
      stepCarOnSphere(offRoadPlain, { throttle: 1, steer: 0 }, 1 / 60, BASE_CAR_STATS, PLANET_RADIUS, null, { onRoad: false });
    }
    expect(car.vf).toBeGreaterThan(BASE_CAR_STATS.maxSpeed * OFF_ROAD_SPEED_FACTOR + 2);
    expect(car.vf).toBeGreaterThan(offRoadPlain.vf + 2);
    expect(car.offRoadBypassTimer).toBeCloseTo(1.0, 2);
  });

  it('formats a complete Current Build summary for the Pause screen', () => {
    const prog = createProgressionState(16);
    prog.perks.driftShockwave = 2;
    prog.perks.gunDamage = 3;
    const shop = createShopState(16);
    shop.gunId = 'splash';
    shop.gear.tires = 2;
    shop.gear.bumper = 1;
    const car = createCarOnSphere(NORTH, FORWARD);
    car.archetype = 'fast';
    const build = formatCurrentBuildSummary({ progression: prog, shopState: shop, activeCar: car });
    expect(build.car.name).toBe('Fast Runner');
    expect(build.car.passive).toMatch(/Road top speed/i);
    expect(build.gun.name).toBe('Splash Launcher');
    expect(build.gear).toHaveLength(5);
    expect(build.gear.find((g) => g.id === 'tires').tier).toBe(2);
    expect(build.perks.map((p) => p.id)).toEqual(['driftShockwave', 'gunDamage']);
    expect(build.synergies.map((s) => s.id)).toEqual(['afterburner']);
  });
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Checkpoint round-trip and simulation wiring (ticket #124)', () => {
  it('persists Behavior Perk ranks, rerollsUsedInRun, and announcedSynergies with backward compatibility', () => {
    const storage = createMemoryStorage();
    const snapshot = createCheckpointSnapshot({
      seed: 4242,
      runTime: 65,
      driving: true,
      player: { pos: NORTH, forward: FORWARD, hearts: 5, maxHearts: 5 },
      car: { id: 'starter-car', pos: NORTH, forward: FORWARD, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 3, completedCount: 2, cash: 250, stars: 4, xp: 150, current: null },
      progression: {
        level: 4,
        xp: 40,
        totalXp: 640,
        xpToNext: 400,
        pendingLevels: 0,
        perks: { driftShockwave: 2, bumperBounty: 1, pitCrew: 3 },
        rerollsUsedInRun: 2,
        announcedSynergies: ['afterburner', 'expressCourier'],
      },
      shop: {
        gunId: 'splash',
        gear: { engine: 0, tires: 2, armor: 0, cateringBag: 2, bumper: 1 },
      },
    });
    expect(saveCheckpoint(snapshot, storage)).toBe(true);
    const loaded = loadCheckpoint(storage);
    expect(loaded.progression.perks).toEqual({ driftShockwave: 2, bumperBounty: 1, pitCrew: 3 });
    expect(loaded.progression.rerollsUsedInRun).toBe(2);
    expect(loaded.progression.announcedSynergies).toEqual(['afterburner', 'expressCourier']);

    // Backward-compatible with legacy checkpoints lacking rerollsUsedInRun & announcedSynergies
    const legacy = structuredClone(snapshot);
    delete legacy.progression.rerollsUsedInRun;
    delete legacy.progression.announcedSynergies;
    const norm = normalizeCheckpoint(legacy);
    expect(norm.progression.rerollsUsedInRun).toBe(0);
    expect(norm.progression.announcedSynergies).toEqual([]);
  });

  it('emits onSynergyActivated once per Synergy in simulation, supports rerollPerks, and restores via checkpoint', async () => {
    const storage = createMemoryStorage();
    const meta = createMetaState();
    meta.milestones.unlockedPerks.push('chainPop', 'pitCrew');
    const state = createRunState({ seed: 303, metaState: meta });
    const synergyEvents = [];
    const feedback = createFeedbackRouter([
      {
        onSynergyActivated(payload) {
          synergyEvents.push(payload.id);
        },
      },
    ]);
    const sim = createSimulation({ state, feedback, storage });
    sim.applyPlanet();
    state.menu.screen = 'playing';
    state.deliveryState.cash = 1000;

    // Buy Tires T1 + T2
    expect(sim.purchaseShopOffer('gear:tires').bought).toBe(true);
    expect(sim.purchaseShopOffer('gear:tires').bought).toBe(true);
    expect(synergyEvents).toEqual([]);

    // Level up, reroll ($25), then pick Drift Shockwave -> activates Afterburner ONCE
    sim.awardXpAndCheckLevelUp(100);
    expect(state.menu.screen).toBe('levelUp');
    const rerollRes = sim.rerollPerks();
    expect(rerollRes.rerolled).toBe(true);
    expect(rerollRes.cost).toBe(25);
    expect(state.progression.rerollsUsedInRun).toBe(1);

    // Force Drift Shockwave into offer and choose it
    state.progression.activeOffer = [
      { id: 'driftShockwave', name: 'Drift Shockwave', category: 'behavior', currentLevel: 0, nextLevel: 1, maxLevel: 3 },
    ];
    expect(sim.selectPerk('driftShockwave')).toBe(true);
    expect(synergyEvents).toEqual(['afterburner']);
    expect(state.progression.announcedSynergies).toEqual(['afterburner']);

    // Save checkpoint and resume: restores Behavior Perks, rerollsUsedInRun, and announcedSynergies
    expect(sim.persistRunCheckpoint()).toBe(true);
    const state2 = createRunState({ seed: 1, metaState: meta });
    const synergyEvents2 = [];
    const sim2 = createSimulation({
      state: state2,
      feedback: createFeedbackRouter([{
        onSynergyActivated(p) { synergyEvents2.push(p.id); },
      }]),
      storage,
    });
    const resumed = await sim2.resumeSavedRun();
    expect(resumed).toBe(true);
    expect(state2.progression.perks.driftShockwave).toBe(1);
    expect(state2.progression.rerollsUsedInRun).toBe(1);
    expect(state2.progression.announcedSynergies).toEqual(['afterburner']);
    // Buying another gear does NOT re-announce Afterburner
    state2.deliveryState.cash = 1000;
    sim2.purchaseShopOffer('gear:engine');
    expect(synergyEvents2).toEqual([]);
  });
});

function makeFakeEl(tag = 'div') {
  const classes = new Set();
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    textContent: '',
    disabled: false,
    hidden: false,
    _className: '',
    get className() {
      return [this._className, ...classes].filter(Boolean).join(' ');
    },
    set className(v) {
      this._className = String(v);
    },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c) || el._className.split(/\s+/).includes(c),
    },
    set innerHTML(v) {
      if (v === '') this.children.length = 0;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      if (this.disabled) return;
      for (const fn of listeners.get('click') ?? []) fn({});
    },
    setAttribute() {},
  };
  return el;
}

function collectText(el) {
  const parts = [];
  if (el.textContent) parts.push(el.textContent);
  for (const ch of el.children ?? []) parts.push(collectText(ch));
  return parts.join(' ').trim();
}

describe('Level-Up tags + Reroll UI, Pause Current Build, and Synergy HUD banner (ticket #124)', () => {
  it('renders Behavior/Synergy tags and doubling Reroll button in Level-Up modal, and Current Build in Pause', () => {
    const byId = new Map([
      ['perk-screen', makeFakeEl('div')],
      ['perk-title', makeFakeEl('h2')],
      ['perk-cash', makeFakeEl('div')],
      ['perk-choices', makeFakeEl('div')],
      ['perk-reroll', makeFakeEl('button')],
      ['pause-screen', makeFakeEl('div')],
      ['pause-build-summary', makeFakeEl('section')],
    ]);
    const doc = {
      body: { dataset: {} },
      getElementById: (id) => byId.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: (tag) => makeFakeEl(tag),
    };
    const win = { addEventListener() {}, removeEventListener() {} };

    const meta = createMetaState();
    const state = createRunState({ seed: 505, metaState: meta });
    const sim = createSimulation({ state, storage: null });
    sim.applyPlanet();
    state.deliveryState.cash = 60;
    state.shopState.gear.tires = 2;
    state.shopState.gunId = 'repeater';
    state.activeCar.archetype = 'fast';
    state.progression.perks.gunDamage = 2;
    state.progression.pendingLevels = 1;
    state.progression.activeOffer = [
      { id: 'driftShockwave', name: 'Drift Shockwave', category: 'behavior', description: 'Tier-2 blast', currentLevel: 0, nextLevel: 1, maxLevel: 3 },
      { id: 'carSpeed', name: 'Car Speed', category: 'stat', description: '+10% Car speed', currentLevel: 0, nextLevel: 1, maxLevel: 5 },
    ];

    const modals = createModals({
      state,
      getActions: () => sim,
      getActiveBackend: () => 'desktop',
      sfx: { setMuted() {} },
      doc,
      win,
    });
    modals.renderPerkModal();

    const cards = byId.get('perk-choices').children;
    expect(cards).toHaveLength(2);
    const behaviorText = collectText(cards[0]);
    expect(behaviorText).toMatch(/BEHAVIOR/i);
    expect(behaviorText).toMatch(/Afterburner/i);
    expect(collectText(cards[1])).toMatch(/STAT/i);

    const rerollBtn = byId.get('perk-reroll');
    expect(rerollBtn.disabled).toBe(false);
    expect(rerollBtn.textContent).toContain('$25');

    // Click Reroll -> spends $25 (leaving $35), next cost $50 -> button disables!
    rerollBtn.click();
    modals.renderPerkModal();
    expect(state.deliveryState.cash).toBe(35);
    expect(state.progression.rerollsUsedInRun).toBe(1);
    expect(rerollBtn.textContent).toContain('$50');
    expect(rerollBtn.disabled).toBe(true);

    // Pause Current Build summary shows Car + passive, Gun, Gear, Perks, and active Synergies
    state.progression.perks.driftShockwave = 1;
    state.menu.screen = 'paused';
    modals.renderMenu();
    const buildText = collectText(byId.get('pause-build-summary'));
    expect(buildText).toMatch(/Fast Runner/i);
    expect(buildText).toMatch(/Road top speed/i);
    expect(buildText).toMatch(/Repeater/i);
    expect(buildText).toMatch(/Tires/i);
    expect(buildText).toMatch(/Drift Shockwave/i);
    expect(buildText).toMatch(/Afterburner/i);
  });

  it('steps non-blocking Synergy toast banner queue and resets cleanly', () => {
    const banner = createSynergyBannerState();
    expect(stepSynergyBanner(banner, 0.1).active).toBeNull();

    triggerSynergyBanner(banner, { id: 'afterburner', name: 'Afterburner', description: 'Tier-1 mini shockwave' });
    triggerSynergyBanner(banner, { id: 'roadRoller', name: 'Road Roller', description: '50% less ram slow' });

    const s1 = stepSynergyBanner(banner, 0.5);
    expect(s1.active?.id).toBe('afterburner');
    expect(s1.remaining).toBeCloseTo(SYNERGY_BANNER_DURATION - 0.5, 2);

    // After first finishes, second Synergy displays from queue
    const s2 = stepSynergyBanner(banner, SYNERGY_BANNER_DURATION);
    expect(s2.active?.id).toBe('roadRoller');

    resetSynergyBanner(banner);
    expect(stepSynergyBanner(banner, 0.1).active).toBeNull();
  });

  it('exercises Bumper Bounty, Quick Dash, and Roof Turret live through stepSimulation', () => {
    const state = createRunState({ seed: 707, metaState: createMetaState() });
    const sim = createSimulation({ state, storage: null });
    sim.applyPlanet();
    state.menu.screen = 'playing';
    state.deliveryState.cash = 0;
    state.progression.perks.bumperBounty = 2; // +$6 Cash, +4 XP per ram kill
    state.progression.perks.quickDash = 1;
    state.progression.perks.roofTurret = 1;
    state.shopState.gear.armor = 2; // Mobile Fortress (+1 projectile, 26 m range)

    // 1. Ram a Walker at high speed -> Bumper Bounty grants +$6 Cash and +4 bonus XP (+3 Walker XP = 7 XP)
    state.driving = true;
    state.activeCar.vf = 15;
    const wPos = moveOnSphere(state.activeCar.pos, { x: state.activeCar.forward.x * 1.0, y: state.activeCar.forward.y * 1.0, z: state.activeCar.forward.z * 1.0 }, state.planet.radius);
    spawnZombie(state.zombieSwarm, 'walker', wPos);
    const xpBefore = state.progression.totalXp;
    sim.stepSimulation(
      {
        drive: { throttle: 1, steer: 0, handbrake: false },
        walk: { moveX: 0, moveZ: 0 },
        aim: { active: false, x: 0, z: 0 },
        fire: false,
        jump: false,
        action: false,
      },
      1 / 60,
      { activeBackend: 'desktop', clearAction() {}, clearJump() {} },
    );
    expect(state.deliveryState.cash).toBeGreaterThanOrEqual(6);
    expect(state.progression.totalXp - xpBefore).toBe(7);

    // 2. Exit On foot within 22 m (Mobile Fortress range <= 26 m) + tap Handbrake -> Quick Dash + Roof Turret fire
    state.driving = false;
    state.activeCar.vf = 0;
    state.player.pos = moveOnSphere(
      state.activeCar.pos,
      { x: state.activeCar.forward.x * 22, y: state.activeCar.forward.y * 22, z: state.activeCar.forward.z * 22 },
      state.planet.radius,
    );
    spawnZombie(
      state.zombieSwarm,
      'walker',
      moveOnSphere(
        state.activeCar.pos,
        { x: state.activeCar.forward.x * 10, y: state.activeCar.forward.y * 10, z: state.activeCar.forward.z * 10 },
        state.planet.radius,
      ),
    );
    state.shots.length = 0;
    sim.stepSimulation(
      {
        drive: { throttle: 0, steer: 0, handbrake: true },
        walk: { moveX: 0, moveZ: 1 },
        aim: { active: false, x: 0, z: 0 },
        fire: false,
        jump: false,
        action: false,
      },
      1 / 60,
      { activeBackend: 'desktop', clearAction() {}, clearJump() {} },
    );
    expect(state.player.dashTimer).toBeGreaterThan(0.3);
    expect(state.shots.length).toBe(2); // Dart (1) + Mobile Fortress (+1)
  });
});
