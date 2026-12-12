import { describe, it, expect } from 'vitest';
import {
  PERKS,
  PERK_MAX_LEVEL,
  PERK_OFFER_COUNT,
  ZOMBIE_KILL_XP,
  COIN_BASE_PICKUP_RADIUS,
  xpForNextLevel,
  xpForZombieKill,
  createProgressionState,
  addXp,
  choosePerk,
  getPerkModifiers,
  applyCarSpeedPerk,
  applyCarHealthPerk,
  applyExtraHeartPerk,
  maybeDropCoin,
  collectCoins,
  formatLevelHud,
} from '../src/game/progression.js';
import {
  createGunState,
  tryFireVolleyOnSphere,
  stepProjectilesOnSphere,
  detectHitsOnSphere,
} from '../src/game/gun.js';
import {
  GUN_BASE_DAMAGE,
  createZombieSwarm,
  spawnZombie,
  applyGunHitsToZombies,
} from '../src/game/zombies.js';
import {
  BASE_CAR_STATS,
  createCarOnSphere,
  stepCarOnSphere,
} from '../src/game/carModel.js';
import {
  HEARTS_MAX,
  createPlayerOnSphere,
  stepPlayerOnSphere,
} from '../src/game/player.js';
import {
  calculateDeliveryPayout,
  createDeliveryState,
  stepDelivery,
} from '../src/game/delivery.js';
import { createPlanet } from '../src/game/planet.js';
import { PLANET_RADIUS, moveOnSphere, greatCircleDistance } from '../src/game/sphere.js';

