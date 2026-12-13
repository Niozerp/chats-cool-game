import { describe, expect, it } from 'vitest';
import {
  CAREER_MILESTONES,
  formatMilestoneProgress,
  formatMilestoneReward,
  getMilestoneById,
  getMilestoneStatuses,
} from '../src/game/milestones.js';
import {
  META_STORAGE_KEY,
  PASSIVE_UPGRADES,
  buyPassiveUpgrade,
  createMetaState,
  earnStars,
  evaluateAndClaimMilestones,
  getTotalSpentUpgradeStars,
  loadMetaState,
  recordRunCareer,
  refundPassiveUpgrade,
  refundPassiveUpgrades,
} from '../src/game/metaProgression.js';
import { getGarageOffers, getUnlockedCarArchetypes } from '../src/game/garage.js';
import { createProgressionState, getUnlockedBehaviorPerks, rollPerkOffer } from '../src/game/progression.js';
import { buildRunSummary } from '../src/game/metaProgression.js';
import { createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { play } from '../src/ui/menus.js';
import { installDebugBridge } from '../src/game/debugBridge.js';
import { createModals } from '../src/ui/modals.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Career Milestones catalog, auto-claim idempotency, and unlock propagation (ticket #126)', () => {
  it('defines all 8 career Milestones with exact spec thresholds, Star rewards, and Car/Perk unlocks', () => {
    expect(CAREER_MILESTONES).toHaveLength(8);
    expect(CAREER_MILESTONES.map((m) => m.id)).toEqual([
      'firstRoute',
      'heavyDuty',
      'hotHands',
      'bigGameDriver',
      'shiftVeteran',
      'overtimeLegend',
      'crowdControl',
      'planetHopper',
    ]);

    expect(getMilestoneById('firstRoute')).toMatchObject({
      name: 'First Route',
      statKey: 'totalDeliveries',
      target: 3,
      stars: 5,
      unlockCar: null,
      unlockPerk: null,
    });
    expect(getMilestoneById('heavyDuty')).toMatchObject({
      name: 'Heavy Duty',
      statKey: 'totalDeliveries',
      target: 10,
      stars: 10,
      unlockCar: 'ram',
      unlockPerk: null,
    });
    expect(getMilestoneById('hotHands')).toMatchObject({
      name: 'Hot Hands',
      statKey: 'bestHotStreak',
      target: 5,
      stars: 10,
      unlockCar: null,
      unlockPerk: 'pitCrew',
    });
    expect(getMilestoneById('bigGameDriver')).toMatchObject({
      name: 'Big Game Driver',
      statKey: 'bossesDefeated',
      target: 1,
      stars: 15,
      unlockCar: null,
      unlockPerk: 'chainPop',
    });
    expect(getMilestoneById('shiftVeteran')).toMatchObject({
      name: 'Shift Veteran',
      statKey: 'shiftsCompleted',
      target: 1,
      stars: 15,
      unlockCar: 'turbo',
      unlockPerk: null,
    });
    expect(getMilestoneById('overtimeLegend')).toMatchObject({
      name: 'Overtime Legend',
      statKey: 'bestOvertimeTime',
      target: 300,
      stars: 25,
      unlockCar: null,
      unlockPerk: null,
    });
    expect(getMilestoneById('crowdControl')).toMatchObject({
      name: 'Crowd Control',
      statKey: 'totalZombiesDestroyed',
      target: 500,
      stars: 10,
      unlockCar: null,
      unlockPerk: null,
    });
    expect(getMilestoneById('planetHopper')).toMatchObject({
      name: 'Planet Hopper',
      statKey: 'totalDistanceDriven',
      target: 25000,
      stars: 10,
      unlockCar: null,
      unlockPerk: null,
    });
  });

  it('auto-claims newly reached Milestones exactly once, credits one-time Stars, and persists to orbit_eats_meta_v2', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();

    // Just below thresholds -> nothing claims.
    recordRunCareer(
      meta,
      {
        deliveriesCompleted: 2,
        bestHotStreak: 4,
        bossesDefeated: 0,
        shiftsCompleted: 0,
        overtimeTime: 299,
        zombiesDestroyed: 499,
        distanceDriven: 24999,
      },
      storage,
    );
    const none = evaluateAndClaimMilestones(meta, storage);
    expect(none.newlyClaimed).toEqual([]);
    expect(none.starsAwarded).toBe(0);
    expect(meta.stars).toBe(0);
    expect(meta.milestones.claimed).toEqual([]);

    // Cross First Route (3 deliveries), Hot Hands (5x streak), and Planet Hopper (25 km).
    recordRunCareer(
      meta,
      {
        deliveriesCompleted: 1,
        bestHotStreak: 5,
        distanceDriven: 1,
      },
      storage,
    );
    const firstPass = evaluateAndClaimMilestones(meta, storage);
    expect(firstPass.newlyClaimed.map((m) => m.id)).toEqual([
      'firstRoute',
      'hotHands',
      'planetHopper',
    ]);
    expect(firstPass.starsAwarded).toBe(25); // 5 + 10 + 10
    expect(meta.stars).toBe(25);
    expect(meta.milestones.claimed).toEqual(['firstRoute', 'hotHands', 'planetHopper']);
    expect(meta.milestones.unlockedPerks).toEqual(['pitCrew']);

    // Re-evaluating is strictly idempotent: no duplicate Stars or duplicate IDs.
    const repeat = evaluateAndClaimMilestones(meta, storage);
    expect(repeat.newlyClaimed).toEqual([]);
    expect(repeat.starsAwarded).toBe(0);
    expect(meta.stars).toBe(25);
    expect(meta.milestones.claimed).toEqual(['firstRoute', 'hotHands', 'planetHopper']);

    // Persisted immediately under orbit_eats_meta_v2.
    const persisted = JSON.parse(storage.getItem(META_STORAGE_KEY));
    expect(persisted.stars).toBe(25);
    expect(persisted.milestones.claimed).toEqual(['firstRoute', 'hotHands', 'planetHopper']);
    expect(persisted.milestones.unlockedPerks).toEqual(['pitCrew']);

    // Complete the remaining 5 Milestones.
    recordRunCareer(
      meta,
      {
        deliveriesCompleted: 7,
        bossesDefeated: 1,
        shiftsCompleted: 1,
        overtimeTime: 300,
        zombiesDestroyed: 1,
      },
      storage,
    );
    const secondPass = evaluateAndClaimMilestones(meta, storage);
    expect(secondPass.newlyClaimed.map((m) => m.id)).toEqual([
      'heavyDuty',
      'bigGameDriver',
      'shiftVeteran',
      'overtimeLegend',
      'crowdControl',
    ]);
    // 10 + 15 + 15 + 25 + 10 = 75 -> total 100 Stars across all 8 Milestones.
    expect(secondPass.starsAwarded).toBe(75);
    expect(meta.stars).toBe(100);
    expect(meta.milestones.claimed).toHaveLength(8);
    expect(meta.milestones.unlockedCars).toEqual(['ram', 'turbo']);
    expect(meta.milestones.unlockedPerks).toEqual(['pitCrew', 'chainPop']);

    // Reloading preserves all 8 claims, unlocks, and Stars.
    const reloaded = loadMetaState(storage);
    expect(reloaded.stars).toBe(100);
    expect(reloaded.milestones.claimed).toHaveLength(8);
    expect(reloaded.milestones.unlockedCars).toEqual(['ram', 'turbo']);
    expect(reloaded.milestones.unlockedPerks).toEqual(['pitCrew', 'chainPop']);
  });

  it('propagates Milestone unlocks automatically to Garage Cars (#122) and Behavior Perks (#124)', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();

    // Fresh meta: specialty Cars and Milestone Behavior Perks are locked.
    expect(getUnlockedCarArchetypes(meta)).toEqual(['fast', 'heavy', 'drifty']);
    expect(getUnlockedBehaviorPerks(meta)).toEqual([
      'driftShockwave',
      'bumperBounty',
      'roofTurret',
      'quickDash',
    ]);

    // Claim Heavy Duty, Shift Veteran, Hot Hands, and Big Game Driver.
    recordRunCareer(
      meta,
      {
        deliveriesCompleted: 10,
        bestHotStreak: 5,
        bossesDefeated: 1,
        shiftsCompleted: 1,
      },
      storage,
    );
    evaluateAndClaimMilestones(meta, storage);

    const unlockedCars = getUnlockedCarArchetypes(meta);
    expect(unlockedCars).toContain('ram');
    expect(unlockedCars).toContain('turbo');

    const garageOffers = getGarageOffers(null, 5000, { metaState: meta });
    expect(garageOffers.find((o) => o.archetype === 'ram').locked).toBe(false);
    expect(garageOffers.find((o) => o.archetype === 'turbo').locked).toBe(false);

    const unlockedPerks = getUnlockedBehaviorPerks(meta);
    expect(unlockedPerks).toContain('pitCrew');
    expect(unlockedPerks).toContain('chainPop');

    // Roll offers with every other Perk maxed -> pitCrew and chainPop must appear.
    const prog = createProgressionState(42, { metaState: meta });
    for (const id of [
      'gunDamage', 'fireRate', 'extraProjectile', 'piercing', 'shotRange',
      'carSpeed', 'carHealth', 'extraHeart', 'onFootSpeed', 'pickupRadius',
      'slowerFreshnessDecay', 'cashBonus', 'driftShockwave', 'bumperBounty',
      'roofTurret', 'quickDash',
    ]) {
      prog.perks[id] = 5;
    }
    const offer = rollPerkOffer(prog, 3, { metaState: meta });
    expect(offer.map((o) => o.id).sort()).toEqual(['chainPop', 'pitCrew']);
  });

  it('formats live Milestone statuses, progress strings, and reward badges cleanly', () => {
    const meta = createMetaState();
    meta.career.totalDeliveries = 4;
    meta.career.bestHotStreak = 3;
    meta.career.bestOvertimeTime = 200;
    meta.career.totalDistanceDriven = 12400;
    meta.milestones.claimed.push('firstRoute');

    const statuses = getMilestoneStatuses(meta);
    expect(statuses).toHaveLength(8);
    const first = statuses.find((s) => s.id === 'firstRoute');
    expect(first.claimed).toBe(true);
    expect(first.progress).toBe(1);
    expect(first.progressText).toBe('3 / 3');
    expect(first.rewardText).toBe('+5 ★');

    const heavy = statuses.find((s) => s.id === 'heavyDuty');
    expect(heavy.claimed).toBe(false);
    expect(heavy.progress).toBeCloseTo(0.4, 5);
    expect(heavy.progressText).toBe('4 / 10');
    expect(heavy.rewardText).toContain('Ram Truck');
    expect(heavy.rewardText).toContain('+10 ★');

    const hot = statuses.find((s) => s.id === 'hotHands');
    expect(formatMilestoneProgress(getMilestoneById('hotHands'), 3)).toBe('3x / 5x');
    expect(hot.progressText).toBe('3x / 5x');
    expect(formatMilestoneReward(getMilestoneById('hotHands'))).toContain('Pit Crew');

    const ot = statuses.find((s) => s.id === 'overtimeLegend');
    expect(ot.progressText).toBe('3:20 / 5:00');

    const hopper = statuses.find((s) => s.id === 'planetHopper');
    expect(hopper.progressText).toBe('12.4 / 25 km');
  });
});

