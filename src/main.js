// Thin entry shell & composition root (ticket #114).
// Wires the six domain folders (assets, audio, input, render, ui, game) and
// runs the fixed-timestep rAF loop without embedding game rules or UI builders.
import { registerSW } from 'virtual:pwa-register';
import { loadAssetIndex } from './assets/assetIndex.js';
import { CAR_MODEL_BY_ARCHETYPE } from './assets/carModels.js';
import { createModelLoader } from './assets/modelLoader.js';
import { createSoundEngine } from './audio/audio.js';
import { createAudioFeedbackSubscriber, updateMusicFromState, updateVehicleAudioFromState } from './audio/audioWiring.js';
import { loadCheckpoint } from './game/checkpoint.js';
import { installDebugBridge } from './game/debugBridge.js';
import { createHitstopFeedbackSubscriber, createHitstopState, resetHitstop, stepHitstop } from './game/hitstop.js';
import { FIXED_DT, createRunState } from './game/runState.js';
import { migrateLegacySaves, requestPersistentStorage } from './game/saveData.js';
import { createFeedbackRouter, createSimulation } from './game/simulation.js';
import { terrainSurfacePoint } from './game/terrain.js';
import { createInputManager } from './input/inputManager.js';
import { createRumbleFeedbackSubscriber } from './input/rumble.js';
import { createCameraRig, triggerTieredCameraShake } from './render/cameraRig.js';
import { createCarRenderer } from './render/carRenderer.js';
import { createCombatRenderer, emitHeartRefillPulse, emitZombieKillPop } from './render/combatRenderer.js';
import { createParticleSystem } from './render/effects.js';
import { createGroundMaterial, createRoadMaterials } from './render/materials.js';
import { createQualityGovernor, detectInitialQualityTier, isPerfHudEnabled } from './render/qualityGovernor.js';
import { INITIAL_CAMERA_ALTITUDE, PLANET_GROUND_COLOR, createSceneRig } from './render/sceneRig.js';
import { createTerrainRenderer } from './render/terrainRenderer.js';
import { createBiomeWeatherSystem } from './render/weather.js';
import { createWorldRenderer } from './render/worldRenderer.js';
import { createHud } from './ui/hud.js';
import { createModals } from './ui/modals.js';
import { createPerfHud } from './ui/perfHud.js';

// Chunk-load recovery after a new deploy invalidates old hashed chunks (ADR-0010).
window.addEventListener('vite:preloadError', () => {
  window.location.reload();
});

migrateLegacySaves();
const state = createRunState();
const sfx = createSoundEngine({ settings: state.settings });

const sceneRig = createSceneRig({
  planetRadius: state.planet.radius,
  initialForward: state.planet.playerSpawn.forward,
  getTerrain: () => state.planet.terrain,
});
const groundMat = createGroundMaterial(PLANET_GROUND_COLOR);
const { roadMat, townPadMat } = createRoadMaterials();
const particles = createParticleSystem(sceneRig.scene);
const weather = createBiomeWeatherSystem(sceneRig.scene);
const terrainRenderer = createTerrainRenderer({ scene: sceneRig.scene, groundMat });
const cameraRig = createCameraRig({ camera: sceneRig.camera, scene: sceneRig.scene });
const inputManager = createInputManager({
  state,
  domElement: sceneRig.renderer.domElement,
  camera: sceneRig.camera,
});
const hud = createHud();
const perfHud = createPerfHud();
const hitstop = createHitstopState();
let acc = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    acc = 0;
    resetHitstop(hitstop);
  }
});
const qualityGovernor = createQualityGovernor({
  setting: state.settings.graphicsQuality,
  initialAutoTier: detectInitialQualityTier(sceneRig.getDeviceCapabilities()),
});

let sim = null;
let reloadPwa = () => {};
let applyQualityProfile = () => {};
const syncPerfHudVisibility = () => {
  perfHud.setVisible(isPerfHudEnabled(state.settings.perfHud, window.location.search));
};
const modals = createModals({
  state,
  getActions: () => sim,
  getActiveBackend: () => inputManager.getActiveBackend(),
  getGamepadStatus: () => inputManager.getGamepadStatus(),
  onControlsSettingsChange: () => inputManager.applySettings(state.settings),
  sfx,
  onPwaReload: () => reloadPwa(),
  onGraphicsQualityChange: (next) => {
    const res = qualityGovernor.setSetting(next);
    applyQualityProfile(res.profile);
  },
  onPerfHudChange: syncPerfHudVisibility,
});