const NORTH = { x: 0, y: 1, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

function progWithPerk(perkId, level = 1) {
  const prog = createProgressionState(1);
  prog.perks[perkId] = level;
  return prog;
}

describe('Driver Level costs and Perk pool', () => {
  it('computes next level cost as 100 times current level', () => {
    expect(xpForNextLevel(1)).toBe(100);
    expect(xpForNextLevel(2)).toBe(200);
    expect(xpForNextLevel(5)).toBe(500);
  });

  it('awards exact kill XP per Zombie type (3 Walker, 5 Runner, 8 Spitter, 12 Bomber, 25 Brute)', () => {
    expect(ZOMBIE_KILL_XP).toEqual({ walker: 3, runner: 5, spitter: 8, bomber: 12, brute: 25 });
    expect(xpForZombieKill('walker')).toBe(3);
    expect(xpForZombieKill('runner')).toBe(5);
    expect(xpForZombieKill('spitter')).toBe(8);
    expect(xpForZombieKill('bomber')).toBe(12);
    expect(xpForZombieKill('brute')).toBe(25);
  });

  it('defines a pool of 18 Perks (12 stat max 5 + 6 Behavior max 3)', () => {
    expect(PERKS).toHaveLength(18);
    expect(PERK_MAX_LEVEL).toBe(5);
    expect(PERK_OFFER_COUNT).toBe(3);
    const ids = new Set(PERKS.map((p) => p.id));
    expect(ids.size).toBe(18);
  });

  it('levels up on XP threshold, carries over excess XP, and offers 3 distinct Perks', () => {
    const prog = createProgressionState(42);
    expect(prog.level).toBe(1);
    expect(prog.xpToNext).toBe(100);
    expect(prog.activeOffer).toBeNull();

    const res1 = addXp(prog, 99);
    expect(res1.leveledUp).toBe(false);
    expect(prog.level).toBe(1);
    expect(prog.xp).toBe(99);
    expect(prog.activeOffer).toBeNull();

    const res2 = addXp(prog, 26); // total 125 -> level 2 with 25 excess XP
    expect(res2.leveledUp).toBe(true);
    expect(res2.levelsGained).toBe(1);
    expect(prog.level).toBe(2);
    expect(prog.xp).toBe(25);
    expect(prog.xpToNext).toBe(200);
    expect(prog.activeOffer).toHaveLength(3);
    const offeredIds = new Set(prog.activeOffer.map((p) => p.id));
    expect(offeredIds.size).toBe(3);
  });

  it('never offers a maxed Perk and stops offering once all unlocked Perks are maxed', () => {
    const prog = createProgressionState(7);
    const remainingIds = new Set([PERKS[10].id, PERKS[11].id]);
    for (const p of PERKS) {
      if (!remainingIds.has(p.id)) {
        prog.perks[p.id] = p.maxLevel;
      }
    }

    for (let step = 0; step < 20; step++) {
      addXp(prog, prog.xpToNext);
      expect(prog.activeOffer).not.toBeNull();
      expect(prog.activeOffer.length).toBe(2);
      for (const offer of prog.activeOffer) {
        expect(remainingIds.has(offer.id)).toBe(true);
      }
      prog.activeOffer = null;
      prog.pendingLevels = 0;
    }

    prog.perks[PERKS[10].id] = PERK_MAX_LEVEL;
    prog.perks[PERKS[11].id] = PERK_MAX_LEVEL;
    addXp(prog, prog.xpToNext);
    expect(prog.activeOffer).toBeNull();
    expect(prog.pendingLevels).toBe(0);
  });

  it('queues multi-level gains and serves one offer per level', () => {
    const prog = createProgressionState(99);
    const res = addXp(prog, 350);
    expect(res.levelsGained).toBe(2);
    expect(prog.level).toBe(3);
    expect(prog.xp).toBe(50);
    expect(prog.xpToNext).toBe(300);
    expect(prog.pendingLevels).toBe(2);
    expect(prog.activeOffer).toHaveLength(3);

    const firstId = prog.activeOffer[0].id;
    const pick1 = choosePerk(prog, firstId);
    expect(pick1.newLevel).toBe(1);
    expect(prog.perks[firstId]).toBe(1);
    expect(prog.pendingLevels).toBe(1);
    expect(prog.activeOffer).toHaveLength(3);

    const secondId = prog.activeOffer[0].id;
    choosePerk(prog, secondId);
    expect(prog.pendingLevels).toBe(0);
    expect(prog.activeOffer).toBeNull();
  });
});

describe('Every Perk changes the behavior it names (one test per Perk)', () => {
  it('1. gunDamage increases damage dealt to Zombies', () => {
    const swarmBase = createZombieSwarm(1);
    const zBase = spawnZombie(swarmBase, 'brute', NORTH);
    applyGunHitsToZombies(swarmBase, [zBase], GUN_BASE_DAMAGE * getPerkModifiers(createProgressionState(1)).gunDamageMultiplier);

    const swarmBuffed = createZombieSwarm(1);
    const zBuffed = spawnZombie(swarmBuffed, 'brute', NORTH);
    const mods = getPerkModifiers(progWithPerk('gunDamage', 4));
    applyGunHitsToZombies(swarmBuffed, [zBuffed], GUN_BASE_DAMAGE * mods.gunDamageMultiplier);

    expect(zBuffed.health).toBeLessThan(zBase.health);
  });

  it('2. fireRate shortens the Gun cooldown between shots', () => {
    const gunBase = createGunState();
    tryFireVolleyOnSphere(gunBase, NORTH, FORWARD, getPerkModifiers(createProgressionState(1)));

    const gunFast = createGunState();
    tryFireVolleyOnSphere(gunFast, NORTH, FORWARD, getPerkModifiers(progWithPerk('fireRate', 2)));

    expect(gunFast.cooldown).toBeLessThan(gunBase.cooldown);
  });

  it('3. extraProjectile fires additional projectiles per shot', () => {
    const gunBase = createGunState();
    const baseShots = tryFireVolleyOnSphere(gunBase, NORTH, FORWARD, getPerkModifiers(createProgressionState(1)));

    const gunMulti = createGunState();
    const multiShots = tryFireVolleyOnSphere(gunMulti, NORTH, FORWARD, getPerkModifiers(progWithPerk('extraProjectile', 2)));

    expect(baseShots).toHaveLength(1);
    expect(multiShots).toHaveLength(3);
  });

  it('4. piercing lets a projectile pass through a Zombie and hit another behind it', () => {
    const z1Pos = moveOnSphere(NORTH, { x: 0, y: 0, z: 2 }, PLANET_RADIUS);
    const z2Pos = moveOnSphere(NORTH, { x: 0, y: 0, z: 5 }, PLANET_RADIUS);
    const targets = [
      { id: 1, pos: z1Pos },
      { id: 2, pos: z2Pos },
    ];

    // Without piercing: shot is consumed on the first Zombie.
    const gunBase = createGunState();
    const baseShots = tryFireVolleyOnSphere(gunBase, NORTH, FORWARD, getPerkModifiers(createProgressionState(1)));
    stepProjectilesOnSphere(baseShots, 2 / 30, PLANET_RADIUS);
    const baseFirst = detectHitsOnSphere(baseShots, targets, 1.0, PLANET_RADIUS);
    expect(baseFirst.hits.map((h) => h.id)).toEqual([1]);
    expect(baseFirst.remaining).toHaveLength(0);

    // With piercing 1: shot survives first hit, does not re-hit id 1, then hits id 2.
    const gunPierce = createGunState();
    let pierceShots = tryFireVolleyOnSphere(gunPierce, NORTH, FORWARD, getPerkModifiers(progWithPerk('piercing', 1)));
    stepProjectilesOnSphere(pierceShots, 2 / 30, PLANET_RADIUS);
    const pFirst = detectHitsOnSphere(pierceShots, targets, 1.0, PLANET_RADIUS);
    expect(pFirst.hits.map((h) => h.id)).toEqual([1]);
    expect(pFirst.remaining).toHaveLength(1);

    // Next tick still near id 1 should not double-hit id 1; advancing to z=5 hits id 2.
    pierceShots = pFirst.remaining;
    stepProjectilesOnSphere(pierceShots, 3 / 30, PLANET_RADIUS);
    const pSecond = detectHitsOnSphere(pierceShots, targets, 1.0, PLANET_RADIUS);
    expect(pSecond.hits.map((h) => h.id)).toEqual([2]);
    expect(pSecond.remaining).toHaveLength(0);
  });

  it('5. shotRange extends projectile lifetime and travel distance', () => {
    const gunBase = createGunState();
    const baseShots = tryFireVolleyOnSphere(gunBase, NORTH, FORWARD, getPerkModifiers(createProgressionState(1)));

    const gunLong = createGunState();
    const longShots = tryFireVolleyOnSphere(gunLong, NORTH, FORWARD, getPerkModifiers(progWithPerk('shotRange', 2)));

    expect(longShots[0].remainingRange).toBeGreaterThan(baseShots[0].remainingRange);
    // After base 60 m range expires (1.0 s * 70 m/s = 70 m), the buffed 90 m shot is still alive.
    stepProjectilesOnSphere(baseShots, 1.0, PLANET_RADIUS);
    stepProjectilesOnSphere(longShots, 1.0, PLANET_RADIUS);
    expect(baseShots).toHaveLength(0);
    expect(longShots).toHaveLength(1);
  });

  it('6. carSpeed increases Car top speed and distance covered under full throttle', () => {
    const carBase = createCarOnSphere(NORTH, FORWARD);
    const carFast = createCarOnSphere(NORTH, FORWARD);
    const fastStats = applyCarSpeedPerk(BASE_CAR_STATS, getPerkModifiers(progWithPerk('carSpeed', 3)));

    for (let i = 0; i < 180; i++) {
      stepCarOnSphere(carBase, { throttle: 1, steer: 0 }, 1 / 60, BASE_CAR_STATS, PLANET_RADIUS);
      stepCarOnSphere(carFast, { throttle: 1, steer: 0 }, 1 / 60, fastStats, PLANET_RADIUS);
    }
    expect(carFast.vf).toBeGreaterThan(carBase.vf);
    expect(greatCircleDistance(NORTH, carFast.pos, PLANET_RADIUS)).toBeGreaterThan(
      greatCircleDistance(NORTH, carBase.pos, PLANET_RADIUS),
    );
  });

  it('7. carHealth increases Car max health and adds the headroom to current health', () => {
    const car = createCarOnSphere(NORTH, FORWARD, BASE_CAR_STATS);
    car.health = 70;
    applyCarHealthPerk(car, BASE_CAR_STATS.maxHealth, getPerkModifiers(progWithPerk('carHealth', 2)));
    expect(car.maxHealth).toBe(140);
    expect(car.health).toBe(110);
  });

  it('8. extraHeart increases player max Hearts and heals the added Heart', () => {
    const player = createPlayerOnSphere(NORTH, FORWARD);
    player.hearts = 3;
    applyExtraHeartPerk(player, HEARTS_MAX, getPerkModifiers(progWithPerk('extraHeart', 2)));
    expect(player.maxHearts).toBe(HEARTS_MAX + 2);
    expect(player.hearts).toBe(5);
  });

  it('9. onFootSpeed increases On-foot movement distance per tick', () => {
    const pBase = createPlayerOnSphere(NORTH, FORWARD);
    const pFast = createPlayerOnSphere(NORTH, FORWARD);
    const mods = getPerkModifiers(progWithPerk('onFootSpeed', 3));

    for (let i = 0; i < 60; i++) {
      stepPlayerOnSphere(pBase, { moveX: 0, moveZ: 1 }, 1 / 60, FORWARD, PLANET_RADIUS);
      stepPlayerOnSphere(pFast, { moveX: 0, moveZ: 1 }, 1 / 60, FORWARD, PLANET_RADIUS, {
        speedMultiplier: mods.onFootSpeedMultiplier,
      });
    }
    expect(greatCircleDistance(NORTH, pFast.pos, PLANET_RADIUS)).toBeGreaterThan(
      greatCircleDistance(NORTH, pBase.pos, PLANET_RADIUS),
    );
  });

  it('10. pickupRadius collects coins from farther away', () => {
    const coinPos = moveOnSphere(NORTH, { x: 0, y: 0, z: COIN_BASE_PICKUP_RADIUS + 1.5 }, PLANET_RADIUS);
    const baseProg = createProgressionState(1);
    baseProg.coins.push({ id: 1, pos: coinPos, value: 2 });
    expect(collectCoins(baseProg, NORTH, PLANET_RADIUS).collected).toHaveLength(0);

    const wideProg = progWithPerk('pickupRadius', 2);
    wideProg.coins.push({ id: 1, pos: coinPos, value: 2 });
    expect(collectCoins(wideProg, NORTH, PLANET_RADIUS).collected).toHaveLength(1);
  });

  it('11. slowerFreshnessDecay reduces Freshness loss during a Delivery drop-off leg', () => {
    const layout = createPlanet({ seed: 123, radius: PLANET_RADIUS }).layout;
    const baseDel = createDeliveryState(layout, 123, PLANET_RADIUS);
    const slowDel = createDeliveryState(layout, 123, PLANET_RADIUS);
    // Trigger pickup on both
    const pickupPos = baseDel.current.restaurant.pickupPos;
    stepDelivery(baseDel, { driving: true, carPos: pickupPos, playerPos: pickupPos, dt: 0 }, layout, PLANET_RADIUS);
    stepDelivery(slowDel, { driving: true, carPos: pickupPos, playerPos: pickupPos, dt: 0 }, layout, PLANET_RADIUS);

    const mods = getPerkModifiers(progWithPerk('slowerFreshnessDecay', 3));
    stepDelivery(baseDel, { driving: true, carPos: NORTH, playerPos: NORTH, dt: 60 }, layout, PLANET_RADIUS);
    stepDelivery(
      slowDel,
      { driving: true, carPos: NORTH, playerPos: NORTH, dt: 60, freshnessDecayMultiplier: mods.freshnessDecayMultiplier },
      layout,
      PLANET_RADIUS,
    );
    expect(slowDel.current.freshness).toBeGreaterThan(baseDel.current.freshness);
  });

  it('12. cashBonus increases Cash earned from Deliveries and coins', () => {
    const basePayout = calculateDeliveryPayout(1000, 1.0, 0);
    const mods = getPerkModifiers(progWithPerk('cashBonus', 2));
    const bonusPayout = calculateDeliveryPayout(1000, 1.0, 0, { cashMultiplier: mods.cashMultiplier });
    expect(bonusPayout.cash).toBeGreaterThan(basePayout.cash);

    const coinProg = progWithPerk('cashBonus', 2);
    coinProg.coins.push({ id: 1, pos: NORTH, value: 10 });
    const coinRes = collectCoins(coinProg, NORTH, PLANET_RADIUS);
    expect(coinRes.cashEarned).toBeGreaterThan(10);
  });
});

describe('Coin drops and Driver Level HUD', () => {
  it('drops coins occasionally from killed Zombies and collects them when passed over', () => {
    const prog = createProgressionState(5);
    let drops = 0;
    for (let i = 0; i < 40; i++) {
      const pos = moveOnSphere(NORTH, { x: 0, y: 0, z: i * 0.05 }, PLANET_RADIUS);
      const coin = maybeDropCoin(prog, { type: 'walker', pos });
      if (coin) drops += 1;
    }
    expect(drops).toBeGreaterThan(0);
    expect(drops).toBeLessThan(40);
    expect(prog.coins).toHaveLength(drops);

    const result = collectCoins(prog, NORTH, PLANET_RADIUS);
    expect(result.collected.length).toBeGreaterThan(0);
    expect(result.cashEarned).toBeGreaterThan(0);
    expect(prog.coinsCollected).toBe(result.collected.length);
  });

  it('formats the Driver Level HUD bar with level, xp fraction, and text', () => {
    const prog = createProgressionState(1);
    addXp(prog, 45);
    const hud = formatLevelHud(prog);
    expect(hud.level).toBe(1);
    expect(hud.xp).toBe(45);
    expect(hud.xpToNext).toBe(100);
    expect(hud.fraction).toBeCloseTo(0.45, 5);
    expect(hud.label).toBe('LVL 1');
    expect(hud.text).toBe('45 / 100 XP');
  });

  it('uses Glossary terminology (Cash / health, never coin/coins or HP) in all Perk copy', () => {
    for (const perk of PERKS) {
      expect(perk.description).not.toMatch(/\b(coins?|HP)\b/i);
      if (typeof perk.rankDescription === 'function') {
        for (let r = 1; r <= perk.maxLevel; r++) {
          expect(perk.rankDescription(r)).not.toMatch(/\b(coins?|HP)\b/i);
        }
      }
    }
  });
});