describe('Free 100% Passive Upgrade Refund (ticket #126)', () => {
  it('computes exact cumulative spent Stars across [5, 10, 15, 20, 25] ranks up to 600 Stars and refunds 100%', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    expect(getTotalSpentUpgradeStars(meta)).toBe(0);

    // Zero-spent refund is a clean no-op.
    const noop = refundPassiveUpgrades(meta, storage);
    expect(noop).toEqual({ refunded: 0, stars: 0, upgradesReset: 0 });
    expect(storage.getItem(META_STORAGE_KEY)).toBeNull();

    // Max out all 8 Passive Upgrades: 8 * (5+10+15+20+25) = 600 Stars.
    earnStars(meta, 625, storage);
    for (const u of PASSIVE_UPGRADES) {
      for (let r = 0; r < 5; r++) {
        expect(buyPassiveUpgrade(meta, u.id, storage).bought).toBe(true);
      }
    }
    expect(meta.stars).toBe(25);
    expect(getTotalSpentUpgradeStars(meta)).toBe(600);

    // Seed career & milestones to confirm Refund All never touches them.
    recordRunCareer(meta, { deliveriesCompleted: 10 }, storage);
    evaluateAndClaimMilestones(meta, storage);
    const starsBefore = meta.stars; // 25 + 5 + 10 = 40
    expect(starsBefore).toBe(40);

    const res = refundPassiveUpgrades(meta, storage);
    expect(res).toEqual({ refunded: 600, stars: 640, upgradesReset: 8 });
    expect(meta.stars).toBe(640);
    expect(getTotalSpentUpgradeStars(meta)).toBe(0);
    for (const u of PASSIVE_UPGRADES) {
      expect(meta.upgrades[u.id]).toBe(0);
    }

    // Career & Milestones remain intact and refund persists immediately to orbit_eats_meta_v2.
    const reloaded = loadMetaState(storage);
    expect(reloaded.stars).toBe(640);
    expect(reloaded.career.totalDeliveries).toBe(10);
    expect(reloaded.milestones.claimed).toEqual(['firstRoute', 'heavyDuty']);
    expect(reloaded.milestones.unlockedCars).toEqual(['ram']);
  });

  it('supports single-upgrade 100% refund and partial-rank Refund All', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    earnStars(meta, 100, storage);
    // gunDamage rank 3 = 5 + 10 + 15 = 30 Stars; carHealth rank 2 = 5 + 10 = 15 Stars.
    buyPassiveUpgrade(meta, 'gunDamage', storage);
    buyPassiveUpgrade(meta, 'gunDamage', storage);
    buyPassiveUpgrade(meta, 'gunDamage', storage);
    buyPassiveUpgrade(meta, 'carHealth', storage);
    buyPassiveUpgrade(meta, 'carHealth', storage);
    expect(meta.stars).toBe(55);
    expect(getTotalSpentUpgradeStars(meta)).toBe(45);

    const single = refundPassiveUpgrade(meta, 'gunDamage', storage);
    expect(single).toEqual({ refunded: 30, upgradeId: 'gunDamage', stars: 85 });
    expect(meta.upgrades.gunDamage).toBe(0);
    expect(meta.upgrades.carHealth).toBe(2);
    expect(getTotalSpentUpgradeStars(meta)).toBe(15);

    const rest = refundPassiveUpgrades(meta, storage);
    expect(rest).toEqual({ refunded: 15, stars: 100, upgradesReset: 1 });
    expect(loadMetaState(storage).stars).toBe(100);
  });
});