inputManager.bindUiLifecycle({ getSim: () => sim, modals });

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    modals.markPwaNeedsRefresh();
  },
  onOfflineReady() {},
});
reloadPwa = () => updateSW(true);

const assetBaseUrl = import.meta.env?.BASE_URL ?? '/';
const assetIndex = await loadAssetIndex();
sceneRig.setAssetIndex(assetIndex, assetBaseUrl);
const modelLoader = createModelLoader({ assetIndex, baseUrl: assetBaseUrl, onProgress: modals.updateLoadingProgress });

const worldRenderer = createWorldRenderer({
  scene: sceneRig.scene, roadMat, townPadMat,
  registerAssetConsumer: modelLoader.registerAssetConsumer,
  getDuskFactor: sceneRig.getDuskFactor,
});
const carRenderer = createCarRenderer({
  scene: sceneRig.scene, particles, getState: () => state,
  registerAssetConsumer: modelLoader.registerAssetConsumer,
  getDuskFactor: sceneRig.getDuskFactor,
});
const combatRenderer = createCombatRenderer({
  scene: sceneRig.scene,
  registerAssetConsumer: modelLoader.registerAssetConsumer,
  getState: () => state,
});

applyQualityProfile = (profile) => {
  sceneRig.setQualityProfile(profile);
  terrainRenderer.setLambertMode(profile.lambertStatic);
  worldRenderer.setQualityProfile(profile);
  carRenderer.setQualityProfile(profile);
  particles.setParticleScale(profile.particleScale);
  weather.setQualityProfile(profile);
  sfx.setQualityTier(profile.tier);
};
applyQualityProfile(qualityGovernor.getProfile());
syncPerfHudVisibility();

async function ensureTier1BeforePlay() {
  if (modelLoader.isTier1Ready()) return;
  modals.setLoadingOverlayVisible(true);
  try {
    await modelLoader.waitForTier1();
  } finally {
    modals.setLoadingOverlayVisible(false);
  }
}

