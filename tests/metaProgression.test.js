import { describe, it, expect } from 'vitest';
import {
  META_STORAGE_KEY,
  PASSIVE_UPGRADES,
  PASSIVE_UPGRADE_MAX_RANK,
  PASSIVE_UPGRADE_COSTS,
  createMetaState,
  getPassiveUpgradeOffers,
  buyPassiveUpgrade,
  getPassiveModifiers,
  loadMetaState,
  earnStars,
  recordRunCareer,
  formatCareerLine,
  buildRunSummary,
  formatCauseOfDeath,
} from '../src/game/metaProgression.js';
import { createMenuState, endRun, openSpendStars, closeSpendStars, driveAgain } from '../src/ui/menus.js';
import { createProgressionState, addXp, maybeDropCoin } from '../src/game/progression.js';
import { stepPlayerHearts } from '../src/game/survival.js';
import { createPlayerOnSphere } from '../src/game/player.js';

describe('Passive Upgrades catalog and purchasing', () => {
  it('defines 8 Passive Upgrades with 5 ranks each at 5, 10, 15, 20, and 25 Stars', () => {
    expect(PASSIVE_UPGRADES).toHaveLength(8);
    expect(PASSIVE_UPGRADE_MAX_RANK).toBe(5);
    expect(PASSIVE_UPGRADE_COSTS).toEqual([5, 10, 15, 20, 25]);
    const ids = PASSIVE_UPGRADES.map((u) => u.id);
    expect(ids).toEqual([
      'startingCash',
      'carHealth',
      'deliveryPay',
      'freshnessDecay',
      'gunDamage',
      'xpGain',
      'zombieCoinDrops',
      'perkChoice',
    ]);
    const cashDrops = PASSIVE_UPGRADES.find((u) => u.id === 'zombieCoinDrops');
    expect(cashDrops.name).toBe('Zombie Cash Drops');
    expect(cashDrops.description).toBe('+20% Zombie Cash drop rate & value per rank');
  });

  it('allows buying only affordable ranks and deducts Stars across all 5 ranks', () => {
    const meta = createMetaState();
    meta.stars = 4;
    expect(buyPassiveUpgrade(meta, 'startingCash')).toEqual({
      bought: false,
      reason: 'unaffordable',
    });
    expect(meta.stars).toBe(4);
    expect(meta.upgrades.startingCash).toBe(0);

    // Total cost for 5 ranks: 5 + 10 + 15 + 20 + 25 = 75 Stars.
    meta.stars = 75;
    for (let rank = 1; rank <= 5; rank++) {
      const res = buyPassiveUpgrade(meta, 'startingCash');
      expect(res.bought).toBe(true);
      expect(res.newRank).toBe(rank);
      expect(res.cost).toBe(PASSIVE_UPGRADE_COSTS[rank - 1]);
    }
    expect(meta.stars).toBe(0);
    expect(meta.upgrades.startingCash).toBe(5);

    meta.stars = 100;
    expect(buyPassiveUpgrade(meta, 'startingCash')).toEqual({
      bought: false,
      reason: 'maxed',
    });
    expect(meta.stars).toBe(100);
  });

  it('reports affordability and maxed state in getPassiveUpgradeOffers', () => {
    const meta = createMetaState();
    meta.stars = 5;
    const offers = getPassiveUpgradeOffers(meta);
    expect(offers).toHaveLength(8);
    expect(offers[0].affordable).toBe(true);
    expect(offers[0].cost).toBe(5);
    expect(offers[0].rank).toBe(0);
    expect(offers[0].maxed).toBe(false);

    buyPassiveUpgrade(meta, offers[0].id);
    const after = getPassiveUpgradeOffers(meta);
    expect(after[0].rank).toBe(1);
    expect(after[0].cost).toBe(10);
    expect(after[0].affordable).toBe(false);
  });

  it('applies distinct gameplay modifiers for all 8 Passive Upgrades', () => {
    const base = getPassiveModifiers(createMetaState());
    expect(base.startingCash).toBe(0);
    expect(base.carHealthMultiplier).toBe(1);
    expect(base.deliveryPayMultiplier).toBe(1);
    expect(base.freshnessDecayMultiplier).toBe(1);
    expect(base.gunDamageMultiplier).toBe(1);
    expect(base.xpMultiplier).toBe(1);
    expect(base.coinDropChanceMultiplier).toBe(1);
    expect(base.coinValueMultiplier).toBe(1);
    expect(base.perkOfferCount).toBe(3);

    const meta = createMetaState();
    meta.upgrades.startingCash = 2;
    meta.upgrades.carHealth = 3;
    meta.upgrades.deliveryPay = 2;
    meta.upgrades.freshnessDecay = 3;
    meta.upgrades.gunDamage = 4;
    meta.upgrades.xpGain = 2;
    meta.upgrades.zombieCoinDrops = 3;
    meta.upgrades.perkChoice = 4;

    const mid = getPassiveModifiers(meta);
    expect(mid.startingCash).toBeGreaterThan(0);
    expect(mid.carHealthMultiplier).toBeGreaterThan(1);
    expect(mid.deliveryPayMultiplier).toBeGreaterThan(1);
    expect(mid.freshnessDecayMultiplier).toBeLessThan(1);
    expect(mid.gunDamageMultiplier).toBeGreaterThan(1);
    expect(mid.xpMultiplier).toBeGreaterThan(1);
    expect(mid.coinDropChanceMultiplier).toBeGreaterThan(1);
    expect(mid.coinValueMultiplier).toBeGreaterThan(1);
    // Fourth Perk choice unlocks only at the top rank (5).
    expect(mid.perkOfferCount).toBe(3);

    meta.upgrades.perkChoice = 5;
    expect(getPassiveModifiers(meta).perkOfferCount).toBe(4);
  });
});

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Stars, Passive Upgrades, and career persistence', () => {
  it('saves Stars and Passive Upgrades immediately and restores them after reload', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    earnStars(meta, 12, storage);
    expect(meta.stars).toBe(12);

    const bought = buyPassiveUpgrade(meta, 'gunDamage', storage);
    expect(bought.bought).toBe(true);
    expect(meta.stars).toBe(7);

    const reloaded = loadMetaState(storage);
    expect(reloaded.stars).toBe(7);
    expect(reloaded.upgrades.gunDamage).toBe(1);
    expect(reloaded.upgrades.startingCash).toBe(0);
  });

  it('tracks career totals (total Deliveries, best Run time, Zombies destroyed) and formats one career line', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    recordRunCareer(meta, { deliveriesCompleted: 3, runTime: 125, zombiesDestroyed: 42 }, storage);
    recordRunCareer(meta, { deliveriesCompleted: 2, runTime: 90, zombiesDestroyed: 18 }, storage);

    const reloaded = loadMetaState(storage);
    expect(reloaded.career).toMatchObject({
      totalDeliveries: 5,
      bestRunTime: 125,
      totalZombiesDestroyed: 60,
    });
    const line = formatCareerLine(reloaded);
    expect(line).toContain('5');
    expect(line).toContain('2:05');
    expect(line).toContain('60');
  });

  it('falls back cleanly on corrupted storage data', () => {
    const storage = makeMemoryStorage();
    storage.setItem(META_STORAGE_KEY, '{not-json');
    const loaded = loadMetaState(storage);
    expect(loaded).toEqual(createMetaState());
  });
});