describe('Simulation Run completion banking, auto-claim receipt callout, and refund action (ticket #126)', () => {
  it('banks distance, streak, bosses, shift, and overtime on Run finish, auto-claims Milestones, and includes receipt callouts', async () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    const state = createRunState({ seed: 12601, metaState: meta });
    const events = [];
    const feedback = createFeedbackRouter([
      {
        onUiRefresh(payload) {
          events.push(payload);
        },
      },
    ]);
    const sim = createSimulation({ state, feedback, storage });
    sim.applyPlanet();
    state.menu = play(state.menu);
    state.driving = true;

    // Drive a bit through stepSimulation to verify real distance accumulation.
    const cmd = {
      drive: { throttle: 1, steer: 0, handbrake: false },
      walk: { x: 0, z: 0 },
      action: false,
      jump: false,
      fire: false,
    };
    for (let i = 0; i < 60; i++) {
      sim.stepSimulation(cmd, 1 / 60, {
        activeBackend: 'desktop',
        clearAction() {},
        clearJump() {},
      });
    }
    expect(state.runDistanceDriven).toBeGreaterThan(2);

    // Set Run stats crossing Heavy Duty, Hot Hands, Big Game Driver, Shift Veteran, Overtime Legend.
    state.deliveryState.completedCount = 10;
    state.deliveryState.stars = 12;
    state.deliveryState.bestHotStreak = 5;
    state.runEvents.boss.defeatedCount = 1;
    state.runEvents.shiftComplete.triggered = true;
    state.runEvents.overtime.elapsed = 305;
    state.zombieSwarm.killedCount = 500;
    state.runDistanceDriven += 25000;

    // Finish Run via abandonCurrentRun (works for victory or loss/abandon).
    sim.abandonCurrentRun();

    // All 8 Milestones auto-claimed once -> +100 Milestone Stars banked into meta.stars!
    expect(state.metaState.stars).toBe(100);
    expect(state.metaState.milestones.claimed).toHaveLength(8);
    expect(state.metaState.milestones.unlockedCars).toEqual(['ram', 'turbo']);
    expect(state.metaState.milestones.unlockedPerks).toEqual(['pitCrew', 'chainPop']);
    expect(state.metaState.career.totalDistanceDriven).toBeGreaterThan(25002);
    expect(state.metaState.career.bestHotStreak).toBe(5);
    expect(state.metaState.career.bossesDefeated).toBe(1);
    expect(state.metaState.career.shiftsCompleted).toBe(1);
    expect(state.metaState.career.bestOvertimeTime).toBe(305);

    // Run Summary includes newlyUnlockedMilestones callouts & milestoneStarsEarned.
    expect(state.lastRunSummary.newlyUnlockedMilestones).toHaveLength(8);
    expect(state.lastRunSummary.milestoneStarsEarned).toBe(100);
    expect(state.lastRunSummary.starsEarned).toBe(112); // 12 Run Stars + 100 Milestone Stars
    expect(state.lastRunSummary.items).toHaveLength(7);
    const runOverEvent = events.find((e) => e.kind === 'runOver');
    expect(runOverEvent.summary.newlyUnlockedMilestones).toHaveLength(8);

    // Buy upgrades and exercise sim.refundPassiveUpgradesAction().
    state.menu = { screen: 'spendStars', returnTo: 'runOver' };
    expect(sim.buyPassiveUpgradeAction('gunDamage').bought).toBe(true);
    expect(sim.buyPassiveUpgradeAction('carHealth').bought).toBe(true);
    expect(state.metaState.stars).toBe(90);
    const refundRes = sim.refundPassiveUpgradesAction();
    expect(refundRes).toEqual({ refunded: 10, stars: 100, upgradesReset: 2 });
    expect(state.metaState.stars).toBe(100);

    // Subsequent Run immediately sees unlocked Cars and Behavior Perks.
    await sim.startFreshRun(play);
    expect(state.progression.unlockedPerks).toContain('pitCrew');
    expect(state.progression.unlockedPerks).toContain('chainPop');
  });

  it('keeps buildRunSummary base 7 items intact and attaches newlyUnlockedMilestones cleanly', () => {
    const summary = buildRunSummary({
      deliveriesCompleted: 3,
      starsEarned: 8,
      milestoneStarsEarned: 5,
      newlyUnlockedMilestones: [{ id: 'firstRoute', name: 'First Route', stars: 5, rewardText: '+5 ★' }],
    });
    expect(summary.items).toHaveLength(7);
    expect(summary.milestoneStarsEarned).toBe(5);
    expect(summary.newlyUnlockedMilestones).toHaveLength(1);
    expect(summary.newlyUnlockedMilestones[0].id).toBe('firstRoute');
  });
});