// Semantic feedback router: decouples simulation from audio, VFX, camera shake, and UI.
const feedback = createFeedbackRouter([
  createAudioFeedbackSubscriber(sfx, state),
  createRumbleFeedbackSubscriber({
    getSettings: () => state.settings,
    getActiveBackend: () => inputManager.getActiveBackend(),
    getGamepadIndex: () => inputManager.gamepadState.activeIndex,
    getGamepads: () => inputManager.getGamepadHandle().getGamepads(),
  }),
  carRenderer.createFeedbackSubscriber({
    getActiveBackend: () => inputManager.getActiveBackend(),
  }),
  createHitstopFeedbackSubscriber({ hitstop, getSettings: () => state.settings }),
  {
    onShot({ driving, gun }) {
      combatRenderer.triggerMuzzleFlash({ driving, gun });
    },
    onZombieHit({ pos, altitude }) {
      const pt = terrainSurfacePoint(state.planet.terrain, pos, altitude);
      particles.spawnSmoke(pt.x, pt.y, pt.z, pos);
    },
    onZombieKilled(payload) {
      emitZombieKillPop(particles, state.planet.terrain, payload);
    },
    onExplosion({ pos, radius }) {
      const ept = terrainSurfacePoint(state.planet.terrain, pos, 0.8);
      particles.spawnPop(ept.x, ept.y, ept.z, pos, 0xf97316, 12);
      particles.spawnDecalRing(ept.x, ept.y, ept.z, pos, { color: 0xff6b4a, endRadius: radius ?? 5.5, critical: true });
    },
    onBreakableSmash({ broken }) {
      for (const hit of broken) {
        worldRenderer.hideBreakableProp(hit.prop.id);
        const bpt = terrainSurfacePoint(state.planet.terrain, hit.prop.pos, 0.55);
        particles.spawnPop(bpt.x, bpt.y, bpt.z, hit.prop.pos, hit.tint, 8);
      }
    },
    onCoinPickup({ pos }) {
      const cpt = terrainSurfacePoint(state.planet.terrain, pos, 0.7);
      particles.spawnSparkle(cpt.x, cpt.y, cpt.z, pos, 0xfbbf24, 6);
    },

    onHeartLoss({ pos }) {
      hud.triggerHeartLoss();
      triggerTieredCameraShake(state.cameraShake, 'heart', {
        settings: state.settings,
        activeBackend: inputManager.getActiveBackend(),
      });
      const hpt = terrainSurfacePoint(state.planet.terrain, pos, 1.0);
      particles.spawnSmoke(hpt.x, hpt.y, hpt.z, pos);
    },
    onHeartRefill({ pos }) {
      hud.triggerHeartRefill();
      emitHeartRefillPulse(particles, state.planet.terrain, pos ?? state.activeCar.pos, state.settings);
    },
    onFoundGunSwap({ spot }) {
      combatRenderer.refreshFoundGunVisualById(spot.id, spot);
      const pt = terrainSurfacePoint(state.planet.terrain, spot.pos, 1.3);
      particles.spawnSparkle(pt.x, pt.y, pt.z, spot.pos, 0xfbbf24, 8);
    },
    onDeliveryEvent({ pos }) {
      const pt = terrainSurfacePoint(state.planet.terrain, pos, 1.0);
      particles.spawnSmoke(pt.x, pt.y, pt.z, pos);
      worldRenderer.syncDeliveryMarkers(state);
    },
    onSynergyActivated({ synergy }) { hud.triggerSynergyBanner(synergy); },
    onShiftComplete(payload) {
      hud.triggerShiftCompleteBanner(payload);
      const anchor = payload?.pos ?? (state.driving ? state.activeCar.pos : state.player.pos);
      const pt = terrainSurfacePoint(state.planet.terrain, anchor, 1.4);
      particles.spawnSparkle(pt.x, pt.y, pt.z, anchor, 0xfbbf24, 14);
    },
    onEquippedGunChange() {
      combatRenderer.syncEquippedBlasterModel(state.shopState);
    },
    onUiRefresh({ kind, summary }) {
      if (kind === 'hud') hud.updateHud(state);
      else if (kind === 'shop') modals.renderShopModal();
      else if (kind === 'perk') modals.renderPerkModal();
      else if (kind === 'spendStars') modals.renderSpendStarsScreen();
      else if (kind === 'runOver') {
        modals.renderRunOverSummary(summary);
        void requestPersistentStorage({ userInitiated: false });
      } else if (kind === 'settings') {
        inputManager.applySettings(state.settings);
        sfx.applySettings(state.settings);
        const res = qualityGovernor.setSetting(state.settings.graphicsQuality);
        applyQualityProfile(res.profile);
        syncPerfHudVisibility();
        modals.syncSettingsUi();
      } else if (kind === 'menu') {
        modals.renderMenu();
      } else if (kind === 'resetConfirm') {
        modals.syncResetConfirmUi();
      }
    },
  },
]);

sim = createSimulation({
  state,
  feedback,
  getHorizonDist: () => sceneRig.getHorizonDistance(),
  ensureTier1BeforePlay,
  onScreenChange: [
    ({ prev, next }) => {
      inputManager.setMenuScreen(prev, next);
      modals.renderMenu();
    },
  ],
  onPlanetReset: [
    ({ anchorPos }) => {
      acc = 0;
      inputManager.resetAllInputs();
      const qReset = qualityGovernor.resetForNewRun();
      if (qReset.changed) applyQualityProfile(qReset.profile);
      cameraRig.reset();
      carRenderer.resetTransients();
      resetHitstop(hitstop);
      hud.resetHeartCues();
      combatRenderer.resetCombatVisuals();
      particles.clear();
      weather.reset();
      sceneRig.resetSky();
      sceneRig.resetSunReference(state.driving ? state.activeCar.forward : state.player.forward);
      combatRenderer.clearShotMeshes();
      terrainRenderer.clearTerrainChunks();
      worldRenderer.clearWorldFeatures(state);
      combatRenderer.clearFoundGunMeshes();
      carRenderer.clearCarMeshes();
      worldRenderer.syncDeliveryMarkers(state);
      worldRenderer.updateBeaconVisibility(state, anchorPos, INITIAL_CAMERA_ALTITUDE);
      terrainRenderer.syncTerrainChunks(state.planet, anchorPos, true);
      worldRenderer.syncWorldFeatures(state, anchorPos, terrainRenderer.getActiveChunkIdSet());
      combatRenderer.syncFoundGunMeshes(state, anchorPos, performance.now() / 1000);
      carRenderer.syncCarMeshes(state, anchorPos);
      combatRenderer.updateZombieMesh(state, 0);
      combatRenderer.updateCoinMesh(state);
      combatRenderer.updateHazardVisuals(state, 0);
    },
  ],
});