describe('End-of-Run summary and Spend Stars navigation', () => {
  it('builds a summary with all seven required items', () => {
    const summary = buildRunSummary({
      deliveriesCompleted: 4,
      distanceDriven: 3250,
      zombiesDestroyed: 31,
      cashEarned: 420,
      driverLevel: 5,
      starsEarned: 11,
      causeOfDeath: 'runner',
    });
    expect(summary.items).toHaveLength(7);
    const keys = summary.items.map((item) => item.key);
    expect(keys).toEqual([
      'deliveriesCompleted',
      'distanceDriven',
      'zombiesDestroyed',
      'cashEarned',
      'driverLevel',
      'starsEarned',
      'causeOfDeath',
    ]);
    expect(summary.items.find((i) => i.key === 'distanceDriven').value).toBe('3.25 km');
    expect(summary.items.find((i) => i.key === 'cashEarned').value).toBe('$420');
    expect(summary.items.find((i) => i.key === 'starsEarned').value).toBe('★ 11');
    expect(summary.items.find((i) => i.key === 'causeOfDeath').value).toBe(formatCauseOfDeath('runner'));
  });

  it('transitions from runOver to spendStars and back or straight to Drive Again', () => {
    const over = endRun(createMenuState());
    const spend = openSpendStars(over);
    expect(spend.screen).toBe('spendStars');
    expect(spend.returnTo).toBe('runOver');
    expect(closeSpendStars(spend)).toEqual({ screen: 'runOver' });
    expect(driveAgain(spend)).toEqual({ screen: 'playing' });
  });
});

describe('Passive Upgrade integration seams', () => {
  it('offers 4 Perks on Driver Level up when perkOfferCount is 4', () => {
    const prog = createProgressionState(7, { perkOfferCount: 4 });
    const res = addXp(prog, 100);
    expect(res.leveledUp).toBe(true);
    expect(res.offer).toHaveLength(4);
  });

  it('scales Zombie coin drop value when valueMultiplier is passed to maybeDropCoin', () => {
    const prog = createProgressionState(1);
    const brute = { type: 'brute', pos: { x: 0, y: 1, z: 0 } };
    const coin = maybeDropCoin(prog, brute, { dropChanceMultiplier: 1, valueMultiplier: 2 });
    expect(coin).not.toBeNull();
    expect(coin.value).toBe(20);
  });

  it('reports attackerType when a Zombie kills the player On foot', () => {
    const player = createPlayerOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    player.hearts = 1;
    const res = stepPlayerHearts(
      player,
      [{ type: 'runner', pos: { x: 0, y: 1, z: 0 } }],
      0.016,
      { driving: false },
    );
    expect(res.died).toBe(true);
    expect(res.attackerType).toBe('runner');
  });
});
