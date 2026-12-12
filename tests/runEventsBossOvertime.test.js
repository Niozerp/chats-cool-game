import { describe, expect, it } from 'vitest';
import {
  BOSS_HUD_RANGE,
  BOSS_INTERVAL_MAX,
  BOSS_INTERVAL_MIN,
  BOSS_KILL_CASH,
  BOSS_KILL_STARS,
  BOSS_KILL_XP,
  BOSS_OVERTIME_INTERVAL,
  DINNER_RUSH_CASH_MULTIPLIER,
  DINNER_RUSH_DURATION,
  DINNER_RUSH_FIRST_AT,
  DINNER_RUSH_INTERVAL_MAX,
  DINNER_RUSH_INTERVAL_MIN,
  DINNER_RUSH_SPAWN_MULTIPLIER,
  OVERTIME_DELIVERY_CASH_STEP,
  OVERTIME_STAR_EVERY_DELIVERIES,
  OVERTIME_WAVE_SECONDS,
  OVERTIME_ZOMBIE_HP_STEP,
  SHIFT_COMPLETE_BONUS_STARS,
  SHIFT_COMPLETE_DELIVERIES,
  SHIFT_COMPLETE_SECONDS,
  createRunEventsState,
  formatBossHud,
  formatDinnerRushHud,
  getMusicIntensitySignals,
  getRunEventModifiers,
  markBossSpawned,
  recordBossDefeated,
  recordOvertimeDelivery,
  restoreRunEvents,
  serializeRunEvents,
  stepRunEvents,
} from '../src/game/runEvents.js';

