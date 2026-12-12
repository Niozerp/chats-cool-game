// Debug handle (`window.__game` and `window.__gameDebug`) for automated browser
// tests and manual inspection (ticket #114). Preserves 100% contract parity.
import { countActiveBreakables } from './breakables.js';
import { getCarPassiveModifiers } from './carModel.js';
import {
  activeDeliveryTarget,
  deliveryHudText,
  formatDeliveryModifierBadge,
  formatHotStreakHud,
  hotStreakCashMultiplier,
} from './delivery.js';
import { findNearbyFoundGun, formatFoundGunPrompt } from './foundGuns.js';
import {
  formatNearbyCarPrompt,
  getGarageOffers,
  getRepairCost,
  getUnlockedCarArchetypes,
} from './garage.js';
import {
  getMilestoneStatuses,
  getPassiveModifiers,
  getTotalSpentUpgradeStars,
} from './metaProgression.js';
import { isOnRoad } from './planetGenerator.js';
import {
  formatLevelHud,
  getPerkModifiers,
  getRerollCost,
  getUnlockedBehaviorPerks,
  spawnCoin,
} from './progression.js';
import { evaluateSynergies, formatCurrentBuildSummary } from './synergies.js';
import { formatGunHud, getEquippedGun, getGearModifiers, getShopOffers } from './shop.js';
import { greatCircleDistance } from './sphere.js';
import { formatHealthHud, isCarInWreckWarning } from './survival.js';
import { sampleTerrainHeight } from './terrain.js';
import { isInDropOffZone } from './yard.js';
import { formatBossHud, formatDinnerRushHud, getMusicIntensitySignals } from './runEvents.js';
import {
  getActiveBomberFuses,
  getActiveBossTelegraphs,
  getActiveSpitterTelegraphs,
  spawnZombie,
} from './zombies.js';