function createFakeEl(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName: 'DIV',
    type: '',
    hidden: false,
    disabled: false,
    textContent: '',
    className: '',
    value: '',
    dataset: {},
    style: {},
    children: [],
    blurred: 0,
    classList: {
      add(...ks) {
        for (const k of ks) classes.add(k);
      },
      remove(...ks) {
        for (const k of ks) classes.delete(k);
      },
      toggle(k, force) {
        if (force === undefined) {
          if (classes.has(k)) classes.delete(k);
          else classes.add(k);
        } else if (force) classes.add(k);
        else classes.delete(k);
      },
      contains(k) {
        return classes.has(k);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    appendChild(child) {
      el.children.push(child);
      return child;
    },
    blur() {
      el.blurred += 1;
    },
    addEventListener(type, fn) {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    click() {
      if (el.disabled) return;
      for (const fn of listeners.get('click') ?? []) fn({ preventDefault() {}, currentTarget: el });
    },
  };
  Object.defineProperty(el, 'innerHTML', {
    get() {
      return '';
    },
    set(v) {
      if (v === '') el.children.length = 0;
    },
  });
  return el;
}

function collectText(node) {
  if (!node) return '';
  let out = node.textContent || '';
  for (const child of node.children ?? []) {
    out += ' ' + collectText(child);
  }
  return out.trim();
}

describe('2-tab Spend Stars hub & Run Over Milestone callout (fake DOM, ticket #126)', () => {
  it('renders Passive Upgrades + Refund All on Tab 1, switches to Milestones on Tab 2, and renders Run Over callouts', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    earnStars(meta, 50, storage);
    buyPassiveUpgrade(meta, 'gunDamage', storage); // 5
    buyPassiveUpgrade(meta, 'gunDamage', storage); // 10 -> 15 spent, 35 left
    recordRunCareer(meta, { deliveriesCompleted: 10, bestHotStreak: 3, totalDistanceDriven: 0, distanceDriven: 12400 }, storage);
    const claimRes = evaluateAndClaimMilestones(meta, storage);
    // Claimed firstRoute (+5) and heavyDuty (+10, Ram Truck) -> 35 + 15 = 50 Stars.
    expect(claimRes.newlyClaimed.map((m) => m.id)).toEqual(['firstRoute', 'heavyDuty']);

    const els = new Map();
    for (const id of [
      'spend-stars-screen',
      'spend-stars-balance',
      'spend-stars-career',
      'spend-stars-tab-upgrades',
      'spend-stars-tab-milestones',
      'spend-stars-panel-upgrades',
      'spend-stars-panel-milestones',
      'spend-stars-choices',
      'spend-stars-refund',
      'spend-stars-milestones-summary',
      'spend-stars-milestones-list',
      'run-over-screen',
      'run-over-title',
      'run-over-list',
      'run-over-milestones',
    ]) {
      els.set(id, createFakeEl(id));
    }
    const fakeDoc = {
      body: { dataset: {} },
      getElementById: (id) => els.get(id) ?? null,
      querySelectorAll: () => [],
      createElement: (tag) => {
        const node = createFakeEl();
        node.tagName = String(tag || 'div').toUpperCase();
        return node;
      },
    };
    const fakeWin = { addEventListener() {} };
    const state = createRunState({ seed: 12602, metaState: meta });
    state.menu = { screen: 'spendStars', returnTo: 'title' };
    const feedback = createFeedbackRouter([
      {
        onUiRefresh({ kind, summary }) {
          if (kind === 'spendStars') modals.renderSpendStarsScreen();
          if (kind === 'runOver') modals.renderRunOverSummary(summary);
        },
      },
    ]);
    const sim = createSimulation({ state, feedback, storage });
    const modals = createModals({
      state,
      getActions: () => sim,
      getActiveBackend: () => 'desktop',
      sfx: { applySettings() {}, setMuted() {} },
      onPwaReload: () => {},
      storage,
      doc: fakeDoc,
      win: fakeWin,
    });

    modals.renderMenu();
    modals.renderSpendStarsScreen();

    // Default Tab 1: Passive Upgrades visible, Milestones hidden.
    expect(els.get('spend-stars-panel-upgrades').hidden).toBe(false);
    expect(els.get('spend-stars-panel-milestones').hidden).toBe(true);
    expect(els.get('spend-stars-tab-upgrades').getAttribute('aria-selected')).toBe('true');
    expect(els.get('spend-stars-tab-milestones').getAttribute('aria-selected')).toBe('false');
    expect(els.get('spend-stars-choices').children).toHaveLength(8);
    expect(els.get('spend-stars-balance').textContent).toBe('★ 50');

    // Refund All button shows +15 ★ and refunds 100% on click, blurring focus.
    const refundBtn = els.get('spend-stars-refund');
    expect(refundBtn.disabled).toBe(false);
    expect(refundBtn.textContent).toContain('+15 ★');
    refundBtn.click();
    expect(refundBtn.blurred).toBeGreaterThanOrEqual(1);
    expect(state.metaState.stars).toBe(65);
    expect(els.get('spend-stars-balance').textContent).toBe('★ 65');
    expect(refundBtn.disabled).toBe(true);

    // Switch to Tab 2: Milestones.
    const tabMilestones = els.get('spend-stars-tab-milestones');
    tabMilestones.click();
    expect(tabMilestones.blurred).toBeGreaterThanOrEqual(1);
    expect(els.get('spend-stars-panel-upgrades').hidden).toBe(true);
    expect(els.get('spend-stars-panel-milestones').hidden).toBe(false);
    expect(tabMilestones.getAttribute('aria-selected')).toBe('true');
    expect(els.get('spend-stars-milestones-summary').textContent).toContain('2 / 8');
    const list = els.get('spend-stars-milestones-list');
    expect(list.children).toHaveLength(8);
    const heavyCard = list.children.find((c) => c.dataset.milestoneId === 'heavyDuty');
    expect(heavyCard.classList.contains('is-claimed')).toBe(true);
    expect(collectText(heavyCard)).toContain('Ram Truck');
    expect(collectText(heavyCard)).toContain('Claimed');
    const hopperCard = list.children.find((c) => c.dataset.milestoneId === 'planetHopper');
    expect(hopperCard.classList.contains('is-claimed')).toBe(false);
    expect(collectText(hopperCard)).toContain('12.4 / 25 km');

    // Switch back to Tab 1.
    els.get('spend-stars-tab-upgrades').click();
    expect(els.get('spend-stars-panel-upgrades').hidden).toBe(false);
    expect(els.get('spend-stars-panel-milestones').hidden).toBe(true);

    // Run Over Milestone receipt callout renders unlocked Milestones and hides when empty.
    modals.renderRunOverSummary(
      buildRunSummary({
        deliveriesCompleted: 10,
        starsEarned: 25,
        milestoneStarsEarned: 15,
        newlyUnlockedMilestones: claimRes.newlyClaimed,
      }),
    );
    const calloutBox = els.get('run-over-milestones');
    expect(calloutBox.hidden).toBe(false);
    expect(collectText(calloutBox)).toContain('Heavy Duty');
    expect(collectText(calloutBox)).toContain('Ram Truck');

    modals.renderRunOverSummary(buildRunSummary({ deliveriesCompleted: 1, starsEarned: 1 }));
    expect(calloutBox.hidden).toBe(true);

    // Verify index.html markup & main.js line budget (< 400 lines).
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(html).toContain('id="spend-stars-tab-upgrades"');
    expect(html).toContain('id="spend-stars-tab-milestones"');
    expect(html).toContain('id="spend-stars-refund"');
    expect(html).toContain('id="spend-stars-milestones-list"');
    expect(html).toContain('id="run-over-milestones"');
    const mainLines = readFileSync(resolve('src/main.js'), 'utf8').split('\n').length;
    expect(mainLines).toBeLessThan(400);
  });

  it('claims Shift Veteran when a Shift Complete Run finishes and exposes milestones/refund helpers on debugBridge', () => {
    const storage = makeMemoryStorage();
    const meta = createMetaState();
    const state = createRunState({ seed: 12603, metaState: meta });
    const feedback = createFeedbackRouter([]);
    const sim = createSimulation({ state, feedback, storage });
    sim.applyPlanet();
    state.menu = { screen: 'playing' };
    state.deliveryState.completedCount = 10;
    state.deliveryState.stars = 5;
    state.runEvents.shiftComplete.triggered = true;
    state.runEvents.overtime.active = true;

    sim.finalizeRunSummary('boss');
    expect(state.lastRunSummary.shiftCompleted).toBe(true);
    expect(state.metaState.milestones.claimed).toContain('shiftVeteran');
    expect(state.metaState.milestones.unlockedCars).toContain('turbo');
    expect(state.lastRunSummary.newlyUnlockedMilestones.some((m) => m.id === 'shiftVeteran')).toBe(true);

    // Debug bridge exposes Milestone statuses, unlocked Perks, and 100% Refund helper.
    const target = {};
    let activeTab = 'upgrades';
    installDebugBridge(target, {
      state,
      sim,
      inputManager: {
        desktopState: {},
        touchState: {},
        gamepadState: {},
        getActiveBackend: () => 'desktop',
        getControlsSetting: () => 'auto',
        applyControlsSetting() {},
        getDesktopHandle: () => ({ getHeldKeys: () => [] }),
      },
      sceneRig: {
        camera: {},
        scene: {},
        renderer: { toneMapping: 0, shadowMap: { type: 0 } },
        getHorizonDistance: () => 120,
      },
      terrainRenderer: { getChunkCount: () => 0, getActiveChunkIds: () => [] },
      worldRenderer: {
        getStreamedTownCount: () => 0,
        getStreamedFarmhouseCount: () => 0,
        getStreamedRoadCount: () => 0,
      },
      combatRenderer: { getZombieMeshCount: () => 0 },
      hud: { getLatestRadarBlips: () => [] },
      modals: {
        getSpendStarsTab: () => activeTab,
        setSpendStarsTab: (t) => { activeTab = t; },
        renderShopModal() {},
      },
    });
    expect(target.__game.milestones).toHaveLength(8);
    expect(target.__game.unlockedCars).toContain('turbo');
    expect(target.__game.unlockedPerks).toEqual([
      'driftShockwave',
      'bumperBounty',
      'roofTurret',
      'quickDash',
    ]);
    expect(target.__game.buyPassiveUpgrade('startingCash').bought).toBe(true);
    expect(target.__game.refundableStars).toBe(5);
    expect(target.__game.refundPassiveUpgrades().refunded).toBe(5);
    expect(target.__game.refundableStars).toBe(0);
    target.__game.setSpendStarsTab('milestones');
    expect(target.__game.spendStarsTab).toBe('milestones');
  });
});