describe('Run Events state machine: Dinner Rush, Shift Complete, Overtime (ticket #125)', () => {
  it('starts the first Dinner Rush at 2:00 for 25 s and recurs deterministically every 3-4 min', () => {
    expect(DINNER_RUSH_FIRST_AT).toBe(120);
    expect(DINNER_RUSH_DURATION).toBe(25);
    expect(DINNER_RUSH_INTERVAL_MIN).toBe(180);
    expect(DINNER_RUSH_INTERVAL_MAX).toBe(240);
    expect(DINNER_RUSH_SPAWN_MULTIPLIER).toBeCloseTo(1.6, 5);
    expect(DINNER_RUSH_CASH_MULTIPLIER).toBeCloseTo(1.75, 5);

    const stateA = createRunEventsState(4242);
    const stateB = createRunEventsState(4242);

    // Before 2:00: inactive, 1x multipliers.
    let ev = stepRunEvents(stateA, 1, { runTime: 119, deliveriesCompleted: 0, hasActiveBoss: false });
    expect(ev.dinnerRushStarted).toBe(false);
    expect(stateA.dinnerRush.active).toBe(false);
    expect(getRunEventModifiers(stateA).spawnRateMultiplier).toBe(1);
    expect(getRunEventModifiers(stateA).killCashMultiplier).toBe(1);
    expect(getRunEventModifiers(stateA).deliveryCashMultiplier).toBe(1);

    // At 2:00 (120 s): Dinner Rush starts for 25 s with 1.6x spawn and 1.75x Cash.
    ev = stepRunEvents(stateA, 1, { runTime: 120, deliveriesCompleted: 0, hasActiveBoss: false });
    expect(ev.dinnerRushStarted).toBe(true);
    expect(stateA.dinnerRush.active).toBe(true);
    expect(stateA.dinnerRush.remaining).toBeCloseTo(25, 5);
    expect(stateA.dinnerRush.count).toBe(1);
    expect(getRunEventModifiers(stateA).spawnRateMultiplier).toBeCloseTo(1.6, 5);
    expect(getRunEventModifiers(stateA).killCashMultiplier).toBeCloseTo(1.75, 5);
    expect(getRunEventModifiers(stateA).deliveryCashMultiplier).toBeCloseTo(1.75, 5);
    expect(formatDinnerRushHud(stateA).visible).toBe(true);
    expect(formatDinnerRushHud(stateA).text).toContain('DINNER RUSH');

    // Advance 25 s -> Dinner Rush ends and schedules next surge 180-240 s later.
    ev = stepRunEvents(stateA, 25, { runTime: 145, deliveriesCompleted: 0, hasActiveBoss: false });
    expect(ev.dinnerRushEnded).toBe(true);
    expect(stateA.dinnerRush.active).toBe(false);
    expect(stateA.dinnerRush.nextAt).toBeGreaterThanOrEqual(145 + 180);
    expect(stateA.dinnerRush.nextAt).toBeLessThanOrEqual(145 + 240);

    // Same seed produces identical recurrence schedule.
    stepRunEvents(stateB, 1, { runTime: 120, deliveriesCompleted: 0, hasActiveBoss: false });
    stepRunEvents(stateB, 25, { runTime: 145, deliveriesCompleted: 0, hasActiveBoss: false });
    expect(stateB.dinnerRush.nextAt).toBe(stateA.dinnerRush.nextAt);
  });

  it('triggers Shift Complete once at 10 Deliveries OR 12:00 survival and awards +5 bonus Stars', () => {
    expect(SHIFT_COMPLETE_DELIVERIES).toBe(10);
    expect(SHIFT_COMPLETE_SECONDS).toBe(720);
    expect(SHIFT_COMPLETE_BONUS_STARS).toBe(5);

    // Trigger by 10 Deliveries before 12:00.
    const byDeliveries = createRunEventsState(101);
    const pre = stepRunEvents(byDeliveries, 1, { runTime: 300, deliveriesCompleted: 9, hasActiveBoss: false });
    expect(pre.shiftCompleted).toBe(false);
    const hit = stepRunEvents(byDeliveries, 1, { runTime: 301, deliveriesCompleted: 10, hasActiveBoss: false });
    expect(hit.shiftCompleted).toBe(true);
    expect(hit.shiftBonusStars).toBe(5);
    expect(hit.shiftTriggerReason).toBe('deliveries');
    expect(byDeliveries.shiftComplete.triggered).toBe(true);
    // Seamlessly transitions directly into Overtime without a blocking modal.
    expect(byDeliveries.overtime.active).toBe(true);
    expect(byDeliveries.overtime.wave).toBe(0);

    // Never triggers a second time even after 12:00.
    const again = stepRunEvents(byDeliveries, 1, { runTime: 750, deliveriesCompleted: 12, hasActiveBoss: false });
    expect(again.shiftCompleted).toBe(false);
    expect(again.shiftBonusStars).toBe(0);

    // Trigger by 12:00 (720 s) survival with fewer than 10 Deliveries.
    const byTime = createRunEventsState(202);
    const before720 = stepRunEvents(byTime, 1, { runTime: 719, deliveriesCompleted: 4, hasActiveBoss: false });
    expect(before720.shiftCompleted).toBe(false);
    const at720 = stepRunEvents(byTime, 1, { runTime: 720, deliveriesCompleted: 4, hasActiveBoss: false });
    expect(at720.shiftCompleted).toBe(true);
    expect(at720.shiftBonusStars).toBe(5);
    expect(at720.shiftTriggerReason).toBe('time');
    expect(byTime.overtime.active).toBe(true);
  });

  it('flows seamlessly into Overtime with 2-minute escalating waves and Boss 3:00 cadence', () => {
    expect(OVERTIME_WAVE_SECONDS).toBe(120);
    expect(OVERTIME_ZOMBIE_HP_STEP).toBeCloseTo(0.25, 5);
    expect(OVERTIME_DELIVERY_CASH_STEP).toBeCloseTo(0.25, 5);
    expect(OVERTIME_STAR_EVERY_DELIVERIES).toBe(2);
    expect(BOSS_OVERTIME_INTERVAL).toBe(180);
    expect(BOSS_INTERVAL_MIN).toBe(240);
    expect(BOSS_INTERVAL_MAX).toBe(300);

    const ot = createRunEventsState(8);
    ot.dinnerRush.nextAt = 9999; // isolate Overtime wave scaling from Dinner Rush
    const trigger = stepRunEvents(ot, 1, { runTime: 400, deliveriesCompleted: 10, hasActiveBoss: false });
    expect(trigger.shiftCompleted).toBe(true);
    expect(ot.overtime.active).toBe(true);
    expect(ot.overtime.wave).toBe(0);
    expect(ot.boss.nextAt).toBeLessThanOrEqual(400 + 180);

    // Wave 0 (0-2 min OT): 1.0x extra HP & Delivery Cash.
    expect(getRunEventModifiers(ot).zombieHealthMultiplier).toBeCloseTo(1.0, 5);
    expect(getRunEventModifiers(ot).deliveryCashMultiplier).toBeCloseTo(1.0, 5);

    // Advance 120 s (2:00 of Overtime) -> Wave 1: +25% Zombie HP, +0.25x Delivery Cash.
    const w1 = stepRunEvents(ot, 120, { runTime: 520, deliveriesCompleted: 10, hasActiveBoss: true });
    expect(w1.overtimeWaveAdvanced).toBe(1);
    expect(ot.overtime.wave).toBe(1);
    expect(getRunEventModifiers(ot).zombieHealthMultiplier).toBeCloseTo(1.25, 5);
    expect(getRunEventModifiers(ot).deliveryCashMultiplier).toBeCloseTo(1.25, 5);

    // Advance another 120 s (4:00 of Overtime) -> Wave 2: +50% Zombie HP, +0.50x Delivery Cash.
    const w2 = stepRunEvents(ot, 120, { runTime: 640, deliveriesCompleted: 10, hasActiveBoss: true });
    expect(w2.overtimeWaveAdvanced).toBe(2);
    expect(getRunEventModifiers(ot).zombieHealthMultiplier).toBeCloseTo(1.5, 5);
    expect(getRunEventModifiers(ot).deliveryCashMultiplier).toBeCloseTo(1.5, 5);

    // Overtime Delivery bonus: +1 Star every 2 Overtime Deliveries.
    expect(recordOvertimeDelivery(ot)).toEqual({ bonusStars: 0, overtimeDeliveries: 1 });
    expect(recordOvertimeDelivery(ot)).toEqual({ bonusStars: 1, overtimeDeliveries: 2 });
    expect(recordOvertimeDelivery(ot)).toEqual({ bonusStars: 0, overtimeDeliveries: 3 });
    expect(recordOvertimeDelivery(ot)).toEqual({ bonusStars: 1, overtimeDeliveries: 4 });
    expect(ot.overtime.bonusStarsEarned).toBe(2);

    // Boss spawns every 3:00 (180 s) during Overtime.
    markBossSpawned(ot, 640);
    expect(ot.boss.nextAt).toBeCloseTo(640 + 180, 5);
  });

  it('exposes clean music-intensity signals, Boss rewards, HUD formatting, and checkpoint round-trip', () => {
    const state = createRunEventsState(99);
    const baseSignals = getMusicIntensitySignals(state, { zombies: [] });
    expect(baseSignals).toEqual({
      isDinnerRushActive: false,
      hasActiveBoss: false,
      inOvertime: false,
      shiftCompleted: false,
    });

    stepRunEvents(state, 1, { runTime: 120, deliveriesCompleted: 0, hasActiveBoss: false });
    stepRunEvents(state, 1, { runTime: 720, deliveriesCompleted: 10, hasActiveBoss: false });
    const bossZ = { id: 1, type: 'boss', health: 45, maxHealth: 90, pos: { x: 0, y: 1, z: 0 } };
    const intenseSignals = getMusicIntensitySignals(state, { zombies: [bossZ] });
    expect(intenseSignals).toEqual({
      isDinnerRushActive: true,
      hasActiveBoss: true,
      inOvertime: true,
      shiftCompleted: true,
    });

    const reward = recordBossDefeated(state);
    expect(reward).toEqual({ cash: BOSS_KILL_CASH, stars: BOSS_KILL_STARS, xp: BOSS_KILL_XP });
    expect(reward).toEqual({ cash: 120, stars: 3, xp: 100 });
    expect(state.boss.defeatedCount).toBe(1);

    // Boss HUD bar shown only within BOSS_HUD_RANGE (75 m).
    expect(BOSS_HUD_RANGE).toBe(75);
    const nearHud = formatBossHud({ zombies: [bossZ] }, { x: 0, y: 1, z: 0 }, 600);
    expect(nearHud.visible).toBe(true);
    expect(nearHud.fraction).toBeCloseTo(0.5, 5);
    const farHud = formatBossHud({ zombies: [bossZ] }, { x: 0, y: -1, z: 0 }, 600);
    expect(farHud.visible).toBe(false);

    // Checkpoint serialization round-trip.
    const serialized = serializeRunEvents(state);
    const restored = restoreRunEvents(serialized, 99);
    expect(restored.dinnerRush.active).toBe(state.dinnerRush.active);
    expect(restored.dinnerRush.remaining).toBeCloseTo(state.dinnerRush.remaining, 5);
    expect(restored.boss.defeatedCount).toBe(1);
    expect(restored.shiftComplete.triggered).toBe(true);
    expect(restored.overtime.active).toBe(true);
  });
});