export function installDebugBridge(
  target,
  {
    state,
    sim,
    inputManager,
    sceneRig,
    terrainRenderer,
    worldRenderer,
    combatRenderer,
    hud,
    modals,
    qualityGovernor = null,
    applyQualityProfile = null,
    perfHud = null,
    weather = null,
    hitstop = null,
  },
) {
  target.__game = {
    player: state.player,
    get car() {
      return state.activeCar;
    },
    get cars() {
      return state.cars;
    },
    get planet() {
      return state.planet;
    },
    gun: state.gun,
    shots: state.shots,
    desktopState: inputManager.desktopState,
    touchState: inputManager.touchState,
    gamepadState: inputManager.gamepadState,
    camera: sceneRig.camera,
    get screen() {
      return state.menu.screen;
    },
    get menu() {
      return state.menu;
    },
    get driving() {
      return state.driving;
    },
    get onRoad() {
      return isOnRoad(
        state.planet.layout,
        (state.driving ? state.activeCar : state.player).pos,
        state.planet.radius,
      );
    },
    get activeBackend() {
      return inputManager.getActiveBackend();
    },
    get controlsSetting() {
      return inputManager.getControlsSetting();
    },
    setControlsSetting: inputManager.applyControlsSetting,
    get targets() {
      return state.liveTargets;
    },
    get zombies() {
      return state.zombieSwarm.zombies;
    },
    get zombieCount() {
      return state.zombieSwarm.zombies.length;
    },
    get zombiesKilled() {
      return state.zombieSwarm.killedCount;
    },
    get runTime() {
      return state.zombieSwarm.runTime;
    },
    get radarBlips() {
      return hud.getLatestRadarBlips();
    },
    get zombieMeshCount() {
      return combatRenderer.getZombieMeshCount();
    },
    get hearts() {
      return state.player.hearts;
    },
    get maxHearts() {
      return state.player.maxHearts;
    },
    get playerDead() {
      return state.player.dead;
    },
    get carHealth() {
      return state.activeCar.health;
    },
    get carMaxHealth() {
      return state.activeCar.maxHealth;
    },
    get carWrecked() {
      return state.activeCar.wrecked;
    },
    get carWreckWarning() {
      return isCarInWreckWarning(state.activeCar);
    },
    get driftCharge() {
      return state.activeCar?.driftCharge ?? 0;
    },
    get driftBoostTier() {
      return state.activeCar?.driftBoostTier ?? 0;
    },
    get boostTier() {
      return state.activeCar?.boostTier ?? 0;
    },
    get boostTimer() {
      return state.activeCar?.boostTimer ?? 0;
    },
    get playerInvulnTimer() {
      return state.player?.playerInvulnTimer ?? 0;
    },
    get wreckCount() {
      return state.cars.filter((c) => c.wrecked).length;
    },
    get healthHud() {
      return formatHealthHud({
        driving: state.driving,
        player: state.player,
        car: state.activeCar,
      });
    },
    spawnZombie: (type, pos, opts) => spawnZombie(state.zombieSwarm, type, pos, opts),
    get carGunYawOffset() {
      return state.carGunYawOffset;
    },
    get viewForward() {
      return state.viewForward;
    },
    get horizonDistance() {
      return sceneRig.getHorizonDistance();
    },
    get seed() {
      return state.planet.seed;
    },
    get chunkCount() {
      return terrainRenderer.getChunkCount();
    },
    get activeChunkIds() {
      return terrainRenderer.getActiveChunkIds();
    },
    get townCount() {
      return state.planet.layout.towns.length;
    },
    get roadCount() {
      return state.planet.layout.roads.length;
    },
    get foundCarCount() {
      return state.planet.layout.foundCars.length;
    },
    get customerCount() {
      return state.planet.layout.customers.length;
    },
    get farmhouseCount() {
      return state.planet.layout.farmhouses.length;
    },
    get streamedTownCount() {
      return worldRenderer.getStreamedTownCount();
    },
    get streamedFarmhouseCount() {
      return worldRenderer.getStreamedFarmhouseCount();
    },
    get streamedRoadCount() {
      return worldRenderer.getStreamedRoadCount();
    },
    get verticalLandmarkCount() {
      return state.planet.layout?.verticalLandmarks?.length ?? 0;
    },
    get biomeLandmarkCount() {
      return state.planet.layout?.biomeLandmarks?.length ?? 0;
    },
    get weather() {
      return weather?.getState?.() ?? null;
    },
    get inDropOffZone() {
      if (state.driving) return false;
      return state.planet.layout.customers.some((c) =>
        isInDropOffZone(state.player.pos, c, state.planet.radius),
      );
    },
    get delivery() {
      return state.deliveryState?.current ?? null;
    },
    get carryingFood() {
      return Boolean(state.deliveryState?.carryingFood);
    },
    get deliveriesCompleted() {
      return state.deliveryState?.completedCount ?? 0;
    },
    get cash() {
      return state.deliveryState?.cash ?? 0;
    },
    get stars() {
      return state.metaState.stars;
    },
    get runStars() {
      return state.deliveryState?.stars ?? 0;
    },
    get metaState() {
      return state.metaState;
    },
    get passiveModifiers() {
      return getPassiveModifiers(state.metaState);
    },
    get lastRunSummary() {
      return state.lastRunSummary;
    },
    buyPassiveUpgrade: (upgradeId) => sim.buyPassiveUpgradeAction(upgradeId),
    refundPassiveUpgrades: () => sim.refundPassiveUpgradesAction(),
    evaluateMilestones: () => sim.evaluateMilestonesAction(),
    get refundableStars() {
      return getTotalSpentUpgradeStars(state.metaState);
    },
    get milestones() {
      return getMilestoneStatuses(state.metaState);
    },
    get unlockedPerks() {
      return getUnlockedBehaviorPerks(state.metaState);
    },
    get spendStarsTab() {
      return modals?.getSpendStarsTab?.() ?? 'upgrades';
    },
    setSpendStarsTab: (tab) => modals?.setSpendStarsTab?.(tab),
    get xp() {
      return state.progression?.totalXp ?? 0;
    },
    get driverLevel() {
      return state.progression?.level ?? 1;
    },
    get driverXp() {
      return state.progression?.xp ?? 0;
    },
    get driverXpToNext() {
      return state.progression?.xpToNext ?? 100;
    },
    get perkOffer() {
      return state.progression?.activeOffer ?? null;
    },
    get perks() {
      return state.progression ? { ...state.progression.perks } : {};
    },
    get perkModifiers() {
      return getPerkModifiers(state.progression);
    },
    get levelHud() {
      return formatLevelHud(state.progression);
    },
    get gunHud() {
      return formatGunHud(state.shopState);
    },
    get equippedGun() {
      return getEquippedGun(state.shopState);
    },
    get gear() {
      return state.shopState ? { ...state.shopState.gear } : {};
    },
    get gearModifiers() {
      return getGearModifiers(state.shopState);
    },
    get shopOffers() {
      return getShopOffers(state.shopState, state.deliveryState?.cash ?? 0, {
        seed: state.planet?.seed ?? state.shopState?.seed ?? 0,
      });
    },
    get carPassives() {
      return getCarPassiveModifiers(state.activeCar);
    },
    get unlockedCars() {
      return getUnlockedCarArchetypes(state.metaState);
    },
    get garageOffers() {
      return getGarageOffers(state.activeCar, state.deliveryState?.cash ?? 0, {
        metaState: state.metaState,
      });
    },
    get repairCost() {
      return getRepairCost(state.activeCar);
    },
    get nearbyCarPrompt() {
      return formatNearbyCarPrompt(state.player, state.cars, {
        planetRadius: state.planet.radius,
      });
    },
    get foundGuns() {
      return state.foundGunsState;
    },
    get nearbyFoundGunPrompt() {
      const nearby = findNearbyFoundGun(
        state.foundGunsState,
        { driving: state.driving, player: state.player, car: state.activeCar },
        { planetRadius: state.planet.radius },
      );
      return formatFoundGunPrompt(nearby, state.shopState, {
        backend: inputManager.getActiveBackend(),
      });
    },
    buyShopOffer: (offerKey) => sim.purchaseShopOffer(offerKey),
    openShop: (shop = { key: 'debug:gun-shop', kind: 'gun-shop' }) => sim.openGunShop(shop),
    closeShop: () => sim.closeGunShop(),
    addCash: (amount) => {
      if (!state.deliveryState) return 0;
      state.deliveryState.cash = Math.max(0, (state.deliveryState.cash ?? 0) + amount);
      if (state.menu.screen === 'shop') modals.renderShopModal();
      hud.updateHud(state);
      return state.deliveryState.cash;
    },
    get coins() {
      return state.progression?.coins ?? [];
    },
    get coinCount() {
      return state.progression?.coins?.length ?? 0;
    },
    get coinsCollected() {
      return state.progression?.coinsCollected ?? 0;
    },
    addXp: (amount) => sim.awardXpAndCheckLevelUp(amount),
    choosePerk: (perkId) => sim.selectPerk(perkId),
    rerollPerks: () => sim.rerollPerks(),
    get rerollsUsedInRun() {
      return state.progression?.rerollsUsedInRun ?? 0;
    },
    get rerollCost() {
      return getRerollCost(state.progression?.rerollsUsedInRun ?? 0);
    },
    get synergies() {
      return evaluateSynergies(state.progression, state.shopState).activeIds;
    },
    get synergyEffects() {
      return evaluateSynergies(state.progression, state.shopState).effects;
    },
    get announcedSynergies() {
      return [...(state.progression?.announcedSynergies ?? [])];
    },
    get currentBuild() {
      return formatCurrentBuildSummary({
        progression: state.progression,
        shopState: state.shopState,
        activeCar: state.activeCar,
      });
    },
    get synergyBanner() {
      return hud.getSynergyBannerState?.() ?? null;
    },
    spawnCoin: (pos, value = 2) => {
      if (!state.progression) return null;
      const coin = spawnCoin(state.progression, pos, value);
      combatRenderer.updateCoinMesh(state);
      return coin;
    },
    get freshness() {
      return state.deliveryState?.current?.freshness ?? 1;
    },
    get lastPayout() {
      return state.deliveryState?.lastPayout ?? null;
    },
    get deliveryTarget() {
      return activeDeliveryTarget(state.deliveryState?.current ?? null);
    },
    get deliveryHudText() {
      return deliveryHudText(state.deliveryState?.current ?? null);
    },
    get deliveryModifier() {
      return state.deliveryState?.current?.modifier ?? 'plain';
    },
    get deliveryModifierBadge() {
      return formatDeliveryModifierBadge(state.deliveryState?.current ?? null);
    },
    get hotStreak() {
      return state.deliveryState?.hotStreak ?? 0;
    },
    get hotStreakMultiplier() {
      return hotStreakCashMultiplier(state.deliveryState?.hotStreak ?? 0);
    },
    get hotStreakHud() {
      return formatHotStreakHud(state.deliveryState?.hotStreak ?? 0);
    },
    get compass() {
      return hud.getLatestCompass();
    },
    get beaconVisible() {
      return worldRenderer.isBeaconVisible();
    },
    get hqRestaurant() {
      return state.planet.layout?.towns?.[0]?.restaurant ?? null;
    },
    get breakableProps() {
      return [
        ...(state.planet.layout?.breakableProps ?? []),
        ...state.activeChunkBreakables,
        ...state.activeRoadBreakables,
      ];
    },
    get breakableCount() {
      return countActiveBreakables(state.breakablesState, [
        ...state.activeChunkBreakables,
        ...state.activeRoadBreakables,
      ]);
    },
    get brokenBreakableCount() {
      return state.breakablesState?.brokenCount ?? 0;
    },
    get explosiveBarrels() {
      return state.planet.layout?.explosiveBarrels ?? [];
    },
    get cashCrateClusters() {
      return state.planet.layout?.cashCrateClusters ?? [];
    },
    get spitterTelegraphs() {
      return getActiveSpitterTelegraphs(state.zombieSwarm);
    },
    get bomberFuses() {
      return getActiveBomberFuses(state.zombieSwarm);
    },
    get bossTelegraphs() {
      return getActiveBossTelegraphs(state.zombieSwarm);
    },
    get runEvents() {
      return state.runEvents ?? null;
    },
    get dinnerRush() {
      return state.runEvents?.dinnerRush ?? null;
    },
    get dinnerRushHud() {
      return formatDinnerRushHud(state.runEvents);
    },
    get overtime() {
      return state.runEvents?.overtime ?? null;
    },
    get shiftComplete() {
      return state.runEvents?.shiftComplete ?? null;
    },
    get musicIntensity() {
      return getMusicIntensitySignals(state.runEvents, state.zombieSwarm);
    },
    get boss() {
      return state.zombieSwarm?.zombies?.find((z) => z.type === 'boss' && z.health > 0) ?? null;
    },
    get bossHud() {
      const pos = state.driving ? state.activeCar?.pos : state.player?.pos;
      return formatBossHud(state.zombieSwarm, pos, state.planet?.radius);
    },
    spawnBoss: (opts) => sim.spawnBossNow?.(opts) ?? null,
    cashOutShift: () => sim.cashOutShiftAction?.() ?? false,
    enterOvertime: () => sim.enterOvertimeAction?.() ?? false,
    get chunkPropStream() {
      return state.chunkPropStream;
    },
    get instancedPropMeshes() {
      return worldRenderer.getInstancedPropMeshes();
    },
    sampleHeight: (pos) => sampleTerrainHeight(state.planet.terrain, pos),
    get distFromStart() {
      return greatCircleDistance(
        state.planet.startPos,
        state.driving ? state.activeCar.pos : state.player.pos,
        state.planet.radius,
      );
    },
    get drawCalls() {
      return sceneRig.getDrawCalls();
    },
    get renderInfo() {
      return sceneRig.getRenderInfo?.() ?? { calls: sceneRig.getDrawCalls(), triangles: 0 };
    },
    get qualityTier() {
      return qualityGovernor?.getActiveTier?.() ?? null;
    },
    get qualitySetting() {
      return qualityGovernor?.getSetting?.() ?? state.settings.graphicsQuality;
    },
    get qualityProfile() {
      return qualityGovernor?.getProfile?.() ?? sceneRig.getQualityProfile?.() ?? null;
    },
    setQualitySetting: (next) => {
      if (!qualityGovernor) return null;
      const res = qualityGovernor.setSetting(next);
      state.settings.graphicsQuality = qualityGovernor.getSetting();
      applyQualityProfile?.(res.profile);
      modals.syncGraphicsSettingsUi?.();
      return res;
    },
    get perfHudVisible() {
      return perfHud?.isVisible?.() ?? false;
    },
    get composerAllocated() {
      return sceneRig.isComposerAllocated?.() ?? false;
    },
    get pmremAllocated() {
      return sceneRig.isPmremAllocated?.() ?? false;
    },
    get atmosphere() {
      return sceneRig.getAtmosphereState?.() ?? null;
    },
    get duskFactor() {
      return sceneRig.getDuskFactor?.() ?? 0;
    },
    setAtmospherePhase: (phase, opts) => sceneRig.setAtmospherePhase?.(phase, opts) ?? null,
    get toneMapping() {
      return sceneRig.renderer.toneMapping;
    },
    get shadowMapType() {
      return sceneRig.renderer.shadowMap.type;
    },
    get hitstop() {
      return hitstop ? { ...hitstop } : null;
    },
    get muzzleState() {
      return combatRenderer.getMuzzleState?.() ?? null;
    },
    get heartCues() {
      return hud.getHeartCueState?.() ?? null;
    },
    scene: sceneRig.scene,
  };

  target.__gameDebug = {
    get held() {
      return inputManager.getDesktopHandle().getHeldKeys();
    },
    get desktopState() {
      return {
        throttle: inputManager.desktopState.throttle,
        steerTarget: inputManager.desktopState.steerTarget,
        steer: inputManager.desktopState.steer,
        handbrake: inputManager.desktopState.handbrake,
        action: inputManager.desktopState.action,
      };
    },
    get activeBackend() {
      return inputManager.getActiveBackend();
    },
    get gamepadState() {
      return {
        connected: inputManager.gamepadState.connected,
        nonStandard: inputManager.gamepadState.nonStandard,
        throttle: inputManager.gamepadState.throttle,
        steer: inputManager.gamepadState.steer,
        handbrake: inputManager.gamepadState.handbrake,
        aimActive: inputManager.gamepadState.aimActive,
        fire: inputManager.gamepadState.fire,
      };
    },
    get menu() {
      return { screen: state.menu.screen };
    },
    get car() {
      return {
        vf: state.activeCar?.vf ?? 0,
        vl: state.activeCar?.vl ?? 0,
        speed: Math.hypot(state.activeCar?.vf ?? 0, state.activeCar?.vl ?? 0),
        driftCharge: state.activeCar?.driftCharge ?? 0,
        driftBoostTier: state.activeCar?.driftBoostTier ?? 0,
        boostTier: state.activeCar?.boostTier ?? 0,
        boostTimer: state.activeCar?.boostTimer ?? 0,
      };
    },
    get lastCollision() {
      return state.lastCarCollision ? { ...state.lastCarCollision } : null;
    },
  };
}
