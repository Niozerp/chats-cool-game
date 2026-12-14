// Simulation & Run lifecycle orchestrator (ticket #114).
// Pure game-domain seam: zero Three.js or DOM imports. All audiovisual, camera,
// and UI side effects emit through the semantic feedback router and lifecycle hooks.
import { resolveGunAimOnSphere } from '../input/aim.js';
import {
  abandonRun,
  closeLevelUp,
  closeSettings,
  closeShop,
  closeSpendStars,
  endRun,
  leavePlay,
  openLevelUp,
  openSettings,
  openShop,
  openSpendStars,
  pause,
  resume,
  resumeRun,
} from '../ui/menus.js';
import { createBreakablesState, resolveCarBreakableCollisions } from './breakables.js';
import {
  BASE_CAR_STATS,
  ENTER_RADIUS,
  createFoundCarOnSphere,
  exitCarOnSphere,
  findNearestEnterableCar,
  getCarPassiveModifiers,
  stepCarOnSphere,
  tryEnterCarOnSphere,
} from './carModel.js';
import {
  clearCheckpoint,
  createCheckpointSnapshot,
  loadCheckpoint,
  restoreCarFromCheckpoint,
  restoreDeliveryFromCheckpoint,
  saveCheckpoint,
  shouldSaveCheckpointForDeliveryEvent,
} from './checkpoint.js';
import { clearChunkPropStream, createChunkPropStream, updateChunkPropStreamForPos } from './chunkPropStream.js';
import { createDeliveryState, stepDelivery } from './delivery.js';
import {
  createFoundGunsState,
  findNearbyFoundGun,
  resolveFoundGunAction,
  swapFoundGun,
} from './foundGuns.js';
import {
  buyGarageCar,
  getGarageOffers,
  getMechanicOffers,
  getUnlockedCarArchetypes,
  repairCar,
} from './garage.js';
import {
  carVelocityOnSphere,
  detectHitsOnSphere,
  resetGunBurst,
  stepGun,
  stepGunBurstOnSphere,
  stepProjectilesOnSphere,
  tryFireVolleyOnSphere,
} from './gun.js';
import {
  buildRunSummary,
  buyPassiveUpgrade,
  createMetaState,
  earnStars,
  evaluateAndClaimMilestones,
  getPassiveModifiers,
  recordRunCareer,
  refundPassiveUpgrades,
} from './metaProgression.js';
import { createPlanet } from './planet.js';
import { isOnRoad, sampleVerticalSurfaceHeight } from './planetGenerator.js';
import {
  HEARTS_MAX,
  resetPlayerDash,
  resetPlayerHearts,
  stepPlayerOnSphere,
  stepQuickDash,
  stepVertical,
} from './player.js';
import {
  addXp,
  applyCarHealthPerk,
  applyCarSpeedPerk,
  applyExtraHeartPerk,
  choosePerk,
  collectCoins,
  createProgressionState,
  getPerkModifiers,
  maybeDropCoin,
  rerollPerkOffer,
  xpForZombieKill,
} from './progression.js';
import {
  applyDriftShockwave,
  applyHotDeliveryPerkEffects,
  applyRoadRollerBruteKnockback,
  detectNewlyActivatedSynergies,
  evaluateSynergies,
  getBumperBountyReward,
  resolveChainPop,
  stepRoofTurret,
} from './synergies.js';
import {
  MUZZLE_HEIGHT,
  createStarterCar,
  freshSeed,
  muzzleOriginOnSphere,
} from './runState.js';
import { cancelSaveImport, confirmSaveImport } from './saveData.js';
import { cancelReset, confirmReset } from './settings.js';
import {
  applyCarGear,
  buyShopOffer,
  createShopState,
  findStoppedShop,
  getEquippedGun,
  getGearModifiers,
  getShopOffers,
  resolveGunId,
} from './shop.js';
import { greatCircleDistance, localFrame, moveOnSphere, normalize, tangentDirection } from './sphere.js';
import {
  VOLUNTARY_EXIT_HOP_SPEED,
  WRECK_HITSTOP_MS,
  findClearEjectPosition,
  querySolidObstacles,
  resolveCarObstacleCollision,
  stepCarDamage,
  stepPlayerHearts,
} from './survival.js';
import {
  CAR_COLLISION_RADIUS,
  PLAYER_COLLISION_RADIUS,
  resolveCarYardCollision,
  resolvePlayerYardCollision,
} from './yard.js';
import {
  EXPLOSIVE_BARREL_BLAST_DAMAGE,
  EXPLOSIVE_BARREL_BLAST_RADIUS,
  applyHazardCarDamage,
  applyHazardHeartHit,
  detectShotBreakableHits,
  resolveChainExplosions,
} from './hazards.js';
import {
  createRunEventsState,
  getRunEventModifiers,
  markBossSpawned,
  recordBossDefeated,
  recordOvertimeDelivery,
  restoreRunEvents,
  stepRunEvents,
} from './runEvents.js';
import {
  BOMBER_BLAST_DAMAGE,
  BOMBER_BLAST_RADIUS,
  GUN_BASE_DAMAGE,
  applyGunHitsToZombies,
  createZombieSwarm,
  hasActiveBoss,
  spawnBossZombie,
  stepZombies,
} from './zombies.js';

const FEEDBACK_EVENTS = [
  'onShot',
  'onZombieHit',
  'onZombieKilled',
  'onExplosion',
  'onBreakableSmash',
  'onCarCollision',
  'onDriftBoost',
  'onCarEnterExit',
  'onCarWreck',
  'onHeartLoss',
  'onHeartRefill',
  'onCoinPickup',
  'onDeliveryEvent',
  'onLevelUp',
  'onSynergyActivated',
  'onShopOpen',
  'onJump',
  'onLand',
  'onFoundGunSwap',
  'onScreenChange',
  'onEquippedGunChange',
  'onPurchase',
  'onDinnerRush',
  'onBossSpawn',
  'onBossDefeated',
  'onBossSlam',
  'onShiftComplete',
  'onOvertimeWave',
  'onUiRefresh',
];

/**
 * Semantic event router injected into simulation so audio, VFX, camera shake,
 * UI vignettes, and gamepad rumble subscribe independently without coupling
 * simulation to Three.js, Web Audio, or DOM modules.
 * @param {Array<Record<string, (payload: any) => void>>} [initialSubscribers]
 */
export function createFeedbackRouter(initialSubscribers = []) {
  const subscribers = new Set(initialSubscribers);

  function emit(eventName, payload) {
    for (const sub of subscribers) {
      const fn = sub?.[eventName];
      if (typeof fn === 'function') fn(payload);
    }
  }

  const router = {
    emit,
    subscribe(sub) {
      subscribers.add(sub);
      return () => subscribers.delete(sub);
    },
  };
  for (const name of FEEDBACK_EVENTS) {
    router[name] = (payload) => emit(name, payload);
  }
  return router;
}

/**
 * Create the gameplay simulation & Run lifecycle coordinator.
 * @param {{
 *   state: ReturnType<import('./runState.js').createRunState>,
 *   feedback?: ReturnType<typeof createFeedbackRouter>,
 *   onPlanetReset?: Array<(payload: { state: any, anchorPos: any, seed: number, checkpoint: any }) => void>,
 *   onScreenChange?: Array<(payload: { prev: string, next: string }) => void>,
 *   getHorizonDist?: () => number,
 *   ensureTier1BeforePlay?: () => Promise<void>,
 *   storage?: Storage | null,
 * }} options
 */
const CAR_SUBSTEP_MAX_DISP = 0.5;
const MAX_CAR_SUBSTEPS = 8;

/**
 * Resolve On-foot player collision against solid obstacles (buildings, trees,
 * rocks, chunk solid props, landmark supports, parked/wrecked cars).
 * Skips ground-level obstacles when the player is elevated on Story 2/3.
 */
export function resolvePlayerObstacleCollision(
  player,
  layout,
  planetRadius,
  extraObstacles = null,
) {
  if (!player || (!layout && !extraObstacles)) return { collided: false, kind: null };
  const queryRadius = PLAYER_COLLISION_RADIUS + 1.5;
  const nearby = querySolidObstacles(player.pos, queryRadius, layout, extraObstacles, planetRadius);
  if (nearby.length === 0) return { collided: false, kind: null };

  const playerElev = player.y ?? 0;
  let collided = false;
  let kind = null;
  for (let pass = 0; pass < 3; pass++) {
    let hitThisPass = false;
    for (let i = 0; i < nearby.length; i++) {
      const obs = nearby[i];
      if ((obs.yOffset ?? 0) < 1.0 && playerElev >= 2.2) continue;
      const minDist = PLAYER_COLLISION_RADIUS + obs.radius;
      const dist = greatCircleDistance(player.pos, obs.pos, planetRadius);
      if (dist >= minDist) continue;
      const push = minDist - dist + 1e-4;
      const inward = tangentDirection(player.pos, obs.pos);
      const normal = inward
        ? { x: -inward.x, y: -inward.y, z: -inward.z }
        : localFrame(player.pos, player.forward).forward;
      player.pos = moveOnSphere(
        player.pos,
        { x: normal.x * push, y: normal.y * push, z: normal.z * push },
        planetRadius,
      );
      collided = true;
      kind = obs.kind ?? 'prop';
      hitThisPass = true;
    }
    if (!hitThisPass) break;
  }
  return { collided, kind };
}