import {
  BOSS_CHARGE_SPEED,
  BOSS_CHARGE_TELEGRAPH_SECONDS,
  BOSS_SLAM_CAR_DAMAGE,
  BOSS_SLAM_RADIUS,
  BOSS_SLAM_TELEGRAPH_SECONDS,
  BOSS_YARD_GATE_EXCLUSION_RADIUS,
  BOSS_YARD_SPAWN_GATE_CLEARANCE,
  BOSS_ZOMBIE_SPEC,
  ZOMBIE_CAP,
  computeRadarBlips,
  createZombieSwarm,
  getActiveBossTelegraphs,
  hasActiveBoss,
  spawnBossZombie,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import { createYardSpec, overlapsYardFootprint, resolveBossYardExclusion } from '../src/game/yard.js';
import { ZOMBIE_CAR_DPS, stepCarDamage } from '../src/game/survival.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere } from '../src/game/sphere.js';

const ORIGIN = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

describe('Optional Boss Zombies, Yard-gate exclusion, telegraphs, and Dinner Rush swarm cap (ticket #125)', () => {
  it('defines Boss Zombie stats (90 base HP scaling, 2.6 m/s, unrammable, gold crown Radar icon)', () => {
    expect(BOSS_ZOMBIE_SPEC.type).toBe('boss');
    expect(BOSS_ZOMBIE_SPEC.baseHealth).toBe(90);
    expect(BOSS_ZOMBIE_SPEC.speed).toBeCloseTo(2.6, 2);
    expect(BOSS_ZOMBIE_SPEC.rammable).toBe(false);
    expect(BOSS_ZOMBIE_SPEC.isBoss).toBe(true);
    expect(BOSS_ZOMBIE_SPEC.radarShape).toBe('crown');
    expect(BOSS_ZOMBIE_SPEC.radarColor).toBe('#fbbf24');

    const swarm = createZombieSwarm(55);
    const boss = spawnZombie(swarm, 'boss', ORIGIN, { healthScale: 1.5 });
    expect(boss).not.toBeNull();
    expect(boss.maxHealth).toBe(135);
    expect(boss.rammable).toBe(false);
    expect(hasActiveBoss(swarm)).toBe(true);

    // Unrammable: speeding Car does not ram-kill the Boss and takes contact DPS.
    const car = { pos: { ...ORIGIN }, forward: { ...FORWARD }, vf: 20, vl: 0, health: 100, maxHealth: 100, wrecked: false };
    const stepRes = stepZombies(swarm, 1 / 60, {
      driving: true,
      car,
      playerPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
    });
    expect(stepRes.rammed).toHaveLength(0);
    expect(boss.health).toBe(135);
    expect(ZOMBIE_CAR_DPS.boss).toBeGreaterThanOrEqual(30);
    const dmg = stepCarDamage(car, null, [{ ...boss, pos: { ...car.pos } }], 0.5, { driving: true });
    expect(dmg.damage).toBeGreaterThan(0);
  });

  it('spawns Boss near forward horizon within ZOMBIE_CAP (150) and clears Yards, Yard gates, and Restaurants', () => {
    const swarm = createZombieSwarm(77);
    swarm.runTime = 260;
    // Fill swarm to ZOMBIE_CAP = 150 first.
    for (let i = 0; i < ZOMBIE_CAP; i++) {
      const farPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: -(40 + i) }, PLANET_RADIUS);
      spawnZombie(swarm, 'walker', farPos);
    }
    expect(swarm.zombies.length).toBe(ZOMBIE_CAP);

    // Place a Customer Yard right ahead at the horizon.
    const yardGatePos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 120 }, PLANET_RADIUS);
    const yard = createYardSpec({
      id: 'cust-horizon',
      location: 'town',
      gatePos: yardGatePos,
      gateForward: { x: 0, y: 0, z: -1 },
      gateToDoor: 14,
      houseAsset: 'building-type-a',
      customerAsset: 'character-b',
    });
    const restPos = moveOnSphere(ORIGIN, { x: 15, y: 0, z: 120 }, PLANET_RADIUS);
    const layout = {
      customers: [yard],
      towns: [{ id: 't1', center: restPos, restaurant: { id: 'r1', pos: restPos, pickupPos: restPos } }],
    };

    const boss = spawnBossZombie(swarm, {
      focusPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
      layout,
      radius: PLANET_RADIUS,
      healthScaleMultiplier: 1.25,
    });
    expect(boss).not.toBeNull();
    expect(swarm.zombies.length).toBe(ZOMBIE_CAP);
    expect(overlapsYardFootprint(yard, boss.pos, 6, PLANET_RADIUS)).toBe(false);
    expect(greatCircleDistance(boss.pos, yard.gatePos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      BOSS_YARD_SPAWN_GATE_CLEARANCE - 0.5,
    );
    // Only one active Boss at a time.
    const duplicate = spawnBossZombie(swarm, { focusPos: ORIGIN, travelForward: FORWARD, horizonDist: 110, layout });
    expect(duplicate).toBeNull();
  });

  it('enforces Boss spawn clearance against breakableProps, hazardProps, and Roads', () => {
    // First find the exact position spawnBossZombie picks on an empty layout for seed 91.
    const probeSwarm = createZombieSwarm(91);
    probeSwarm.runTime = 300;
    const probeBoss = spawnBossZombie(probeSwarm, {
      focusPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
      layout: {},
      radius: PLANET_RADIUS,
    });
    expect(probeBoss).not.toBeNull();
    const firstSpot = probeBoss.pos;

    // 1. Placing a breakable prop on that spot forces the Boss to pick a clear position.
    const breakableSwarm = createZombieSwarm(91);
    breakableSwarm.runTime = 300;
    const breakableProp = { id: 'bp-1', pos: firstSpot, radius: 1.2 };
    const bossAfterBreakable = spawnBossZombie(breakableSwarm, {
      focusPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
      layout: { breakableProps: [breakableProp] },
      radius: PLANET_RADIUS,
    });
    expect(bossAfterBreakable).not.toBeNull();
    expect(greatCircleDistance(bossAfterBreakable.pos, breakableProp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      breakableProp.radius + 1.0,
    );

    // 2. Placing a hazard prop (e.g. explosive barrel) on that spot forces clearance.
    const hazardSwarm = createZombieSwarm(91);
    hazardSwarm.runTime = 300;
    const hazardProp = { id: 'hz-1', pos: firstSpot, radius: 0.85 };
    const bossAfterHazard = spawnBossZombie(hazardSwarm, {
      focusPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
      layout: { hazardProps: [hazardProp] },
      radius: PLANET_RADIUS,
    });
    expect(bossAfterHazard).not.toBeNull();
    expect(greatCircleDistance(bossAfterHazard.pos, hazardProp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      hazardProp.radius + 1.0,
    );

    // 3. Placing a Road segment through that spot forces clearance off the Road.
    const roadSwarm = createZombieSwarm(91);
    roadSwarm.runTime = 300;
    const road = {
      startPos: ORIGIN,
      endPos: moveOnSphere(ORIGIN, {
        x: firstSpot.x * 160,
        y: 0,
        z: firstSpot.z * 160,
      }, PLANET_RADIUS),
      width: 12,
    };
    // Anchor road strictly through firstSpot by using ORIGIN -> firstSpot extended.
    const roadExact = { startPos: ORIGIN, endPos: firstSpot, width: 12 };
    const bossAfterRoad = spawnBossZombie(roadSwarm, {
      focusPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
      layout: { roads: [road, roadExact] },
      radius: PLANET_RADIUS,
    });
    expect(bossAfterRoad).not.toBeNull();
    expect(greatCircleDistance(bossAfterRoad.pos, firstSpot, PLANET_RADIUS)).toBeGreaterThan(6);
  });

  it('repulses Boss Zombies out of Yard interiors and Yard gates so Deliveries are never blocked', () => {
    const gatePos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 30 }, PLANET_RADIUS);
    const yard = createYardSpec({
      id: 'cust-gate',
      location: 'town',
      gatePos,
      gateForward: { x: 0, y: 0, z: -1 },
      gateToDoor: 14,
      houseAsset: 'building-type-a',
      customerAsset: 'character-b',
    });
    const boss = { id: 99, type: 'boss', pos: { ...yard.gatePos }, forward: { ...FORWARD }, bossState: 'charging' };
    resolveBossYardExclusion(boss, [yard], 1.08, BOSS_YARD_GATE_EXCLUSION_RADIUS, PLANET_RADIUS);
    expect(greatCircleDistance(boss.pos, yard.gatePos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      BOSS_YARD_GATE_EXCLUSION_RADIUS - 0.05,
    );
    expect(boss.bossState).toBe('chase');
  });

  it('telegraphs a 1.1 s ground slam ring and a charge burst, and sorts Boss crown Radar icon on top', () => {
    expect(BOSS_SLAM_TELEGRAPH_SECONDS).toBeCloseTo(1.1, 3);
    expect(BOSS_CHARGE_TELEGRAPH_SECONDS).toBeCloseTo(1.1, 3);
    expect(BOSS_SLAM_RADIUS).toBeCloseTo(6.0, 3);

    const swarm = createZombieSwarm(33);
    const bossPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 4 }, PLANET_RADIUS);
    const boss = spawnZombie(swarm, 'boss', bossPos);
    boss.bossAttackCooldown = 0;
    const car = { pos: { ...ORIGIN }, forward: { ...FORWARD }, vf: 0, vl: 0, health: 100, maxHealth: 100, wrecked: false };

    // Tick 1: enters 1.1 s slam telegraph with visible landing ring.
    stepZombies(swarm, 0.1, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD, horizonDist: 110 });
    expect(boss.bossState).toBe('slamTelegraph');
    const telegraphs = getActiveBossTelegraphs(swarm);
    expect(telegraphs).toHaveLength(1);
    expect(telegraphs[0].kind).toBe('slam');
    expect(telegraphs[0].radius).toBeCloseTo(BOSS_SLAM_RADIUS, 3);

    // Still telegraphing at 1.0 s (1.1 s full windup), then impacts right after 1.1 s.
    const midRes = stepZombies(swarm, 1.0, {
      driving: true,
      car,
      playerPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
    });
    expect(midRes.bossSlams).toHaveLength(0);
    const impactRes = stepZombies(swarm, 0.15, {
      driving: true,
      car,
      playerPos: ORIGIN,
      travelForward: FORWARD,
      horizonDist: 110,
    });
    expect(impactRes.bossSlams).toHaveLength(1);
    expect(impactRes.bossSlams[0].carHit).toBe(true);
    expect(impactRes.bossSlams[0].carDamage).toBe(BOSS_SLAM_CAR_DAMAGE);

    // Test charge telegraph + burst when target is 14 m away.
    const swarm2 = createZombieSwarm(34);
    const chargeBossPos = moveOnSphere(ORIGIN, { x: 0, y: 0, z: 14 }, PLANET_RADIUS);
    const boss2 = spawnZombie(swarm2, 'boss', chargeBossPos);
    boss2.bossAttackCooldown = 0;
    boss2.bossNextAttack = 'charge';
    stepZombies(swarm2, 0.1, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD, horizonDist: 110 });
    expect(boss2.bossState).toBe('chargeTelegraph');
    const posBeforeCharge = { ...boss2.pos };
    stepZombies(swarm2, 1.15, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD, horizonDist: 110 });
    expect(boss2.bossState).toBe('charging');
    stepZombies(swarm2, 0.4, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD, horizonDist: 110 });
    const movedDist = greatCircleDistance(posBeforeCharge, boss2.pos, PLANET_RADIUS);
    expect(movedDist).toBeGreaterThan(BOSS_CHARGE_SPEED * 0.25);

    // Radar: Boss crown blip renders last (on top of ordinary blips).
    spawnZombie(swarm2, 'walker', moveOnSphere(ORIGIN, { x: 5, y: 0, z: 5 }, PLANET_RADIUS));
    const blips = computeRadarBlips(ORIGIN, FORWARD, swarm2.zombies, { range: 90, radius: PLANET_RADIUS });
    expect(blips.at(-1).type).toBe('boss');
    expect(blips.at(-1).shape).toBe('crown');
    expect(blips.at(-1).color).toBe('#fbbf24');
  });

  it('boosts Dinner Rush spawn pressure by 1.6x while strictly respecting the 150-Zombie cap', () => {
    const swarmNormal = createZombieSwarm(88);
    const swarmRush = createZombieSwarm(88);
    swarmNormal.runTime = 120;
    swarmRush.runTime = 120;
    const car = { pos: ORIGIN, forward: FORWARD, vf: 0, vl: 0 };
    for (let i = 0; i < 40; i++) {
      stepZombies(swarmNormal, 0.25, { driving: true, car, playerPos: ORIGIN, travelForward: FORWARD, horizonDist: 110 });
      stepZombies(swarmRush, 0.25, {
        driving: true,
        car,
        playerPos: ORIGIN,
        travelForward: FORWARD,
        horizonDist: 110,
        spawnRateMultiplier: 1.6,
        dinnerRushActive: true,
      });
    }
    expect(swarmRush.zombies.length).toBeGreaterThan(swarmNormal.zombies.length);
    expect(swarmRush.zombies.length).toBeLessThanOrEqual(ZOMBIE_CAP);
  });
});