modals.renderMenu();
sim.applyPlanet();

const savedCp = loadCheckpoint();
const checkpointCarAsset = savedCp?.car?.archetype
  ? CAR_MODEL_BY_ARCHETYPE[savedCp.car.archetype]
  : null;
modelLoader.startTieredLoading({ checkpointCarAsset });

installDebugBridge(window, {
  state,
  sim,
  inputManager,
  sceneRig,
  terrainRenderer,
  worldRenderer,
  combatRenderer,
  hud,
  modals,
  qualityGovernor,
  applyQualityProfile,
  perfHud,
  weather,
  hitstop,
});

// Fixed-timestep simulation loop; render at display refresh rate.
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const rawDtMs = now - last;
  let elapsed = rawDtMs / 1000;
  last = now;
  const govRes = qualityGovernor.recordFrame(rawDtMs, { playing: state.menu.screen === 'playing' });
  if (govRes.changed) applyQualityProfile(govRes.profile);
  if (elapsed > 0.25) elapsed = 0.25; // tab-back guard
  const hitstopStep = stepHitstop(hitstop, elapsed, {
    screen: state.menu.screen,
    reducedMotion: Boolean(state.settings?.reducedMotion),
  });
  if (state.menu.screen !== 'playing') acc = 0;
  else if (!hitstopStep.frozen) acc += elapsed;
  inputManager.pollGamepad();
  const backend = inputManager.getBackend();
  if (acc >= FIXED_DT) {
    backend.preFrame();
  }
  while (acc >= FIXED_DT) {
    backend.step(FIXED_DT);
    const cmd = backend.commands();
    const res = sim.stepSimulation(cmd, FIXED_DT, {
      activeBackend: inputManager.getActiveBackend(),
      clearAction: backend.clearAction,
      clearJump: backend.clearJump,
    });
    if (res.halted || hitstop.remaining > 0) {
      acc = 0;
      break;
    }
    acc -= FIXED_DT;
  }

  const frameCmd = backend.commands();
  const activeBackend = inputManager.getActiveBackend();
  hud.updateHeartCues(state, elapsed);
  hud.updatePromptsAndTouchHud(state, backend, activeBackend, inputManager.touchState);
  combatRenderer.updatePlayerAndGunVisuals(state, frameCmd, elapsed);
  carRenderer.updateCarVisualsFrame(state, frameCmd, elapsed);
  updateVehicleAudioFromState(sfx, state, frameCmd);
  updateMusicFromState(sfx, state);
  particles.update(elapsed);

  const { focus, camAltitude } = cameraRig.updateCamera(state, activeBackend, elapsed);
  worldRenderer.updateBeaconVisibility(state, focus.pos, camAltitude);
  terrainRenderer.syncTerrainChunks(state.planet, focus.pos, false);
  worldRenderer.syncWorldFeatures(state, focus.pos, terrainRenderer.getActiveChunkIdSet());
  worldRenderer.updateWorldAnimations(elapsed);
  weather.update(elapsed, focus.pos, state.planet.terrain, state.planet.seed);
  combatRenderer.syncFoundGunMeshes(state, focus.pos, now / 1000);
  carRenderer.syncCarMeshes(state, focus.pos);

  backend.preFrame();
  hud.updateReticle(state, backend, sceneRig.camera, activeBackend);
  combatRenderer.updateShotMeshes(state);
  combatRenderer.updateZombieMesh(state, now * 0.001);
  combatRenderer.updateCoinMesh(state, now * 0.001);
  combatRenderer.updateHazardVisuals(state, now * 0.001);
  hud.updateHud(state);

  sceneRig.updateAtmosphere(elapsed, focus);
  sceneRig.updateContactBlobs(state);
  sceneRig.render(elapsed);
  if (perfHud.isVisible()) {
    const info = sceneRig.getRenderInfo();
    perfHud.update(now, {
      ...qualityGovernor.getStats(),
      tier: qualityGovernor.getActiveTier(),
      setting: qualityGovernor.getSetting(),
      drawCalls: info.calls,
      triangles: info.triangles,
      zombies: state.zombieSwarm.zombies.length,
      particles: particles.getActiveCount(),
    });
  }
}

requestAnimationFrame(frame);