export function createSimulation({
  state,
  feedback = createFeedbackRouter(),
  onPlanetReset = [],
  onScreenChange = [],
  getHorizonDist = () => 220,
  ensureTier1BeforePlay = async () => {},
  storage = globalThis.localStorage,
}) {
  const planetResetListeners = new Set(onPlanetReset);
  const screenChangeListeners = new Set(onScreenChange);
  let lastMenuScreen = state.menu.screen;

  function notifyScreenChange() {
    const prev = lastMenuScreen;
    const next = state.menu.screen;
    lastMenuScreen = next;
    if (next !== 'settings') {
      if (state.resetConfirm.pending) cancelReset(state.resetConfirm);
      if (state.importConfirm?.pending) cancelSaveImport(state.importConfirm);
    }
    const payload = { prev, next };
    for (const fn of screenChangeListeners) fn(payload);
    feedback.emit('onScreenChange', payload);
  }

  function placeBodiesAtSpawns(playerSpawn, carSpawn) {
    state.player.pos = { ...playerSpawn.pos };
    state.player.forward = { ...playerSpawn.forward };
    state.player.y = 0;
    state.player.vy = 0;
    state.player.airborne = false;
    state.player.pitch = 0;
    state.player.playerInvulnTimer = 0;
    resetPlayerHearts(state.player);
    const starter = createStarterCar(carSpawn.pos, carSpawn.forward);
    const found = (state.planet.layout?.foundCars ?? []).map((fc) => createFoundCarOnSphere(fc));
    state.cars = [starter, ...found];
    state.activeCar = starter;
    state.driving = true;
    state.viewForward = { ...carSpawn.forward };
  }

  function applyImmediatePerkEffects() {
    const mods = getPerkModifiers(state.progression);
    const gearMods = getGearModifiers(state.shopState);
    const passiveMods = getPassiveModifiers(state.metaState);
    const combinedCarHealth = {
      carHealthMultiplier:
        mods.carHealthMultiplier * gearMods.carHealthMultiplier * passiveMods.carHealthMultiplier,
    };
    applyExtraHeartPerk(state.player, HEARTS_MAX, mods);
    for (const c of state.cars) {
      const baseMax = c.stats?.maxHealth ?? BASE_CAR_STATS.maxHealth;
      applyCarHealthPerk(c, baseMax, combinedCarHealth);
    }
  }

  function finalizeRunSummary(causeOfDeath) {
    const delivered = state.deliveryState?.completedCount ?? 0;
    const runStars = state.deliveryState?.stars ?? 0;
    const bossesDefeated = state.runEvents?.boss?.defeatedCount ?? 0;
    const shiftCompleted = Boolean(state.runEvents?.shiftComplete?.triggered);
    const overtimeTime = state.runEvents?.overtime?.elapsed ?? 0;
    recordRunCareer(
      state.metaState,
      {
        deliveriesCompleted: delivered,
        runTime: state.zombieSwarm?.runTime ?? 0,
        zombiesDestroyed: state.zombieSwarm?.killedCount ?? 0,
        distanceDriven: state.runDistanceDriven ?? 0,
        bestHotStreak: state.deliveryState?.bestHotStreak ?? 0,
        bossesDefeated,
        shiftsCompleted: shiftCompleted ? 1 : 0,
        overtimeTime,
      },
      storage,
    );
    const milestoneRes = evaluateAndClaimMilestones(state.metaState, storage);
    state.lastRunSummary = buildRunSummary({
      deliveriesCompleted: delivered,
      bestHotStreak: state.deliveryState?.bestHotStreak ?? 0,
      distanceDriven: state.runDistanceDriven,
      zombiesDestroyed: state.zombieSwarm?.killedCount ?? 0,
      cashEarned: state.runCashEarned,
      driverLevel: state.progression?.level ?? 1,
      starsEarned: runStars + milestoneRes.starsAwarded,
      milestoneStarsEarned: milestoneRes.starsAwarded,
      newlyUnlockedMilestones: milestoneRes.newlyClaimed,
      causeOfDeath,
      shiftCompleted,
      bossesDefeated,
      overtimeTime,
    });
    feedback.emit('onUiRefresh', { kind: 'runOver', summary: state.lastRunSummary });
    return state.lastRunSummary;
  }

  function persistRunCheckpoint() {
    if (!state.planet || !state.deliveryState || !state.activeCar || !state.zombieSwarm) return false;
    const snapshot = createCheckpointSnapshot({
      seed: state.planet.seed,
      runTime: state.zombieSwarm.runTime,
      killedCount: state.zombieSwarm.killedCount,
      runDistanceDriven: state.runDistanceDriven,
      runCashEarned: state.runCashEarned,
      driving: state.driving,
      player: state.player,
      car: state.activeCar,
      delivery: state.deliveryState,
      progression: state.progression,
      shop: state.shopState,
      foundGuns: state.foundGunsState,
      runEvents: state.runEvents,
    });
    return saveCheckpoint(snapshot, storage);
  }

  function applyPlanet(checkpoint = null) {
    const passiveMods = getPassiveModifiers(state.metaState);
    state.runDistanceDriven = 0;
    state.runCashEarned = 0;
    state.lastHitByZombieType = null;
    state.lastCarCollision = null;
    state.zombieSwarm = createZombieSwarm(state.planet.seed);
    state.liveTargets = state.zombieSwarm.zombies;
    state.runEvents = checkpoint?.runEvents
      ? restoreRunEvents(checkpoint.runEvents, state.planet.seed)
      : createRunEventsState(state.planet.seed);
    state.progression = createProgressionState(state.planet.seed, {
      perkOfferCount: passiveMods.perkOfferCount,
      metaState: state.metaState,
    });
    state.roofTurretState = { cooldown: 0, shotSeq: 0 };
    state.breakablesState = createBreakablesState(
      [
        ...(state.planet.layout?.breakableProps ?? []),
        ...(state.planet.layout?.hazardProps ?? []),
      ],
      state.planet.seed,
    );
    state.shopState = createShopState(state.planet.seed);
    if (checkpoint?.progression) {
      state.progression.level = checkpoint.progression.level;
      state.progression.xp = checkpoint.progression.xp;
      state.progression.totalXp = checkpoint.progression.totalXp;
      state.progression.xpToNext = checkpoint.progression.xpToNext;
      state.progression.pendingLevels = checkpoint.progression.pendingLevels;
      state.progression.perks = { ...(checkpoint.progression.perks ?? {}) };
      state.progression.rerollsUsedInRun = Math.max(
        0,
        Math.trunc(Number(checkpoint.progression.rerollsUsedInRun) || 0),
      );
      state.progression.announcedSynergies = Array.isArray(checkpoint.progression.announcedSynergies)
        ? [...checkpoint.progression.announcedSynergies]
        : [];
    }
    if (checkpoint?.shop) {
      state.shopState.gunId = resolveGunId(checkpoint.shop);
      state.shopState.gear = { ...state.shopState.gear, ...(checkpoint.shop.gear ?? {}) };
    }
    resetGunBurst(state.gun);
    state.lastDrivingSwapSpotId = null;
    state.shots.length = 0;
    state.activeChunkBreakables = [];
    state.activeRoadBreakables = [];
    clearChunkPropStream(state.chunkPropStream);
    state.chunkPropStream = createChunkPropStream({
      seed: state.planet.seed,
      layout: state.planet.layout,
      terrain: state.planet.terrain,
      radius: state.planet.radius,
    });
    if (state.planet.layout) {
      state.planet.layout.chunkPropStream = state.chunkPropStream;
    }
    state.foundGunsState = createFoundGunsState(
      state.planet.layout?.foundGuns ?? [],
      checkpoint?.foundGunOverrides ?? null,
    );
    placeBodiesAtSpawns(state.planet.playerSpawn, state.planet.carSpawn);
    if (checkpoint) {
      state.zombieSwarm.runTime = checkpoint.runTime;
      state.zombieSwarm.killedCount = checkpoint.killedCount ?? 0;
      state.runDistanceDriven = Math.max(0, Number(checkpoint.runDistanceDriven) || 0);
      state.runCashEarned = Math.max(0, Number(checkpoint.runCashEarned) || 0);
      state.player.pos = { ...checkpoint.player.pos };
      state.player.forward = { ...checkpoint.player.forward };
      state.player.y = Math.max(0, Number(checkpoint.player.y) || 0);
      state.player.groundElevation = state.player.y;
      state.player.vy = 0;
      state.player.airborne = false;
      state.player.maxHearts = checkpoint.player.maxHearts;
      state.player.hearts = checkpoint.player.hearts;
      const matchedCar = restoreCarFromCheckpoint(checkpoint, state.cars);
      if (matchedCar) {
        state.activeCar = matchedCar;
      }
      state.driving = Boolean(checkpoint.driving);
      const fwd = state.driving ? state.activeCar.forward : state.player.forward;
      state.viewForward = { ...fwd };
      state.deliveryState = restoreDeliveryFromCheckpoint(
        checkpoint,
        state.planet.layout,
        state.planet.radius,
      );
    } else {
      applyImmediatePerkEffects();
      state.deliveryState = createDeliveryState(state.planet.layout, state.planet.seed);
      state.deliveryState.cash = passiveMods.startingCash;
    }
    const anchorPos = state.driving ? state.activeCar.pos : state.player.pos;
    const payload = { state, anchorPos, seed: state.planet.seed, checkpoint };
    for (const fn of planetResetListeners) fn(payload);
    feedback.emit('onEquippedGunChange', { gun: getEquippedGun(state.shopState) });
    feedback.emit('onUiRefresh', { kind: 'hud' });
  }

  async function startFreshRun(transition) {
    if (state.runStartPending) return;
    state.runStartPending = true;
    try {
      await ensureTier1BeforePlay();
      state.menu = transition(state.menu);
      state.planet = createPlanet({
        seed: freshSeed(),
        unlockedArchetypes: getUnlockedCarArchetypes(state.metaState),
      });
      applyPlanet();
      persistRunCheckpoint();
      notifyScreenChange();
    } finally {
      state.runStartPending = false;
    }
  }

  async function resumeSavedRun() {
    if (state.runStartPending) return false;
    const cp = loadCheckpoint(storage);
    if (!cp) return false;
    state.runStartPending = true;
    try {
      await ensureTier1BeforePlay();
      state.menu = resumeRun(state.menu);
      state.planet = createPlanet({
        seed: cp.seed,
        unlockedArchetypes: getUnlockedCarArchetypes(state.metaState),
      });
      applyPlanet(cp);
      notifyScreenChange();
      return true;
    } finally {
      state.runStartPending = false;
    }
  }

  function openPauseMenu() {
    if (state.menu.screen !== 'playing') return;
    state.menu = pause(state.menu);
    notifyScreenChange();
  }

  function resumeFromPause() {
    if (state.menu.screen !== 'paused') return;
    state.menu = resume(state.menu);
    notifyScreenChange();
  }

  function openSettingsMenu() {
    state.menu = openSettings(state.menu);
    cancelReset(state.resetConfirm);
    if (state.importConfirm) cancelSaveImport(state.importConfirm);
    notifyScreenChange();
    feedback.emit('onUiRefresh', { kind: 'resetConfirm' });
  }

  function closeSettingsMenu() {
    if (state.menu.screen !== 'settings') return;
    cancelReset(state.resetConfirm);
    if (state.importConfirm) cancelSaveImport(state.importConfirm);
    state.menu = closeSettings(state.menu);
    notifyScreenChange();
    feedback.emit('onUiRefresh', { kind: 'resetConfirm' });
  }

  function abandonCurrentRun() {
    if (state.menu.screen !== 'paused' && state.menu.screen !== 'playing') return;
    clearCheckpoint(storage);
    state.menu = abandonRun(state.menu);
    finalizeRunSummary('abandoned');
    notifyScreenChange();
  }

  function openSpendStarsScreen() {
    evaluateAndClaimMilestones(state.metaState, storage);
    state.menu = openSpendStars(state.menu);
    feedback.emit('onUiRefresh', { kind: 'spendStars' });
    notifyScreenChange();
  }

  function closeSpendStarsScreen() {
    state.menu = closeSpendStars(state.menu);
    notifyScreenChange();
  }

  function leaveToTitle() {
    state.menu = leavePlay(state.menu);
    notifyScreenChange();
  }

  function getActiveShopOffers() {
    const cash = state.deliveryState?.cash ?? 0;
    const kind = state.shopState?.activeShop?.kind ?? 'gun-shop';
    if (kind === 'garage') {
      return getGarageOffers(state.activeCar, cash, { metaState: state.metaState });
    }
    if (kind === 'mechanic') return getMechanicOffers(state.activeCar, cash);
    return getShopOffers(state.shopState, cash, {
      seed: state.planet?.seed ?? state.shopState?.seed ?? 0,
    });
  }

  function openGunShop(shop) {
    if (!state.shopState || state.menu.screen !== 'playing') return;
    state.shopState.activeShop = shop;
    state.menu = openShop(state.menu);
    feedback.emit('onUiRefresh', { kind: 'shop' });
    notifyScreenChange();
    feedback.emit('onShopOpen', { shop });
  }

  function closeGunShop() {
    if (state.menu.screen !== 'shop') return;
    if (state.shopState?.activeShop) {
      state.shopState.lastClosedShopKey = state.shopState.activeShop.key;
      state.shopState.activeShop = null;
    }
    state.menu = closeShop(state.menu);
    notifyScreenChange();
    feedback.emit('onUiRefresh', { kind: 'hud' });
  }

  function purchaseShopOffer(offerKey) {
    if (!state.shopState || !state.deliveryState) {
      return { bought: false, reason: 'unavailable' };
    }
    if (typeof offerKey === 'string' && offerKey.startsWith('car:')) {
      const archetype = offerKey.slice(4);
      const mods = getPerkModifiers(state.progression);
      const gearMods = getGearModifiers(state.shopState);
      const passiveMods = getPassiveModifiers(state.metaState);
      const result = buyGarageCar(
        archetype,
        state.deliveryState,
        { activeCar: state.activeCar, cars: state.cars },
        {
          carHealthMultiplier:
            mods.carHealthMultiplier * gearMods.carHealthMultiplier * passiveMods.carHealthMultiplier,
          metaState: state.metaState,
        },
      );
      if (!result.bought) return result;
      state.activeCar = result.car;
      feedback.emit('onPurchase', { kind: 'car', result });
      if (state.menu.screen === 'shop') feedback.emit('onUiRefresh', { kind: 'shop' });
      feedback.emit('onUiRefresh', { kind: 'hud' });
      return result;
    }
    if (offerKey === 'repair:full') {
      const result = repairCar(state.activeCar, state.deliveryState);
      if (!result.repaired) return { bought: false, ...result };
      feedback.emit('onPurchase', { kind: 'repair', result });
      if (state.menu.screen === 'shop') feedback.emit('onUiRefresh', { kind: 'shop' });
      feedback.emit('onUiRefresh', { kind: 'hud' });
      return { bought: true, kind: 'repair', ...result };
    }
    const result = buyShopOffer(state.shopState, state.deliveryState, offerKey, {
      seed: state.planet?.seed ?? state.shopState?.seed ?? 0,
    });
    if (!result.bought) return result;
    if (result.kind === 'gun') {
      resetGunBurst(state.gun);
      feedback.emit('onEquippedGunChange', { gun: getEquippedGun(state.shopState) });
    } else if (result.kind === 'gear' && result.id === 'armor') {
      applyImmediatePerkEffects();
    }
    checkSynergyActivations();
    feedback.emit('onPurchase', { kind: result.kind, result });
    if (state.menu.screen === 'shop') feedback.emit('onUiRefresh', { kind: 'shop' });
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return result;
  }

  function checkSynergyActivations() {
    if (!state.progression || !state.shopState) return [];
    const { newlyActivated } = detectNewlyActivatedSynergies(state.progression, state.shopState);
    for (const syn of newlyActivated) {
      feedback.emit('onSynergyActivated', {
        synergy: syn,
        id: syn.id,
        name: syn.name,
        description: syn.description,
      });
    }
    return newlyActivated;
  }

  function awardXpAndCheckLevelUp(amount) {
    if (!state.progression || amount <= 0) return;
    const passiveMods = getPassiveModifiers(state.metaState);
    const scaledAmount = Math.max(1, Math.round(amount * passiveMods.xpMultiplier));
    addXp(state.progression, scaledAmount);
    if (state.progression.activeOffer && state.menu.screen === 'playing') {
      state.menu = openLevelUp(state.menu);
      feedback.emit('onUiRefresh', { kind: 'perk' });
      notifyScreenChange();
      feedback.emit('onLevelUp', { level: state.progression.level });
    }
  }

  function selectPerk(perkId) {
    if (!state.progression?.activeOffer) return false;
    choosePerk(state.progression, perkId);
    applyImmediatePerkEffects();
    checkSynergyActivations();
    feedback.emit('onPurchase', { kind: 'perk', perkId });
    if (state.progression.activeOffer) {
      feedback.emit('onUiRefresh', { kind: 'perk' });
    } else if (state.menu.screen === 'levelUp') {
      state.menu = closeLevelUp(state.menu);
      notifyScreenChange();
    }
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return true;
  }

  function rerollPerks() {
    if (!state.progression || !state.deliveryState) {
      return { rerolled: false, reason: 'unavailable' };
    }
    const res = rerollPerkOffer(state.progression, state.deliveryState, {
      metaState: state.metaState,
    });
    if (res.rerolled) {
      feedback.emit('onPurchase', { kind: 'reroll', result: res });
      feedback.emit('onUiRefresh', { kind: 'perk' });
      feedback.emit('onUiRefresh', { kind: 'hud' });
    }
    return res;
  }

  function buyPassiveUpgradeAction(upgradeId) {
    const res = buyPassiveUpgrade(state.metaState, upgradeId, storage);
    if (res.bought) {
      feedback.emit('onPurchase', { kind: 'passive', upgradeId, result: res });
    }
    if (state.menu.screen === 'spendStars') feedback.emit('onUiRefresh', { kind: 'spendStars' });
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return res;
  }

  function refundPassiveUpgradesAction() {
    const res = refundPassiveUpgrades(state.metaState, storage);
    if (res.refunded > 0) {
      feedback.emit('onPurchase', { kind: 'refund', result: res });
    }
    if (state.menu.screen === 'spendStars') feedback.emit('onUiRefresh', { kind: 'spendStars' });
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return res;
  }

  function evaluateMilestonesAction() {
    const res = evaluateAndClaimMilestones(state.metaState, storage);
    if (state.menu.screen === 'spendStars') feedback.emit('onUiRefresh', { kind: 'spendStars' });
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return res;
  }

  function applyMetaInPlace(nextMeta) {
    state.metaState.schemaVersion = nextMeta.schemaVersion;
    state.metaState.stars = nextMeta.stars;
    state.metaState.upgrades = { ...nextMeta.upgrades };
    state.metaState.career = { ...nextMeta.career };
    state.metaState.milestones = {
      claimed: [...(nextMeta.milestones?.claimed ?? [])],
      unlockedCars: [...(nextMeta.milestones?.unlockedCars ?? [])],
      unlockedPerks: [...(nextMeta.milestones?.unlockedPerks ?? [])],
    };
  }

  function resetAllProgress() {
    confirmReset(state.resetConfirm, storage, () => {
      clearCheckpoint(storage);
      applyMetaInPlace(createMetaState());
      if (state.deliveryState) state.deliveryState.stars = 0;
      feedback.emit('onUiRefresh', { kind: 'spendStars' });
      feedback.emit('onUiRefresh', { kind: 'hud' });
      feedback.emit('onUiRefresh', { kind: 'menu' });
    });
    feedback.emit('onUiRefresh', { kind: 'resetConfirm' });
  }

  function confirmImportedSave() {
    const res = confirmSaveImport(state.importConfirm, storage, (data) => {
      applyMetaInPlace(data.meta);
      Object.assign(state.settings, data.settings);
      feedback.emit('onUiRefresh', { kind: 'settings', settings: state.settings });
      feedback.emit('onUiRefresh', { kind: 'spendStars' });
      feedback.emit('onUiRefresh', { kind: 'hud' });
      feedback.emit('onUiRefresh', { kind: 'menu' });
    });
    feedback.emit('onUiRefresh', { kind: 'resetConfirm' });
    return res;
  }

  function handleKilledZombies(killedList, cause, passiveMods, opts = {}) {
    if (!killedList || killedList.length === 0) return;
    const seen = opts.seenIds instanceof Set ? opts.seenIds : new Set();
    const unique = [];
    for (let i = 0; i < killedList.length; i++) {
      const z = killedList[i];
      if (!z || seen.has(z.id)) continue;
      seen.add(z.id);
      unique.push(z);
    }
    if (unique.length === 0) return;
    const eventMods = getRunEventModifiers(state.runEvents);
    const perkMods = getPerkModifiers(state.progression);
    const bounty = cause === 'ram' ? getBumperBountyReward(perkMods) : { cash: 0, xp: 0 };
    for (let i = 0; i < unique.length; i++) {
      const z = unique[i];
      feedback.emit('onZombieKilled', {
        zombie: z,
        pos: z.pos,
        dir: z.lastHitDir ?? null,
        cause,
        batchIndex: i,
        batchSize: unique.length,
      });
      if (z.type === 'boss') {
        const reward = recordBossDefeated(state.runEvents);
        const bossCash = Math.round(reward.cash * eventMods.killCashMultiplier);
        if (state.deliveryState) {
          state.deliveryState.cash += bossCash;
          state.deliveryState.stars += reward.stars;
        }
        state.runCashEarned += bossCash;
        earnStars(state.metaState, reward.stars, storage);
        feedback.emit('onBossDefeated', {
          zombie: z,
          pos: z.pos,
          cash: bossCash,
          stars: reward.stars,
          xp: reward.xp,
        });
        awardXpAndCheckLevelUp(reward.xp);
      } else {
        maybeDropCoin(state.progression, z, {
          dropChanceMultiplier: passiveMods.coinDropChanceMultiplier,
          valueMultiplier: passiveMods.coinValueMultiplier * eventMods.killCashMultiplier,
        });
        if (bounty.cash > 0 && state.deliveryState) {
          state.deliveryState.cash += bounty.cash;
          state.runCashEarned += bounty.cash;
        }
        awardXpAndCheckLevelUp(xpForZombieKill(z.type) + bounty.xp);
      }
    }
    if (opts.allowChainPop !== false && perkMods.chainPop.rank >= 1) {
      const synergies = evaluateSynergies(state.progression, state.shopState);
      const cp = resolveChainPop({
        killedZombies: unique,
        swarm: state.zombieSwarm,
        progression: state.progression,
        synergies,
        breakablesState: state.breakablesState,
        extraBreakables: state.activeRoadBreakables,
        chunkPropStream: state.chunkPropStream,
        radius: state.planet.radius,
        deadIds: seen,
      });
      if (cp.explodedBarrels.length > 0) {
        const smashed = cp.explodedBarrels.map((prop) => ({
          prop,
          tint: prop.tint ?? 0xff3b30,
          droppedCoin: null,
          explosive: true,
        }));
        feedback.emit('onBreakableSmash', {
          broken: smashed,
          prop: smashed[0].prop,
          tint: smashed[0].tint,
        });
      }
      for (const exp of cp.explosions) {
        feedback.emit('onExplosion', { pos: exp.pos, radius: exp.radius, source: exp.source });
      }
      if (cp.killed.length > 0) {
        handleKilledZombies(cp.killed, 'chain-pop', passiveMods, { allowChainPop: false, seenIds: seen });
      }
    }
  }

  function handleShiftCompleteTrigger(shiftRes) {
    if (!shiftRes?.shiftCompleted) return false;
    const bonusStars = shiftRes.shiftBonusStars ?? 0;
    if (bonusStars > 0) {
      earnStars(state.metaState, bonusStars, storage);
      if (state.deliveryState) state.deliveryState.stars += bonusStars;
    }
    const pos = state.driving ? state.activeCar?.pos : state.player?.pos;
    feedback.emit('onShiftComplete', {
      bonusStars,
      reason: shiftRes.shiftTriggerReason,
      deliveriesCompleted: state.deliveryState?.completedCount ?? 0,
      runTime: state.zombieSwarm?.runTime ?? 0,
      pos,
    });
    persistRunCheckpoint();
    feedback.emit('onUiRefresh', { kind: 'hud' });
    return true;
  }

  function spawnBossNow(opts = {}) {
    if (!state.zombieSwarm || !state.planet) return null;
    const focusPos = opts.focusPos ?? (state.driving ? state.activeCar.pos : state.player.pos);
    const travelForward = opts.travelForward ?? (state.driving ? state.activeCar.forward : state.viewForward);
    const eventMods = getRunEventModifiers(state.runEvents);
    const boss = spawnBossZombie(state.zombieSwarm, {
      focusPos,
      travelForward,
      horizonDist: opts.horizonDist ?? getHorizonDist(),
      layout: state.planet.layout,
      radius: state.planet.radius,
      healthScaleMultiplier: eventMods.zombieHealthMultiplier,
    });
    if (boss) {
      markBossSpawned(state.runEvents, state.zombieSwarm.runTime);
      feedback.emit('onBossSpawn', { zombie: boss, pos: boss.pos });
    }
    return boss;
  }

  function runChainExplosions(initialBlasts, initialDeadZombieIds, passiveMods) {
    if (!initialBlasts || initialBlasts.length === 0) return null;
    const chain = resolveChainExplosions({
      initialBlasts,
      swarm: state.zombieSwarm,
      breakablesState: state.breakablesState,
      extraBreakables: state.activeRoadBreakables,
      chunkPropStream: state.chunkPropStream,
      radius: state.planet.radius,
      initialDeadZombieIds,
    });
    if (chain.explodedBarrels.length > 0) {
      const smashed = chain.explodedBarrels.map((prop) => ({
        prop,
        tint: prop.tint ?? 0xff3b30,
        droppedCoin: null,
        explosive: true,
      }));
      feedback.emit('onBreakableSmash', {
        broken: smashed,
        prop: smashed[0].prop,
        tint: smashed[0].tint,
      });
    }
    for (const exp of chain.explosions) {
      feedback.emit('onExplosion', { pos: exp.pos, radius: exp.radius, source: exp.source });
    }
    if (chain.killed.length > 0) {
      handleKilledZombies(chain.killed, 'explosion', passiveMods);
    }
    return chain;
  }

  function handleCarHazardDamage(amount) {
    const res = applyHazardCarDamage(state.activeCar, state.player, amount, state.planet.radius);
    if (res.wrecked) {
      state.driving = false;
      resolvePlayerYardCollision(state.player, state.planet.layout.customers, state.planet.radius);
      feedback.emit('onCarWreck', { car: state.activeCar, pos: state.activeCar.pos });
    }
    return res;
  }

  function handlePlayerHazardHeartHit(attackerType) {
    const res = applyHazardHeartHit(state.player, attackerType);
    if (res.hit) {
      state.lastHitByZombieType = attackerType;
      feedback.emit('onHeartLoss', {
        attackerType,
        heartsRemaining: state.player.hearts,
        pos: state.player.pos,
      });
    }
    if (res.died) {
      clearCheckpoint(storage);
      state.menu = endRun(state.menu);
      finalizeRunSummary(attackerType ?? state.lastHitByZombieType);
      notifyScreenChange();
    }
    return res;
  }

  function getOtherCarObstacles(excludeCar = null) {
    if (!state.cars || state.cars.length === 0) return null;
    const out = [];
    for (let i = 0; i < state.cars.length; i++) {
      const c = state.cars[i];
      if (!c || c === excludeCar || !c.pos) continue;
      out.push({
        pos: c.pos,
        radius: CAR_COLLISION_RADIUS,
        kind: 'car',
        yOffset: c.elevationOffset ?? 0,
      });
    }
    return out.length > 0 ? out : null;
  }

  /**
   * Advance one fixed-timestep simulation tick.
   * Returns `{ halted: true }` whenever a state transition leaves `playing`,
   * signaling the outer rAF loop to execute `acc = 0; break;` immediately.
   */
  function stepSimulation(cmd, dt, { activeBackend, clearAction, clearJump }) {
    if (state.menu.screen !== 'playing') return { halted: true };

    const activePos = state.driving ? state.activeCar?.pos : state.player?.pos;
    if (state.chunkPropStream && activePos) {
      updateChunkPropStreamForPos(state.chunkPropStream, activePos);
    }

    const perkMods = getPerkModifiers(state.progression);
    const gearMods = getGearModifiers(state.shopState);
    const passiveMods = getPassiveModifiers(state.metaState);
    const carPassives = getCarPassiveModifiers(state.activeCar);
    const equippedGun = getEquippedGun(state.shopState);
    const synergyEval = evaluateSynergies(state.progression, state.shopState);

    if (state.driving) {
      const prevCarPos = {
        x: state.activeCar.pos.x,
        y: state.activeCar.pos.y,
        z: state.activeCar.pos.z,
      };
      const onRoad = isOnRoad(state.planet.layout, state.activeCar.pos, state.planet.radius);
      state.activeCar.onRoad = onRoad;
      const effectiveCarStats = applyCarSpeedPerk(
        applyCarGear(state.activeCar.stats, gearMods),
        perkMods,
      );
      const carStepOpts = {
        layout: state.planet.layout,
        onRoad: onRoad || Boolean(state.activeCar.onVerticalStructure),
        roadSpeedMultiplier: carPassives.roadSpeedMultiplier,
        driftAngleControlMultiplier: carPassives.driftAngleControlMultiplier,
        driftBoostChargeWindowMultiplier: carPassives.driftBoostChargeWindowMultiplier,
        driftBoostChargeRateMultiplier: carPassives.driftBoostChargeRateMultiplier,
        driftBoostDurationMultiplier: carPassives.driftBoostDurationMultiplier,
      };
      const otherCarObstacles = getOtherCarObstacles(state.activeCar);
      const estSpeed = Math.max(
        Math.hypot(state.activeCar.vf ?? 0, state.activeCar.vl ?? 0),
        effectiveCarStats.maxSpeed *
          ((state.activeCar.boostTimer ?? 0) > 0 ? 1 + (state.activeCar.boostSpeedBonus ?? 0) : 1),
      );
      const subSteps = Math.max(
        1,
        Math.min(MAX_CAR_SUBSTEPS, Math.ceil((estSpeed * dt) / CAR_SUBSTEP_MAX_DISP)),
      );
      const subDt = dt / subSteps;

      let boostInfo = null;
      let anyYardCollided = false;
      let anyObsCollided = false;
      let obsKind = null;
      let obsCount = 0;
      let obsPasses = 0;
      let maxImpactSpeed = 0;
      let anyHighSpeed = false;
      let anyCancelledDrift = false;
      let bestNormal = null;

      for (let s = 0; s < subSteps; s++) {
        stepCarOnSphere(
          state.activeCar,
          cmd.drive,
          subDt,
          effectiveCarStats,
          state.planet.radius,
          state.planet.terrain,
          carStepOpts,
        );
        if (state.activeCar.lastBoostTriggered) {
          boostInfo = state.activeCar.lastBoostTriggered;
        }
        state.activeCar.lastWallImpact = null;
        const yardCol = resolveCarYardCollision(
          state.activeCar,
          state.planet.layout.customers,
          state.planet.radius,
        );
        const yardImpact = state.activeCar.lastWallImpact;
        state.activeCar.lastWallImpact = null;
        const obsCol = resolveCarObstacleCollision(
          state.activeCar,
          state.planet.layout,
          state.planet.radius,
          otherCarObstacles,
        );
        const obsImpact = state.activeCar.lastWallImpact;
        let yardFollowupCol = null;
        let yardFollowupImpact = null;
        if (obsCol.collided) {
          state.activeCar.lastWallImpact = null;
          yardFollowupCol = resolveCarYardCollision(
            state.activeCar,
            state.planet.layout.customers,
            state.planet.radius,
          );
          yardFollowupImpact = state.activeCar.lastWallImpact;
        }
        if (yardCol.collided || yardFollowupCol?.collided) anyYardCollided = true;
        if (obsCol.collided) {
          anyObsCollided = true;
          obsKind = obsCol.kind;
          obsCount = Math.max(obsCount, obsCol.count ?? 1);
          obsPasses = Math.max(obsPasses, obsCol.passes ?? 1);
        }
        const stepImpact = Math.max(
          obsImpact?.impactSpeed ?? 0,
          yardImpact?.impactSpeed ?? 0,
          yardFollowupImpact?.impactSpeed ?? 0,
        );
        if (stepImpact >= maxImpactSpeed) {
          maxImpactSpeed = stepImpact;
          bestNormal =
            obsImpact?.normal ?? yardFollowupImpact?.normal ?? yardImpact?.normal ?? bestNormal;
        }
        if (obsImpact?.highSpeed || yardImpact?.highSpeed || yardFollowupImpact?.highSpeed) {
          anyHighSpeed = true;
        }
        if (
          obsImpact?.cancelledDrift ||
          yardImpact?.cancelledDrift ||
          yardFollowupImpact?.cancelledDrift
        ) {
          anyCancelledDrift = true;
        }
      }
      if (boostInfo) {
        state.activeCar.lastBoostTriggered = boostInfo;
        feedback.emit('onDriftBoost', {
          car: state.activeCar,
          pos: state.activeCar.pos,
          ...boostInfo,
        });
        if (perkMods.driftShockwave.rank >= 1) {
          const shockRadius =
            boostInfo.tier >= 2
              ? perkMods.driftShockwave.radius
              : boostInfo.tier === 1 && synergyEval.effects.afterburnerTier1Radius > 0
                ? synergyEval.effects.afterburnerTier1Radius
                : 0;
          if (shockRadius > 0) {
            const shock = applyDriftShockwave({
              pos: state.activeCar.pos,
              radius: shockRadius,
              damage: perkMods.driftShockwave.damage,
              swarm: state.zombieSwarm,
              planetRadius: state.planet.radius,
            });
            feedback.emit('onExplosion', {
              pos: state.activeCar.pos,
              radius: shockRadius,
              source: 'drift-shockwave',
            });
            if (shock.killed.length > 0) {
              handleKilledZombies(shock.killed, 'shockwave', passiveMods);
              const shockBombers = shock.killed
                .filter((z) => z.type === 'bomber')
                .map((z) => ({
                  pos: z.pos,
                  radius: BOMBER_BLAST_RADIUS,
                  damage: BOMBER_BLAST_DAMAGE,
                  source: 'bomber',
                  sourceId: z.id,
                }));
              if (shockBombers.length > 0) {
                runChainExplosions(shockBombers, new Set(shock.killed.map((z) => z.id)), passiveMods);
              }
              if (state.menu.screen !== 'playing') return { halted: true };
            }
          }
        }
      }
      if (anyObsCollided) {
        state.lastCarCollision = {
          kind: obsKind,
          count: obsCount,
          passes: obsPasses,
          time: state.zombieSwarm?.runTime ?? 0,
          vf: state.activeCar.vf,
          vl: state.activeCar.vl,
        };
      }
      if (anyObsCollided || anyYardCollided) {
        feedback.emit('onCarCollision', {
          kind: anyObsCollided ? obsKind : 'yard-fence',
          speed: Math.hypot(state.activeCar.vf, state.activeCar.vl),
          impactSpeed: maxImpactSpeed,
          highSpeed: anyHighSpeed,
          cancelledDrift: anyCancelledDrift,
          pos: state.activeCar.pos,
          normal: bestNormal,
        });
      }
      const breakRes = resolveCarBreakableCollisions(state.activeCar, state.breakablesState, {
        planetRadius: state.planet.radius,
        progression: state.progression,
        chunkPropStream: state.chunkPropStream,
        extraProps: state.activeRoadBreakables,
        dropChanceMultiplier: passiveMods.coinDropChanceMultiplier,
        valueMultiplier: passiveMods.coinValueMultiplier,
      });
      if (breakRes.broken.length > 0) {
        feedback.emit('onBreakableSmash', {
          broken: breakRes.broken,
          prop: breakRes.broken[0].prop,
          tint: breakRes.broken[0].tint,
        });
        const ramBarrelBlasts = breakRes.broken
          .filter((h) => h.explosive)
          .map((h) => ({
            pos: h.prop.pos,
            radius: h.prop.blastRadius ?? EXPLOSIVE_BARREL_BLAST_RADIUS,
            damage: h.prop.blastDamage ?? EXPLOSIVE_BARREL_BLAST_DAMAGE,
            source: 'barrel',
            sourceId: h.prop.id,
          }));
        if (ramBarrelBlasts.length > 0) {
          runChainExplosions(ramBarrelBlasts, null, passiveMods);
          if (state.menu.screen !== 'playing') return { halted: true };
        }
      }
      state.runDistanceDriven += greatCircleDistance(
        prevCarPos,
        state.activeCar.pos,
        state.planet.radius,
      );
    } else {
      const dashRes = stepQuickDash(state.player, {
        handbrakeHeld: Boolean(cmd.drive?.handbrake),
        perkMods,
        dt,
      });
      stepPlayerOnSphere(state.player, cmd.walk, dt, state.viewForward, state.planet.radius, {
        speedMultiplier: perkMods.onFootSpeedMultiplier * dashRes.speedMultiplier,
      });
      resolvePlayerYardCollision(state.player, state.planet.layout.customers, state.planet.radius);
      const playerObsCol = resolvePlayerObstacleCollision(
        state.player,
        state.planet.layout,
        state.planet.radius,
        getOtherCarObstacles(null),
      );
      if (playerObsCol.collided) {
        resolvePlayerYardCollision(state.player, state.planet.layout.customers, state.planet.radius);
      }
      const jumpNow = cmd.jump;
      clearJump();
      const vSurf = sampleVerticalSurfaceHeight(
        state.planet.layout,
        state.player.pos,
        state.player.y ?? 0,
        state.planet.radius,
      );
      stepVertical(state.player, dt, { jumpPressed: jumpNow, groundHeight: vSurf.heightOffset });
      if (state.player.justLaunched) feedback.emit('onJump', { pos: state.player.pos });
      if (state.player.justLanded) feedback.emit('onLand', { pos: state.player.pos });
    }

    const body = state.driving ? state.activeCar : state.player;

    stepGun(state.gun, dt);
    const aim = resolveGunAimOnSphere(
      cmd,
      body,
      body.pos,
      state.liveTargets,
      state.viewForward,
      state.planet.radius,
      { aimAssist: state.settings?.aimAssist !== false, backend: activeBackend },
    );
    if (!state.driving && aim.source !== 'heading') {
      state.player.forward = localFrame(state.player.pos, aim.dir).forward;
    }
    const muzzlePos = state.driving
      ? body.pos
      : muzzleOriginOnSphere(state.player, state.planet.radius);
    state.carGunYawOffset = state.driving ? aim.turretYawOffset : 0;
    const fireOpts = {
      ...perkMods,
      cooldown: equippedGun.cooldown,
      burstCount: equippedGun.burstCount,
      burstInterval: equippedGun.burstInterval,
      projectiles: equippedGun.projectiles,
      spreadRad: equippedGun.spreadRad,
      lateralOffset: equippedGun.lateralOffset,
      jitterRad: equippedGun.jitterRad,
      piercing: equippedGun.piercing,
      extraPiercing: perkMods.piercing,
      speed: equippedGun.speed,
      range: equippedGun.range,
      rangeMultiplier: equippedGun.rangeMultiplier,
      damage: equippedGun.damage,
      splashRadius: equippedGun.splashRadius,
      splashDamage: equippedGun.splashDamage,
      carVelocity: state.driving ? carVelocityOnSphere(state.activeCar) : null,
      originPos: body.pos,
      elevationOffset: state.driving ? (state.activeCar.elevationOffset ?? 0) : (state.player.y ?? 0),
      planetRadius: state.planet.radius,
    };
    const burstFired = stepGunBurstOnSphere(state.gun, muzzlePos, aim.dir, fireOpts);
    const triggerFired = aim.fire ? tryFireVolleyOnSphere(state.gun, muzzlePos, aim.dir, fireOpts) : [];
    const fired =
      burstFired.length > 0 || triggerFired.length > 0 ? [...burstFired, ...triggerFired] : [];
    if (fired.length > 0) {
      state.shots.push(...fired);
      feedback.emit('onShot', {
        driving: state.driving,
        gun: equippedGun,
        origin: muzzlePos,
        shots: fired,
      });
    }

    const turretRes = stepRoofTurret(state.roofTurretState, {
      driving: state.driving,
      player: state.player,
      car: state.activeCar,
      zombies: state.liveTargets,
      equippedGun,
      perkMods,
      synergyEffects: synergyEval.effects,
      dt,
      planetRadius: state.planet.radius,
    });
    if (turretRes.fired && turretRes.shots.length > 0) {
      state.shots.push(...turretRes.shots);
      feedback.emit('onShot', {
        driving: true,
        turret: true,
        gun: equippedGun,
        origin: state.activeCar.pos,
        shots: turretRes.shots,
      });
    }

    stepProjectilesOnSphere(state.shots, dt, state.planet.radius);
    if (state.shots.length > 0 && state.liveTargets.length > 0) {
      const { hits, hitDetails, remaining, splashHits, explosions } = detectHitsOnSphere(
        state.shots,
        state.liveTargets,
        undefined,
        state.planet.radius,
      );
      if (hits.length > 0) {
        state.shots.length = 0;
        state.shots.push(...remaining);
        const damageMult =
          GUN_BASE_DAMAGE * perkMods.gunDamageMultiplier * passiveMods.gunDamageMultiplier;
        const directEntries = hitDetails.map((hd) => ({
          target: hd.target,
          damage: (hd.damage ?? equippedGun.damage) * damageMult,
          dir: hd.shot?.dir ?? null,
        }));
        const { killed } = applyGunHitsToZombies(
          state.zombieSwarm,
          directEntries,
          equippedGun.damage * damageMult,
        );
        for (let i = 0; i < hits.length; i++) {
          const hd = hitDetails[i];
          feedback.emit('onZombieHit', {
            zombie: hd?.target ?? null,
            pos: hits[i].pos,
            altitude: MUZZLE_HEIGHT,
            damage: (hd?.damage ?? equippedGun.damage) * damageMult,
            isSplash: false,
          });
        }
        if (splashHits.length > 0) {
          const splashEntries = splashHits.map((sh) => ({
            target: sh.target,
            damage: (sh.damage ?? equippedGun.splashDamage ?? equippedGun.damage) * damageMult,
            center: sh.center ?? null,
          }));
          const splashRes = applyGunHitsToZombies(state.zombieSwarm, splashEntries);
          killed.push(...splashRes.killed);
          for (const sh of splashHits) {
            feedback.emit('onZombieHit', {
              zombie: sh.target,
              pos: sh.target.pos,
              altitude: MUZZLE_HEIGHT,
              damage: (sh.damage ?? equippedGun.splashDamage ?? equippedGun.damage) * damageMult,
              isSplash: true,
            });
          }
        }
        for (const exp of explosions) {
          feedback.emit('onExplosion', { pos: exp.pos, radius: exp.radius });
        }
        handleKilledZombies(killed, 'gun', passiveMods);
        const gunChainBlasts = [];
        const deadFromGun = new Set(killed.map((z) => z.id));
        for (const z of killed) {
          if (z.type === 'bomber') {
            gunChainBlasts.push({
              pos: z.pos,
              radius: BOMBER_BLAST_RADIUS,
              damage: BOMBER_BLAST_DAMAGE,
              source: 'bomber',
              sourceId: z.id,
            });
          }
        }
        for (const exp of explosions) {
          gunChainBlasts.push({
            pos: exp.pos,
            radius: exp.radius,
            damage: 0,
            source: 'splash',
          });
        }
        if (gunChainBlasts.length > 0) {
          runChainExplosions(gunChainBlasts, deadFromGun, passiveMods);
        }
        if (state.menu.screen !== 'playing') return { halted: true };
      }
    }

    if (state.shots.length > 0 && state.breakablesState) {
      const shotBreakRes = detectShotBreakableHits(state.shots, state.breakablesState, {
        extraProps: state.activeRoadBreakables,
        chunkPropStream: state.chunkPropStream,
        progression: state.progression,
        planetRadius: state.planet.radius,
        dropChanceMultiplier: passiveMods.coinDropChanceMultiplier,
        valueMultiplier: passiveMods.coinValueMultiplier,
      });
      if (shotBreakRes.broken.length > 0) {
        state.shots.length = 0;
        state.shots.push(...shotBreakRes.remaining);
        feedback.emit('onBreakableSmash', {
          broken: shotBreakRes.broken,
          prop: shotBreakRes.broken[0].prop,
          tint: shotBreakRes.broken[0].tint,
        });
        if (shotBreakRes.initialBlasts.length > 0) {
          runChainExplosions(shotBreakRes.initialBlasts, null, passiveMods);
          if (state.menu.screen !== 'playing') return { halted: true };
        }
      }
    }

    let travelForward = state.activeCar.forward;
    if (!state.driving) {
      const camFrame = localFrame(state.player.pos, state.viewForward);
      const walkLen = Math.hypot(cmd.walk.moveX, cmd.walk.moveZ);
      if (walkLen > 0.05) {
        travelForward = normalize({
          x: camFrame.right.x * cmd.walk.moveX + camFrame.forward.x * cmd.walk.moveZ,
          y: camFrame.right.y * cmd.walk.moveX + camFrame.forward.y * cmd.walk.moveZ,
          z: camFrame.right.z * cmd.walk.moveX + camFrame.forward.z * cmd.walk.moveZ,
        });
      } else {
        travelForward = camFrame.forward;
      }
    }
    const activeDelivery = state.deliveryState?.current ?? null;
    const crowdedYard =
      activeDelivery?.modifier === 'crowded' &&
      activeDelivery.phase === 'dropoff' &&
      activeDelivery.customer
        ? { customerId: activeDelivery.customer.id, deliveryId: activeDelivery.id }
        : null;
    const runEventStep = stepRunEvents(state.runEvents, dt, {
      runTime: state.zombieSwarm.runTime + dt,
      deliveriesCompleted: state.deliveryState?.completedCount ?? 0,
      hasActiveBoss: hasActiveBoss(state.zombieSwarm),
    });
    if (runEventStep.dinnerRushStarted) {
      feedback.emit('onDinnerRush', {
        active: true,
        count: state.runEvents.dinnerRush.count,
        remaining: state.runEvents.dinnerRush.remaining,
      });
    } else if (runEventStep.dinnerRushEnded) {
      feedback.emit('onDinnerRush', {
        active: false,
        count: state.runEvents.dinnerRush.count,
        nextAt: state.runEvents.dinnerRush.nextAt,
      });
    }
    if (runEventStep.overtimeWaveAdvanced != null) {
      feedback.emit('onOvertimeWave', { wave: runEventStep.overtimeWaveAdvanced });
    }
    const eventMods = getRunEventModifiers(state.runEvents);

    const zombieEvents = stepZombies(state.zombieSwarm, dt, {
      driving: state.driving,
      car: state.activeCar,
      playerPos: state.player.pos,
      travelForward,
      horizonDist: getHorizonDist(),
      customers: state.planet.layout?.customers,
      crowdedYard,
      layout: state.planet.layout,
      radius: state.planet.radius,
      ramSpeedLossMultiplier:
        gearMods.ramSpeedLossMultiplier *
        carPassives.ramSpeedLossMultiplier *
        synergyEval.effects.ramSpeedLossMultiplier,
      ramBonusDamage: gearMods.ramBonusDamage,
      spawnRateMultiplier: eventMods.spawnRateMultiplier,
      healthScaleMultiplier: eventMods.zombieHealthMultiplier,
      dinnerRushActive: eventMods.dinnerRushActive,
    });
    if (runEventStep.shouldSpawnBoss) {
      spawnBossNow({ focusPos: body.pos, travelForward });
    }
    if (state.driving && synergyEval.effects.bruteKnockback) {
      applyRoadRollerBruteKnockback(
        state.activeCar,
        state.zombieSwarm.zombies,
        state.planet.radius,
      );
    }
    for (const z of zombieEvents.rammed) {
      feedback.emit('onZombieHit', {
        zombie: z,
        pos: z.pos,
        altitude: 0.9,
        damage: z.maxHealth ?? 0,
        isSplash: false,
      });
    }
    for (const z of zombieEvents.ramDamaged ?? []) {
      feedback.emit('onZombieHit', {
        zombie: z,
        pos: z.pos,
        altitude: 0.9,
        damage: 1,
        isSplash: false,
      });
    }
    handleKilledZombies(zombieEvents.rammed, 'ram', passiveMods);
    if (state.menu.screen !== 'playing') return { halted: true };

    if (zombieEvents.bomberDetonations && zombieEvents.bomberDetonations.length > 0) {
      const bomberBlasts = [];
      const detonatedIds = new Set();
      for (const det of zombieEvents.bomberDetonations) {
        if (det.zombie?.id != null) detonatedIds.add(det.zombie.id);
        bomberBlasts.push({
          pos: det.pos,
          radius: det.radius,
          damage: det.damage,
          source: 'bomber',
          sourceId: det.zombie?.id ?? null,
        });
        if (det.cause === 'car-ram' && state.driving) {
          feedback.emit('onCarCollision', {
            kind: 'bomber',
            speed: Math.hypot(state.activeCar.vf, state.activeCar.vl),
            cancelledDrift: true,
          });
          handleCarHazardDamage(det.carDamage);
        } else if (det.cause === 'fuse' && det.playerHit && !state.driving) {
          const hRes = handlePlayerHazardHeartHit('bomber');
          if (hRes.died) return { halted: true };
        }
      }
      runChainExplosions(bomberBlasts, detonatedIds, passiveMods);
      if (state.menu.screen !== 'playing') return { halted: true };
    }

    for (const hit of zombieEvents.spitterCarHits ?? []) {
      if (state.driving) handleCarHazardDamage(hit.damage);
    }
    for (const hit of zombieEvents.spitterPlayerHits ?? []) {
      if (!state.driving) {
        const hRes = handlePlayerHazardHeartHit(hit.attackerType ?? 'spitter');
        if (hRes.died) return { halted: true };
      }
    }

    for (const slam of zombieEvents.bossSlams ?? []) {
      feedback.emit('onBossSlam', slam);
      feedback.emit('onExplosion', { pos: slam.pos, radius: slam.radius, source: 'boss-slam' });
      if (slam.carHit && state.driving) {
        handleCarHazardDamage(slam.carDamage);
      } else if (slam.playerHit && !state.driving) {
        const hRes = handlePlayerHazardHeartHit('boss');
        if (hRes.died) return { halted: true };
      }
    }
    for (const hit of zombieEvents.bossChargeHits ?? []) {
      if (hit.carHit && state.driving) {
        handleCarHazardDamage(hit.carDamage);
      } else if (hit.playerHit && !state.driving) {
        const hRes = handlePlayerHazardHeartHit('boss');
        if (hRes.died) return { halted: true };
      }
    }

    const coinPickup = collectCoins(state.progression, body.pos, state.planet.radius, {
      pickupRadiusMultiplier: state.driving ? carPassives.drivingPickupRadiusMultiplier : 1,
    });
    if (coinPickup.cashEarned > 0 && state.deliveryState) {
      state.deliveryState.cash += coinPickup.cashEarned;
      state.runCashEarned += coinPickup.cashEarned;
      feedback.emit('onCoinPickup', { pos: body.pos, amount: coinPickup.cashEarned });
    }

    const carDamage = stepCarDamage(state.activeCar, state.player, state.zombieSwarm.zombies, dt, {
      driving: state.driving,
      radius: state.planet.radius,
      layout: state.planet.layout,
      lightZombieDamageMultiplier: carPassives.lightZombieDamageMultiplier,
      bruteDamageMultiplier: carPassives.bruteDamageMultiplier * gearMods.bruteDamageMultiplier,
    });
    if (carDamage.wrecked) {
      state.driving = false;
      resolvePlayerYardCollision(state.player, state.planet.layout.customers, state.planet.radius);
      feedback.emit('onCarWreck', {
        car: state.activeCar,
        pos: state.activeCar.pos,
        ejectPos: state.player.pos,
        hitstopMs: carDamage.hitstopMs ?? WRECK_HITSTOP_MS,
      });
    }

    const prevHearts = state.player.hearts;
    const heartEvent = stepPlayerHearts(state.player, state.zombieSwarm.zombies, dt, {
      driving: state.driving,
      radius: state.planet.radius,
      heartRefillRateMultiplier: perkMods.pitCrew.refillRateMultiplier,
    });
    if (heartEvent.hit) {
      if (heartEvent.attackerType) state.lastHitByZombieType = heartEvent.attackerType;
      feedback.emit('onHeartLoss', {
        attackerType: heartEvent.attackerType,
        heartsRemaining: state.player.hearts,
        pos: state.player.pos,
      });
    } else if (state.player.hearts > prevHearts) {
      feedback.emit('onHeartRefill', {
        hearts: state.player.hearts,
        maxHearts: state.player.maxHearts,
        refilled: state.player.hearts - prevHearts,
        pos: state.activeCar?.pos ?? state.player.pos,
      });
    }
    if (heartEvent.died) {
      clearCheckpoint(storage);
      state.menu = endRun(state.menu);
      finalizeRunSummary(heartEvent.attackerType ?? state.lastHitByZombieType);
      notifyScreenChange();
      return { halted: true };
    }

    if (cmd.action) {
      clearAction();
      const nearbyFoundGun = findNearbyFoundGun(
        state.foundGunsState,
        { driving: state.driving, player: state.player, car: state.activeCar },
        { planetRadius: state.planet.radius },
      );
      const nearEnterableCar = !state.driving
        ? findNearestEnterableCar(state.player, state.cars, ENTER_RADIUS, state.planet.radius)
        : null;
      const decision = resolveFoundGunAction({
        driving: state.driving,
        nearbyFoundGun,
        shopState: state.shopState,
        nearEnterableCar: Boolean(nearEnterableCar),
        lastDrivingSwapSpotId: state.lastDrivingSwapSpotId,
        backend: activeBackend,
      });
      state.lastDrivingSwapSpotId = decision.nextLastDrivingSwapSpotId;
      if (decision.action === 'swap' && nearbyFoundGun) {
        const swapRes = swapFoundGun(state.foundGunsState, state.shopState, nearbyFoundGun.spot.id);
        if (swapRes.swapped) {
          resetGunBurst(state.gun);
          if (state.driving) state.lastDrivingSwapSpotId = nearbyFoundGun.spot.id;
          checkSynergyActivations();
          feedback.emit('onEquippedGunChange', { gun: getEquippedGun(state.shopState) });
          feedback.emit('onFoundGunSwap', { spot: nearbyFoundGun.spot });
          feedback.emit('onUiRefresh', { kind: 'hud' });
        }
      } else if (decision.action === 'exit') {
        const clearPos = findClearEjectPosition(state.activeCar, {
          layout: state.planet.layout,
          yards: state.planet.layout.customers,
          radius: state.planet.radius,
        });
        exitCarOnSphere(state.player, state.activeCar, state.planet.radius, {
          exitPos: clearPos,
          hopSpeed: VOLUNTARY_EXIT_HOP_SPEED,
        });
        resolvePlayerYardCollision(state.player, state.planet.layout.customers, state.planet.radius);
        state.driving = false;
        state.lastDrivingSwapSpotId = null;
        feedback.emit('onCarEnterExit', {
          kind: 'exit',
          car: state.activeCar,
          pos: state.activeCar.pos,
        });
      } else if (decision.action === 'enter' && nearEnterableCar) {
        if (tryEnterCarOnSphere(state.player, nearEnterableCar, state.planet.radius)) {
          state.activeCar = nearEnterableCar;
          state.driving = true;
          state.lastDrivingSwapSpotId = null;
          resetPlayerDash(state.player);
          feedback.emit('onCarEnterExit', {
            kind: 'enter',
            car: nearEnterableCar,
            pos: nearEnterableCar.pos,
          });
        }
      }
    }

    const deliveryEvent = stepDelivery(
      state.deliveryState,
      {
        driving: state.driving,
        carPos: state.activeCar.pos,
        playerPos: state.player.pos,
        dt,
        freshnessDecayMultiplier:
          perkMods.freshnessDecayMultiplier *
          gearMods.freshnessDecayMultiplier *
          passiveMods.freshnessDecayMultiplier,
        cashMultiplier:
          perkMods.cashMultiplier * passiveMods.deliveryPayMultiplier * eventMods.deliveryCashMultiplier,
      },
      state.planet.layout,
    );
    if (deliveryEvent.event) {
      const isPickup = deliveryEvent.event === 'pickup';
      const anchorPos = isPickup ? state.activeCar.pos : state.player.pos;
      if (deliveryEvent.event === 'completed' && state.runEvents?.overtime?.active) {
        const otDelivery = recordOvertimeDelivery(state.runEvents);
        if (otDelivery.bonusStars > 0) {
          earnStars(state.metaState, otDelivery.bonusStars, storage);
          if (state.deliveryState) state.deliveryState.stars += otDelivery.bonusStars;
          if (deliveryEvent.payout) {
            deliveryEvent.payout.overtimeBonusStars = otDelivery.bonusStars;
          }
        }
      }
      feedback.emit('onDeliveryEvent', {
        event: deliveryEvent.event,
        payout: deliveryEvent.payout ?? null,
        hotStreak: deliveryEvent.hotStreak ?? state.deliveryState?.hotStreak ?? 0,
        hotStreakMultiplier: deliveryEvent.hotStreakMultiplier ?? 1,
        pos: anchorPos,
      });
      if (!isPickup && deliveryEvent.isHotDrop) {
        applyHotDeliveryPerkEffects({
          isHotDrop: true,
          car: state.activeCar,
          perkMods,
          synergyEffects: synergyEval.effects,
          applyHeal: deliveryEvent.event === 'completed',
        });
      }
      if (!isPickup && deliveryEvent.payout) {
        if (deliveryEvent.payout.cash) state.runCashEarned += deliveryEvent.payout.cash;
        if (deliveryEvent.payout.stars) earnStars(state.metaState, deliveryEvent.payout.stars, storage);
        if (deliveryEvent.payout.xp) awardXpAndCheckLevelUp(deliveryEvent.payout.xp);
      }
      if (shouldSaveCheckpointForDeliveryEvent(deliveryEvent.event)) {
        persistRunCheckpoint();
      }
    }

    // Trigger Shift Complete once at 10 Deliveries OR 12:00 survival.
    if (runEventStep.shiftCompleted) {
      handleShiftCompleteTrigger(runEventStep);
    } else if (deliveryEvent.event === 'completed' && !state.runEvents?.shiftComplete?.triggered) {
      const postDeliveryShift = stepRunEvents(state.runEvents, 0, {
        runTime: state.zombieSwarm.runTime,
        deliveriesCompleted: state.deliveryState?.completedCount ?? 0,
        hasActiveBoss: hasActiveBoss(state.zombieSwarm),
      });
      if (postDeliveryShift.shiftCompleted) {
        handleShiftCompleteTrigger(postDeliveryShift);
      }
    }
    if (state.driving && state.menu.screen === 'playing') {
      const stoppedShop = findStoppedShop(
        state.activeCar,
        state.planet.layout,
        state.shopState,
        state.planet.radius,
      );
      if (stoppedShop) {
        openGunShop(stoppedShop);
      }
    }
    if (state.menu.screen !== 'playing') return { halted: true };
    return { halted: false };
  }

  return {
    applyPlanet,
    placeBodiesAtSpawns,
    stepSimulation,
    startFreshRun,
    resumeSavedRun,
    persistRunCheckpoint,
    finalizeRunSummary,
    openPauseMenu,
    resumeFromPause,
    openSettingsMenu,
    closeSettingsMenu,
    abandonCurrentRun,
    openSpendStarsScreen,
    closeSpendStarsScreen,
    leaveToTitle,
    applyImmediatePerkEffects,
    getActiveShopOffers,
    openGunShop,
    closeGunShop,
    purchaseShopOffer,
    awardXpAndCheckLevelUp,
    selectPerk,
    rerollPerks,
    buyPassiveUpgradeAction,
    refundPassiveUpgradesAction,
    evaluateMilestonesAction,
    spawnBossNow,
    resetAllProgress,
    confirmImportedSave,
    notifyScreenChange,
    onPlanetReset(fn) {
      planetResetListeners.add(fn);
      return () => planetResetListeners.delete(fn);
    },
    onScreenChange(fn) {
      screenChangeListeners.add(fn);
      return () => screenChangeListeners.delete(fn);
    },
  };
}