import { createCheckpointSnapshot, loadCheckpoint, saveCheckpoint } from '../src/game/checkpoint.js';
import { createHitstopFeedbackSubscriber, createHitstopState } from '../src/game/hitstop.js';
import { createMetaState, formatCauseOfDeath, loadMetaState } from '../src/game/metaProgression.js';
import { FIXED_DT, createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { play } from '../src/ui/menus.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeNeutralCmd(overrides = {}) {
  return {
    drive: { throttle: 0, steer: 0, handbrake: false },
    walk: { moveX: 0, moveZ: 0 },
    aimPoint: null,
    aimYaw: null,
    aimActive: false,
    fire: false,
    action: false,
    jump: false,
    ...overrides,
  };
}

describe('Simulation wiring, Dinner Rush payouts, Boss rewards, Shift Complete modal, Overtime & Career/Checkpoint (ticket #125)', () => {
  it('triggers Dinner Rush at 2:00 without cancelling active Delivery, emits alert, and pays 1.75x Cash on Delivery', () => {
    const storage = makeMemoryStorage();
    const state = createRunState({ seed: 12501, settings: { sound: true, cameraShake: true }, metaState: createMetaState() });
    const rushEvents = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onDinnerRush(payload) {
            rushEvents.push(payload);
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);

    // Active Delivery in dropoff phase before Dinner Rush starts.
    const activeDelivery = state.deliveryState.current;
    activeDelivery.phase = 'dropoff';
    state.deliveryState.carryingFood = true;
    const deliveryIdBefore = activeDelivery.id;
    const customerIdBefore = activeDelivery.customer.id;

    // Step across 2:00 (120 s) -> Dinner Rush starts without cancelling active Delivery.
    state.zombieSwarm.runTime = 119.99;
    sim.stepSimulation(makeNeutralCmd(), FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(state.runEvents.dinnerRush.active).toBe(true);
    expect(rushEvents).toHaveLength(1);
    expect(rushEvents[0].active).toBe(true);
    expect(state.deliveryState.current.id).toBe(deliveryIdBefore);
    expect(state.deliveryState.current.phase).toBe('dropoff');
    expect(state.deliveryState.current.customer.id).toBe(customerIdBefore);
    expect(state.deliveryState.carryingFood).toBe(true);

    // Complete Delivery during Dinner Rush and compare Cash against non-Rush payout.
    const normalState = createRunState({ seed: 12501, settings: { sound: true, cameraShake: true }, metaState: createMetaState() });
    const normalSim = createSimulation({ state: normalState, feedback: createFeedbackRouter([]), getHorizonDist: () => 220, storage: makeMemoryStorage() });
    normalSim.applyPlanet();
    normalState.menu = play(normalState.menu);
    normalState.deliveryState.current.phase = 'dropoff';
    normalState.deliveryState.carryingFood = true;
    normalState.driving = false;
    normalState.player.pos = { ...normalState.deliveryState.current.customer.doorPos };
    normalSim.stepSimulation(makeNeutralCmd(), FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });

    state.driving = false;
    state.player.pos = { ...state.deliveryState.current.customer.doorPos };
    sim.stepSimulation(makeNeutralCmd(), FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });

    const rushCash = state.deliveryState.lastPayout.cash;
    const baseCash = normalState.deliveryState.lastPayout.cash;
    expect(rushCash).toBeGreaterThanOrEqual(Math.floor(baseCash * 1.7));
    expect(rushCash).toBeLessThanOrEqual(Math.ceil(baseCash * 1.8));

    // Kill coin drops during Dinner Rush also pay 1.75x Cash (Brute base 10 -> 18).
    state.driving = true;
    state.progression.coins.length = 0;
    const brutePos = moveOnSphere(state.activeCar.pos, {
      x: state.activeCar.forward.x * 4,
      y: state.activeCar.forward.y * 4,
      z: state.activeCar.forward.z * 4,
    }, state.planet.radius);
    const brute = spawnZombie(state.zombieSwarm, 'brute', brutePos);
    brute.health = 1;
    state.progression.xpToNext = 500;
    for (let i = 0; i < 15 && brute.health > 0; i++) {
      sim.stepSimulation(makeNeutralCmd({ fire: i === 0 }), FIXED_DT, {
        activeBackend: 'desktop',
        clearAction: () => {},
        clearJump: () => {},
      });
    }
    expect(brute.health).toBe(0);
    expect(state.progression.coins.length).toBeGreaterThanOrEqual(1);
    expect(state.progression.coins.at(-1).value).toBe(Math.round(10 * 1.75));
  });

  it('awards $120 Cash, 3 Stars, 100 XP, 48 ms micro-hitstop, and records bossesDefeated on Boss kill', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    const state = createRunState({ seed: 12502, settings: { sound: true, cameraShake: true }, metaState: meta });
    const hitstop = createHitstopState();
    const bossEvents = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        createHitstopFeedbackSubscriber({ hitstop, getSettings: () => state.settings }),
        {
          onBossDefeated(payload) {
            bossEvents.push(payload);
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);
    // Keep Dinner Rush inactive so Boss Cash is base $120, and keep Level-Up modal closed so hitstop stays active.
    state.runEvents.dinnerRush.nextAt = 9999;
    state.progression.xpToNext = 500;

    // Spawn a 1-HP Boss directly in front of the Car and shoot it.
    const bossPos = moveOnSphere(state.activeCar.pos, {
      x: state.activeCar.forward.x * 4,
      y: state.activeCar.forward.y * 4,
      z: state.activeCar.forward.z * 4,
    }, state.planet.radius);
    const boss = spawnZombie(state.zombieSwarm, 'boss', bossPos);
    boss.health = 1;
    const cashBefore = state.deliveryState.cash;
    const starsBefore = state.metaState.stars;
    const xpBefore = state.progression.totalXp;

    // Fire shot and step until bolt hits Boss.
    for (let i = 0; i < 15 && boss.health > 0; i++) {
      sim.stepSimulation(makeNeutralCmd({ fire: i === 0 }), FIXED_DT, {
        activeBackend: 'desktop',
        clearAction: () => {},
        clearJump: () => {},
      });
    }

    expect(boss.health).toBe(0);
    expect(bossEvents).toHaveLength(1);
    expect(bossEvents[0].cash).toBe(120);
    expect(bossEvents[0].stars).toBe(3);
    expect(state.deliveryState.cash - cashBefore).toBe(120);
    expect(state.metaState.stars - starsBefore).toBe(3);
    expect(state.progression.totalXp - xpBefore).toBe(100);
    expect(hitstop.lastReason).toBe('bossKill');
    expect(hitstop.remaining).toBeCloseTo(0.048, 3);
    expect(state.runEvents.boss.defeatedCount).toBe(1);

    // Verify career stat records bossesDefeated.
    sim.finalizeRunSummary('abandoned');
    expect(loadMetaState(storage).career.bossesDefeated).toBe(1);
  });

  it('triggers Shift Complete non-blockingly at 10 Deliveries or 12:00 with +5 Stars, flows seamlessly into Overtime, and persists checkpoint/career', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    const state = createRunState({ seed: 12503, settings: { sound: true, cameraShake: true }, metaState: meta });
    const shiftEvents = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onShiftComplete(payload) {
            shiftEvents.push(payload);
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);
    state.runEvents.dinnerRush.nextAt = 9999;
    state.deliveryState.completedCount = 10;
    const starsBefore = state.metaState.stars;

    const res = sim.stepSimulation(makeNeutralCmd(), FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });
    // Non-blocking: gameplay never halts and screen stays 'playing' directly in Overtime.
    expect(res.halted).toBe(false);
    expect(state.menu.screen).toBe('playing');
    expect(state.metaState.stars - starsBefore).toBe(5);
    expect(shiftEvents).toHaveLength(1);
    expect(state.runEvents.shiftComplete.triggered).toBe(true);
    expect(state.runEvents.overtime.active).toBe(true);
    expect(sim.cashOutShiftAction).toBeUndefined();
    expect(sim.enterOvertimeAction).toBeUndefined();

    const cp = loadCheckpoint(storage);
    expect(cp).not.toBeNull();
    expect(cp.runEvents.shiftComplete.triggered).toBe(true);
    expect(cp.runEvents.overtime.active).toBe(true);

    // Advance Overtime 150 s (2:30 -> Wave 1) and check checkpoint round-trip.
    state.runEvents.overtime.elapsed = 150;
    state.runEvents.overtime.wave = 1;
    sim.persistRunCheckpoint();
    const cp2 = loadCheckpoint(storage);
    expect(cp2.runEvents.overtime.elapsed).toBeCloseTo(150, 3);
    expect(cp2.runEvents.overtime.wave).toBe(1);

    // 12:00 survival trigger on a separate Run also stays playing in Overtime seamlessly.
    const storage2 = makeMemoryStorage();
    const state2 = createRunState({ seed: 12504, settings: { sound: true, cameraShake: true }, metaState: createMetaState() });
    const sim2 = createSimulation({ state: state2, feedback: createFeedbackRouter([]), getHorizonDist: () => 220, storage: storage2 });
    sim2.applyPlanet();
    state2.menu = play(state2.menu);
    state2.zombieSwarm.runTime = 720;
    const res2 = sim2.stepSimulation(makeNeutralCmd(), FIXED_DT, { activeBackend: 'desktop', clearAction: () => {}, clearJump: () => {} });
    expect(res2.halted).toBe(false);
    expect(state2.menu.screen).toBe('playing');
    expect(state2.runEvents.shiftComplete.triggered).toBe(true);
    expect(state2.runEvents.overtime.active).toBe(true);
    sim2.finalizeRunSummary('runner');
    expect(state2.lastRunSummary.shiftCompleted).toBe(true);
    expect(loadMetaState(storage2).career.shiftsCompleted).toBe(1);

    // Finalizing Overtime Run records bestOvertimeTime & shiftsCompleted.
    sim.finalizeRunSummary('boss');
    const career1 = loadMetaState(storage).career;
    expect(career1.shiftsCompleted).toBe(1);
    expect(career1.bestOvertimeTime).toBeCloseTo(150, 3);
    expect(formatCauseOfDeath('boss')).toMatch(/boss/i);

    // Direct checkpoint snapshot helper preserves runEvents cleanly.
    const snap = createCheckpointSnapshot({
      seed: 777,
      runTime: 400,
      player: { pos: ORIGIN, forward: FORWARD, hearts: 5, maxHearts: 5 },
      car: { id: 'starter', pos: ORIGIN, forward: FORWARD, health: 100, maxHealth: 100, wrecked: false },
      delivery: { sequence: 5, completedCount: 4, cash: 200, stars: 10, xp: 100 },
      runEvents: state.runEvents,
    });
    const st3 = makeMemoryStorage();
    expect(saveCheckpoint(snap, st3)).toBe(true);
    expect(loadCheckpoint(st3).runEvents.overtime.wave).toBe(1);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHud } from '../src/ui/hud.js';

function createFakeEl(id = '') {
  const listeners = new Map();
  return {
    id,
    hidden: false,
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {
      setProperty(k, v) {
        this[k] = v;
      },
    },
    classList: {
      _set: new Set(),
      toggle(k, force) {
        if (force === undefined) {
          if (this._set.has(k)) this._set.delete(k);
          else this._set.add(k);
        } else if (force) this._set.add(k);
        else this._set.delete(k);
      },
      add(k) { this._set.add(k); },
      remove(k) { this._set.delete(k); },
    },
    setAttribute() {},
    appendChild() {},
    addEventListener(type, fn) {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    click() {
      for (const fn of listeners.get('click') ?? []) fn({ preventDefault() {} });
    },
  };
}

describe('HUD Boss bar, Radar crown icon, Dinner Rush banner, Shift Complete modal & shell budgets (ticket #125)', () => {
  it('renders Dinner Rush banner, Boss Radar crown, and slim Boss HUD bar only within 75 m engagement range', () => {
    const els = new Map();
    for (const id of [
      'dinner-rush-banner',
      'dinner-rush-text',
      'boss-hud',
      'boss-name',
      'boss-hp-fill',
      'boss-hp-text',
      'radar-canvas',
    ]) {
      els.set(id, createFakeEl(id));
    }
    const radarOps = [];
    const radarCanvas = els.get('radar-canvas');
    radarCanvas.width = 112;
    radarCanvas.height = 112;
    radarCanvas.getContext = () => ({
      clearRect() {},
      beginPath() {},
      arc() {},
      moveTo() {},
      lineTo() {},
      rect() {},
      closePath() {},
      fill() { radarOps.push({ op: 'fill', style: this.fillStyle }); },
      stroke() { radarOps.push({ op: 'stroke', style: this.strokeStyle }); },
    });
    const fakeDoc = {
      body: { dataset: {} },
      getElementById: (id) => els.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: () => createFakeEl(),
    };
    const hud = createHud({ doc: fakeDoc, win: { innerWidth: 1280, innerHeight: 720 } });

    const state = createRunState({ seed: 12505, metaState: createMetaState() });
    state.menu = play(state.menu);
    state.driving = true;
    state.runEvents.dinnerRush.active = true;
    state.runEvents.dinnerRush.remaining = 19.2;
    const bossNearPos = moveOnSphere(state.activeCar.pos, {
      x: state.activeCar.forward.x * 30,
      y: state.activeCar.forward.y * 30,
      z: state.activeCar.forward.z * 30,
    }, state.planet.radius);
    const boss = spawnZombie(state.zombieSwarm, 'boss', bossNearPos);
    boss.health = Math.floor(boss.maxHealth / 2);

    hud.updateHud(state);
    expect(els.get('dinner-rush-banner').hidden).toBe(false);
    expect(els.get('dinner-rush-text').textContent).toContain('DINNER RUSH');
    expect(els.get('boss-hud').hidden).toBe(false);
    expect(els.get('boss-hp-fill').style.width).toBe('50%');
    expect(radarOps.some((o) => o.op === 'fill' && o.style === '#fbbf24')).toBe(true);

    // Move Boss beyond 75 m -> slim HUD Boss bar hides.
    boss.pos = moveOnSphere(state.activeCar.pos, {
      x: state.activeCar.forward.x * 110,
      y: state.activeCar.forward.y * 110,
      z: state.activeCar.forward.z * 110,
    }, state.planet.radius);
    hud.updateHud(state);
    expect(els.get('boss-hud').hidden).toBe(true);
  });

  it('renders a celebratory non-blocking Shift Complete HUD banner with no blocking modal and preserves index.html hide rules & main.js line cap', () => {
    const els = new Map();
    for (const id of [
      'shift-complete-banner',
      'shift-complete-banner-title',
      'shift-complete-banner-desc',
    ]) {
      els.set(id, createFakeEl(id));
    }
    const fakeDoc = {
      body: { dataset: {} },
      getElementById: (id) => els.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: () => createFakeEl(),
    };
    const hud = createHud({ doc: fakeDoc, win: { innerWidth: 1280, innerHeight: 720 } });
    const state = createRunState({ seed: 12506, metaState: createMetaState() });
    state.menu = play(state.menu);

    hud.triggerShiftCompleteBanner({ bonusStars: 5, reason: 'deliveries' });
    expect(els.get('shift-complete-banner').hidden).toBe(false);
    expect(els.get('shift-complete-banner-title').textContent).toMatch(/shift complete/i);
    expect(els.get('shift-complete-banner-desc').textContent).toContain('+5');
    expect(els.get('shift-complete-banner-desc').textContent).toMatch(/overtime/i);

    // Auto-dismisses after display duration without blocking gameplay.
    hud.updateHeartCues(state, 5.0);
    expect(els.get('shift-complete-banner').hidden).toBe(true);

    // Verify index.html markup & body:not([data-screen="playing"]) hide rules + main.js < 400 lines.
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(html).toContain('id="dinner-rush-banner"');
    expect(html).toContain('id="boss-hud"');
    expect(html).toContain('id="shift-complete-banner"');
    expect(html).not.toContain('id="shift-complete-screen"');
    expect(html).toContain('body:not([data-screen="playing"]) #dinner-rush-banner');
    expect(html).toContain('body:not([data-screen="playing"]) #boss-hud');
    expect(html).toContain('body:not([data-screen="playing"]) #shift-complete-banner');
    const mainLines = readFileSync(resolve('src/main.js'), 'utf8').split('\n').length;
    expect(mainLines).toBeLessThan(400);
  });
});
