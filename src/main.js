// Render shell: three.js scene, GLB loading, test plain, follow camera.
// All game rules live in the logic layer (src/); this file stays thin.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { registerSW } from 'virtual:pwa-register';
import { loadAssetIndex } from './assetIndex.js';
import { TIER_1_ASSETS, createAssetLoader } from './assetLoader.js';
import {
  cameraOffsetFor,
  createInputSelector,
  activeBackend as resolveActiveBackend,
  recordInputAndResetInactive,
  setControlsSettingAndResetInactive,
  syncInputForMenuTransition,
  bindHudButtonClick,
  loadControlsSetting,
  saveControlsSetting,
} from './input.js';
import { resolveGunAimOnSphere } from './aim.js';
import { createTouchState, resetTouchState, touchBackend, handbrakeButtonBackend, touchToCommands } from './touchControls.js';
import { aimStickBackend } from './aimStick.js';
import {
  createDesktopState,
  resetDesktopState,
  desktopBackend,
  stepDesktopState,
  desktopToCommands,
} from './desktopControls.js';
import { HEARTS_MAX, resetPlayerHearts, createPlayerOnSphere, stepPlayerOnSphere, stepVertical } from './player.js';
import {
  BASE_CAR_STATS,
  ENTER_RADIUS,
  createCarOnSphere,
  createFoundCarOnSphere,
  stepCarOnSphere,
  findNearestEnterableCar,
  exitCarOnSphere,
  tryEnterCarOnSphere,
} from './carModel.js';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats, CAR_GUN_ASSET, CAR_GUN_NOSE_OFFSET, CAR_GUN_HEIGHT } from './carModels.js';
import {
  TOWN_BUILDING_ASSETS,
  COUNTRYSIDE_PROP_ASSETS,
  TOWN_PAD_RADIUS,
  isOnRoad,
  distanceToRoadSegment,
  buildRoadRibbonData,
  buildTownStreetsData,
} from './planetGenerator.js';
import {
  DROP_OFF_RADIUS,
  isInDropOffZone,
  resolveCarYardCollision,
  resolvePlayerYardCollision,
} from './yard.js';
import {
  PICKUP_RADIUS,
  STARS_FRESH_THRESHOLD,
  createDeliveryState,
  stepDelivery,
  activeDeliveryTarget,
  deliveryHudText,
} from './delivery.js';
import {
  BEACON_HEIGHT,
  computeCompass,
  formatDistance,
  compassScreenPosition,
  isBeaconVisibleOverHorizon,
} from './navigation.js';
import {
  ZOMBIE_ASSET,
  ZOMBIE_CAP,
  ZOMBIE_TYPES,
  GUN_BASE_DAMAGE,
  RADAR_RANGE,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
  applyGunHitsToZombies,
  computeRadarBlips,
} from './zombies.js';
import { reticlePointOnSphere, rayTargetHitOnSphere } from './reticle.js';
import {
  carVelocityOnSphere,
  createGunState,
  stepGun,
  tryFireVolleyOnSphere,
  resetGunBurst,
  stepGunBurstOnSphere,
  stepProjectilesOnSphere,
  detectHitsOnSphere,
} from './gun.js';
import {
  stepPlayerHearts,
  stepCarDamage,
  resolveCarObstacleCollision,
  formatHealthHud,
} from './survival.js';
import {
  ALL_BREAKABLE_ASSETS,
  createBreakablesState,
  isBreakableBroken,
  countActiveBreakables,
  resolveCarBreakableCollisions,
} from './breakables.js';
import { getAllBiomeAssetKeys } from './biomeAssets.js';
import {
  createChunkPropStream,
  syncChunkPropStream,
  collectActiveChunkProps,
  clearChunkPropStream,
} from './chunkPropStream.js';
import {
  COIN_ASSET,
  COIN_MAX_COUNT,
  createProgressionState,
  addXp,
  choosePerk,
  getPerkModifiers,
  applyCarSpeedPerk,
  applyCarHealthPerk,
  applyExtraHeartPerk,
  xpForZombieKill,
  spawnCoin,
  maybeDropCoin,
  collectCoins,
  formatLevelHud,
} from './progression.js';
import {
  GUN_CATALOG,
  createShopState,
  getEquippedGun,
  getGunById,
  resolveGunId,
  getGearModifiers,
  applyCarGear,
  getShopOffers,
  buyShopOffer,
  findStoppedShop,
  formatGunHud,
} from './shop.js';
import {
  FOUND_GUN_PEDESTAL_ASSET,
  createFoundGunsState,
  findNearbyFoundGun,
  swapFoundGun,
  formatFoundGunPrompt,
  resolveFoundGunAction,
} from './foundGuns.js';
import {
  getGarageOffers,
  buyGarageCar,
  getRepairCost,
  getMechanicOffers,
  repairCar,
  formatNearbyCarPrompt,
} from './garage.js';
import {
  createMenuState,
  play,
  resumeRun,
  leavePlay,
  endRun,
  driveAgain,
  openLevelUp,
  closeLevelUp,
  openShop,
  closeShop,
  pause,
  resume,
  abandonRun,
  openSettings,
  closeSettings,
  openSpendStars,
  closeSpendStars,
} from './menus.js';
import {
  loadSettings,
  setSoundEnabled,
  setCameraShakeEnabled,
  createCameraShake,
  triggerCameraShake,
  stepCameraShake,
  createResetConfirmation,
  requestReset,
  cancelReset,
  confirmReset,
} from './settings.js';
import {
  createMetaState,
  loadMetaState,
  earnStars,
  recordRunCareer,
  getPassiveUpgradeOffers,
  buyPassiveUpgrade,
  getPassiveModifiers,
  formatCareerLine,
  buildRunSummary,
} from './metaProgression.js';
import {
  createCheckpointSnapshot,
  saveCheckpoint,
  loadCheckpoint,
  hasCheckpoint,
  clearCheckpoint,
  shouldSaveCheckpointForDeliveryEvent,
  restoreCarFromCheckpoint,
  restoreDeliveryFromCheckpoint,
} from './checkpoint.js';
import { createPlanet, planetDebugLine } from './planet.js';
import {
  CHUNK_LOAD_RADIUS,
  CHUNK_DROP_RADIUS,
  sampleTerrainHeight,
  sampleTerrainNormal,
  terrainSurfacePoint,
  updateChunkRing,
  buildChunkGeometryData,
} from './terrain.js';
import {
  normalize,
  surfacePoint,
  localFrame,
  rotateInTangentPlane,
  moveOnSphere,
  greatCircleDistance,
  signedTangentAngle,
  horizonDistance,
  intersectSphereRay,
} from './sphere.js';
import { computePixelRatio } from './mobile.js';
import { createSoundEngine } from './audio.js';
import { createCharacterAnimator, findCarWheels, updateCarVisuals } from './animations.js';
import { createParticleSystem } from './effects.js';

const FIXED_DT = 1 / 60;

// The world Play opens (ADR-0004, ticket #43): a seeded hilly spherical Planet
// of radius 1,500 m, generated fresh from a new Seed on every Run.
function freshSeed() {
  return (Math.floor(Math.random() * 0x100000000) >>> 0);
}
let planet = createPlanet({ seed: freshSeed() });

// Menus (ticket #15): the screen machine is pure (src/menus.js); the shell
// renders the DOM overlays and forwards clicks. The sim only steps while
// the test plain is being played.
let menu = createMenuState();
const titleEl = document.getElementById('title-screen');
const perkScreenEl = document.getElementById('perk-screen');
const perkTitleEl = document.getElementById('perk-title');
const perkChoicesEl = document.getElementById('perk-choices');
const shopScreenEl = document.getElementById('shop-screen');
const shopTitleEl = document.getElementById('shop-title');
const shopCashEl = document.getElementById('shop-cash');
const shopChoicesEl = document.getElementById('shop-choices');
const shopCloseEl = document.getElementById('shop-close');
const foundCarPromptEl = document.getElementById('found-car-prompt');
const foundGunPromptEl = document.getElementById('found-gun-prompt');
const gunNameEl = document.getElementById('gun-name');
const runOverEl = document.getElementById('run-over-screen');
const runOverListEl = document.getElementById('run-over-list');
const spendStarsScreenEl = document.getElementById('spend-stars-screen');
const spendStarsBalanceEl = document.getElementById('spend-stars-balance');
const spendStarsCareerEl = document.getElementById('spend-stars-career');
const spendStarsChoicesEl = document.getElementById('spend-stars-choices');
const pauseScreenEl = document.getElementById('pause-screen');
const settingsScreenEl = document.getElementById('settings-screen');
const pauseBtnEl = document.getElementById('pause-btn');
const pauseResumeEl = document.getElementById('pause-resume');
const pauseSettingsEl = document.getElementById('pause-settings');
const pauseAbandonEl = document.getElementById('pause-abandon');
const titleSettingsEl = document.getElementById('title-settings');
const settingsCloseEl = document.getElementById('settings-close');
const settingSoundEl = document.getElementById('setting-sound');
const settingShakeEl = document.getElementById('setting-shake');
const settingResetEl = document.getElementById('setting-reset');
const resetConfirmRowEl = document.getElementById('reset-confirm-row');
const settingResetConfirmEl = document.getElementById('setting-reset-confirm');
const settingResetCancelEl = document.getElementById('setting-reset-cancel');
const leaveEl = document.getElementById('leave-level');
const resumeRunBtn = document.getElementById('resume-run');
const loadingOverlayEl = document.getElementById('loading-overlay');
const loadingBarTrackEl = document.getElementById('loading-bar-track');
const loadingBarFillEl = document.getElementById('loading-bar-fill');
const loadingBarTextEl = document.getElementById('loading-bar-text');
const pwaUpdateBannerEl = document.getElementById('pwa-update-banner');
const pwaReloadBtnEl = document.getElementById('pwa-reload-btn');

// Chunk-load recovery after a new deploy invalidates old hashed chunks (ADR-0010).
window.addEventListener('vite:preloadError', () => {
  window.location.reload();
});

let pwaNeedsRefresh = false;
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    pwaNeedsRefresh = true;
    syncPwaUpdateBanner();
  },
  onOfflineReady() {},
});

function syncPwaUpdateBanner() {
  if (!pwaUpdateBannerEl) return;
  const canPrompt =
    menu.screen === 'title' || menu.screen === 'paused' || menu.screen === 'runOver';
  pwaUpdateBannerEl.hidden = !(pwaNeedsRefresh && canPrompt);
}

if (pwaReloadBtnEl) {
  pwaReloadBtnEl.addEventListener('click', () => {
    updateSW(true);
  });
}

let tier1Ready = false;
let tier1Promise = Promise.resolve();
let runStartPending = false;

function updateLoadingProgress({ percent }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (loadingBarTrackEl) loadingBarTrackEl.setAttribute('aria-valuenow', String(clamped));
  if (loadingBarFillEl) loadingBarFillEl.style.width = `${clamped}%`;
  if (loadingBarTextEl) loadingBarTextEl.textContent = `${clamped}%`;
}

async function ensureTier1BeforePlay() {
  if (tier1Ready) return;
  if (loadingOverlayEl) loadingOverlayEl.hidden = false;
  try {
    await tier1Promise;
  } finally {
    if (loadingOverlayEl) loadingOverlayEl.hidden = true;
  }
}

const settings = loadSettings();
const resetConfirm = createResetConfirmation();
const cameraShake = createCameraShake();

// Persistent Stars, Passive Upgrades, and career totals (ticket #54).
const metaState = loadMetaState();
let runDistanceDriven = 0;
let runCashEarned = 0;
let lastHitByZombieType = null;
let lastRunSummary = null;

function syncResetConfirmUi() {
  if (resetConfirmRowEl) resetConfirmRowEl.hidden = !resetConfirm.pending;
}

function renderRunOverSummary(summary) {
  if (!runOverListEl || !summary) return;
  runOverListEl.innerHTML = '';
  for (const item of summary.items) {
    const row = document.createElement('div');
    row.className = 'run-over-item';
    row.dataset.summaryKey = item.key;
    const dt = document.createElement('dt');
    dt.textContent = item.label;
    const dd = document.createElement('dd');
    dd.textContent = item.value;
    row.appendChild(dt);
    row.appendChild(dd);
    runOverListEl.appendChild(row);
  }
}

function renderSpendStarsScreen() {
  if (spendStarsBalanceEl) spendStarsBalanceEl.textContent = `★ ${metaState.stars}`;
  if (spendStarsCareerEl) spendStarsCareerEl.textContent = formatCareerLine(metaState);
  if (!spendStarsChoicesEl) return;
  spendStarsChoicesEl.innerHTML = '';
  for (const offer of getPassiveUpgradeOffers(metaState)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'upgrade-card';
    btn.dataset.upgradeId = offer.id;
    btn.disabled = !offer.affordable;
    const header = document.createElement('div');
    header.className = 'perk-card-header';
    const nameEl = document.createElement('span');
    nameEl.className = 'perk-card-name';
    nameEl.textContent = offer.name;
    const costEl = document.createElement('span');
    costEl.className = 'upgrade-card-cost';
    costEl.textContent = offer.maxed ? 'MAX' : `★ ${offer.cost}`;
    header.appendChild(nameEl);
    header.appendChild(costEl);
    const rankEl = document.createElement('span');
    rankEl.className = 'perk-card-level';
    rankEl.textContent = `Rank ${offer.rank} / ${offer.maxRank}`;
    const descEl = document.createElement('span');
    descEl.className = 'perk-card-desc';
    descEl.textContent = offer.description;
    btn.appendChild(header);
    btn.appendChild(rankEl);
    btn.appendChild(descEl);
    btn.addEventListener('click', () => {
      const res = buyPassiveUpgrade(metaState, offer.id);
      if (res.bought) {
        sfx.pickup();
        renderSpendStarsScreen();
      }
    });
    spendStarsChoicesEl.appendChild(btn);
  }
}

let lastMenuScreen = menu.screen;
let inputResetters = { desktop: () => {}, touch: () => {} };

function renderMenu() {
  const prevScreen = lastMenuScreen;
  lastMenuScreen = menu.screen;
  syncInputForMenuTransition(prevScreen, menu.screen, inputResetters, { document });
  document.body.dataset.screen = menu.screen;
  titleEl.hidden = menu.screen !== 'title';
  if (resumeRunBtn) resumeRunBtn.hidden = menu.screen !== 'title' || !hasCheckpoint();
  if (pauseScreenEl) pauseScreenEl.hidden = menu.screen !== 'paused';
  if (settingsScreenEl) settingsScreenEl.hidden = menu.screen !== 'settings';
  if (perkScreenEl) perkScreenEl.hidden = menu.screen !== 'levelUp';
  if (shopScreenEl) shopScreenEl.hidden = menu.screen !== 'shop';
  if (runOverEl) runOverEl.hidden = menu.screen !== 'runOver';
  if (spendStarsScreenEl) spendStarsScreenEl.hidden = menu.screen !== 'spendStars';
  leaveEl.hidden = menu.screen !== 'playing';
  if (menu.screen !== 'settings' && resetConfirm.pending) {
    cancelReset(resetConfirm);
    syncResetConfirmUi();
  }
  syncPwaUpdateBanner();
}

function finalizeRunSummary(causeOfDeath) {
  const delivered = deliveryState?.completedCount ?? 0;
  const starsEarned = deliveryState?.stars ?? 0;
  recordRunCareer(metaState, {
    deliveriesCompleted: delivered,
    runTime: zombieSwarm?.runTime ?? 0,
    zombiesDestroyed: zombieSwarm?.killedCount ?? 0,
  });
  lastRunSummary = buildRunSummary({
    deliveriesCompleted: delivered,
    distanceDriven: runDistanceDriven,
    zombiesDestroyed: zombieSwarm?.killedCount ?? 0,
    cashEarned: runCashEarned,
    driverLevel: progression?.level ?? 1,
    starsEarned,
    causeOfDeath,
  });
  renderRunOverSummary(lastRunSummary);
}

function openPauseMenu() {
  if (menu.screen !== 'playing') return;
  menu = pause(menu);
  renderMenu();
}

function resumeFromPause() {
  if (menu.screen !== 'paused') return;
  menu = resume(menu);
  renderMenu();
}

function openSettingsMenu() {
  menu = openSettings(menu);
  cancelReset(resetConfirm);
  syncResetConfirmUi();
  renderMenu();
}

function closeSettingsMenu() {
  if (menu.screen !== 'settings') return;
  cancelReset(resetConfirm);
  syncResetConfirmUi();
  menu = closeSettings(menu);
  renderMenu();
}

function abandonCurrentRun() {
  if (menu.screen !== 'paused' && menu.screen !== 'playing') return;
  clearCheckpoint();
  menu = abandonRun(menu);
  finalizeRunSummary('abandoned');
  renderMenu();
}

function persistRunCheckpoint() {
  if (!planet || !deliveryState || !activeCar || !zombieSwarm) return false;
  const snapshot = createCheckpointSnapshot({
    seed: planet.seed,
    runTime: zombieSwarm.runTime,
    killedCount: zombieSwarm.killedCount,
    runDistanceDriven,
    runCashEarned,
    driving,
    player,
    car: activeCar,
    delivery: deliveryState,
    progression,
    shop: shopState,
    foundGuns: foundGunsState,
  });
  return saveCheckpoint(snapshot);
}

// Play or Drive Again opens a freshly seeded hilly Planet (tickets #43, #50, #55):
// new Seed per Run, terrain rebuilt, bodies reset at HQ with full Hearts,
// and Delivery 1 checkpoint saved immediately.
async function startFreshRun(transition) {
  if (runStartPending) return;
  runStartPending = true;
  try {
    await ensureTier1BeforePlay();
    menu = transition(menu);
    planet = createPlanet({ seed: freshSeed() });
    applyPlanet();
    persistRunCheckpoint();
    renderMenu();
  } finally {
    runStartPending = false;
  }
}

// Resume Run restores the last Delivery-start checkpoint (ticket #55).
async function resumeSavedRun() {
  if (runStartPending) return false;
  const cp = loadCheckpoint();
  if (!cp) return false;
  runStartPending = true;
  try {
    await ensureTier1BeforePlay();
    menu = resumeRun(menu);
    planet = createPlanet({ seed: cp.seed });
    applyPlanet(cp);
    renderMenu();
    return true;
  } finally {
    runStartPending = false;
  }
}

document.getElementById('play').addEventListener('click', () => startFreshRun(play));
if (resumeRunBtn) {
  resumeRunBtn.addEventListener('click', () => resumeSavedRun());
}
const openSpendStarsScreen = () => {
  menu = openSpendStars(menu);
  renderSpendStarsScreen();
  renderMenu();
};
const titleSpendStarsBtn = document.getElementById('title-spend-stars');
if (titleSpendStarsBtn) titleSpendStarsBtn.addEventListener('click', openSpendStarsScreen);
const spendStarsBtn = document.getElementById('spend-stars');
if (spendStarsBtn) spendStarsBtn.addEventListener('click', openSpendStarsScreen);
const spendStarsBackBtn = document.getElementById('spend-stars-back');
if (spendStarsBackBtn) {
  spendStarsBackBtn.addEventListener('click', () => {
    menu = closeSpendStars(menu);
    renderMenu();
  });
}
const spendStarsDriveBtn = document.getElementById('spend-stars-drive');
if (spendStarsDriveBtn) {
  spendStarsDriveBtn.addEventListener('click', () => startFreshRun(driveAgain));
}
const driveAgainBtn = document.getElementById('drive-again');
if (driveAgainBtn) {
  driveAgainBtn.addEventListener('click', () => startFreshRun(driveAgain));
}
bindHudButtonClick(leaveEl, () => {
  menu = leavePlay(menu);
  renderMenu();
});

const sfx = createSoundEngine();
const muteBtn = document.getElementById('mute-btn');

function syncSettingsUi() {
  sfx.setMuted(!settings.sound);
  if (muteBtn) muteBtn.textContent = settings.sound ? '🔊' : '🔇';
  if (settingSoundEl) {
    settingSoundEl.textContent = settings.sound ? 'On' : 'Off';
    settingSoundEl.setAttribute('aria-pressed', String(settings.sound));
  }
  if (settingShakeEl) {
    settingShakeEl.textContent = settings.cameraShake ? 'On' : 'Off';
    settingShakeEl.setAttribute('aria-pressed', String(settings.cameraShake));
  }
}
syncSettingsUi();

bindHudButtonClick(muteBtn, () => {
  setSoundEnabled(settings, !settings.sound);
  syncSettingsUi();
});
if (pauseBtnEl) {
  pauseBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  bindHudButtonClick(pauseBtnEl, openPauseMenu);
}
if (pauseResumeEl) pauseResumeEl.addEventListener('click', resumeFromPause);
if (pauseSettingsEl) pauseSettingsEl.addEventListener('click', openSettingsMenu);
if (pauseAbandonEl) pauseAbandonEl.addEventListener('click', abandonCurrentRun);
if (titleSettingsEl) titleSettingsEl.addEventListener('click', openSettingsMenu);
if (settingsCloseEl) settingsCloseEl.addEventListener('click', closeSettingsMenu);
if (settingSoundEl) {
  settingSoundEl.addEventListener('click', () => {
    setSoundEnabled(settings, !settings.sound);
    syncSettingsUi();
  });
}
if (settingShakeEl) {
  settingShakeEl.addEventListener('click', () => {
    setCameraShakeEnabled(settings, !settings.cameraShake);
    syncSettingsUi();
  });
}
if (settingResetEl) {
  settingResetEl.addEventListener('click', () => {
    requestReset(resetConfirm);
    syncResetConfirmUi();
  });
}
if (settingResetCancelEl) {
  settingResetCancelEl.addEventListener('click', () => {
    cancelReset(resetConfirm);
    syncResetConfirmUi();
  });
}
if (settingResetConfirmEl) {
  settingResetConfirmEl.addEventListener('click', () => {
    confirmReset(resetConfirm, globalThis.localStorage, () => {
      clearCheckpoint();
      const freshMeta = createMetaState();
      metaState.stars = freshMeta.stars;
      metaState.upgrades = freshMeta.upgrades;
      metaState.career = freshMeta.career;
      if (deliveryState) deliveryState.stars = 0;
      renderSpendStarsScreen();
      updateHud();
    });
    syncResetConfirmUi();
  });
}
addEventListener('pointerdown', () => sfx.unlock(), { once: true });
addEventListener('keydown', () => sfx.unlock(), { once: true });
renderMenu();

// The Planet's palette: daytime sky over neutral triplanar ground detail
// (multiplied by per-vertex Biome colors from src/terrain.js). Fog ends at
// the geometric horizon (updated each frame from camera altitude and Planet radius).
const PLANET_SKY_COLOR = 0x87ceeb;
const PLANET_GROUND_COLOR = '#e8e8e8';
const INITIAL_CAMERA_ALTITUDE = 8;
const INITIAL_HORIZON = horizonDistance(INITIAL_CAMERA_ALTITUDE, planet.radius);
const scene = new THREE.Scene();
scene.background = new THREE.Color(PLANET_SKY_COLOR);
scene.fog = new THREE.Fog(PLANET_SKY_COLOR, INITIAL_HORIZON * 0.45, INITIAL_HORIZON);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 1500);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(computePixelRatio(devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

// Daytime lighting: sun + soft sky fill. Shadow budget (ticket #6): one
// directional light with a 1024px map in a tight 90 m box - the cheapest
// shadow setup that still reads at street scale.
const sun = new THREE.DirectionalLight(0xfff2d0, 2.2);
// Where the sun sits relative to the point it lights. Fixed, so the shadow
// camera keeps one orientation and the texel snapping below holds.
const SUN_OFFSET = new THREE.Vector3(30, 50, 20);
sun.position.copy(SUN_OFFSET);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -45;
sun.shadow.camera.right = 45;
sun.shadow.camera.top = 45;
sun.shadow.camera.bottom = -45;
sun.shadow.camera.far = 150;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun);
scene.add(sun.target); // the shadow rig below moves it every frame
const hemiLight = new THREE.HemisphereLight(0xbfe3ff, 0x8a9a6a, 1.0);
scene.add(hemiLight);

// Reusable scratch vectors/matrix for placing objects in the local ground frame.
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _left = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const SHADOW_TEXEL_SIZE = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
const shadowRight = new THREE.Vector3();
const shadowUp = new THREE.Vector3();

function setSurfaceQuaternion(obj, surfaceUp, forward) {
  const frame = localFrame(surfaceUp, forward);
  _left.set(-frame.right.x, -frame.right.y, -frame.right.z);
  _up.set(frame.up.x, frame.up.y, frame.up.z);
  _fwd.set(frame.forward.x, frame.forward.y, frame.forward.z);
  _basis.makeBasis(_left, _up, _fwd);
  obj.quaternion.setFromRotationMatrix(_basis);
}

function orientOnTerrain(obj, pos, forward, altitude = 0, alignToSlope = false) {
  const pt = terrainSurfacePoint(planet.terrain, pos, altitude);
  obj.position.set(pt.x, pt.y, pt.z);
  const up = alignToSlope ? sampleTerrainNormal(planet.terrain, pos) : pos;
  setSurfaceQuaternion(obj, up, forward);
}

// Keep daytime sun, shadow texel snapping, and sky fill aligned to the player's
// local up everywhere on the sphere using a smoothly parallel-transported
// reference forward so light never flips at poles.
let sunRefForward = { ...planet.playerSpawn.forward };
function updateShadowRig(focus) {
  const frame = localFrame(focus.pos, sunRefForward);
  sunRefForward = frame.forward;
  const pt = terrainSurfacePoint(planet.terrain, focus.pos, 0);
  const sx = frame.up.x * SUN_OFFSET.y + frame.forward.x * SUN_OFFSET.z - frame.right.x * SUN_OFFSET.x;
  const sy = frame.up.y * SUN_OFFSET.y + frame.forward.y * SUN_OFFSET.z - frame.right.y * SUN_OFFSET.x;
  const sz = frame.up.z * SUN_OFFSET.y + frame.forward.z * SUN_OFFSET.z - frame.right.z * SUN_OFFSET.x;
  sun.target.position.set(pt.x, pt.y, pt.z);
  sun.position.set(pt.x + sx, pt.y + sy, pt.z + sz);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  shadowRight.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 0);
  shadowUp.setFromMatrixColumn(sun.shadow.camera.matrixWorld, 1);
  const r = sun.target.position.dot(shadowRight);
  const u = sun.target.position.dot(shadowUp);
  const snapR = Math.round(r / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE - r;
  const snapU = Math.round(u / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE - u;
  sun.target.position.addScaledVector(shadowRight, snapR).addScaledVector(shadowUp, snapU);
  sun.position.set(sun.target.position.x + sx, sun.target.position.y + sy, sun.target.position.z + sz);
  hemiLight.position.set(frame.up.x, frame.up.y, frame.up.z);
}

// Environment (ticket #9): a gradient sky-to-ground equirect baked through
// PMREM gives every standard material real ambient/sky response, so lit vs
// shaded sides differ even where the sun misses. This is an ambient source
// only - the visible background stays the flat sky color below.
{
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#87ceeb'); // zenith - matches the sky color
  grad.addColorStop(0.5, '#e8f2f8'); // horizon haze
  grad.addColorStop(0.55, '#6f8f56'); // ground bounce
  grad.addColorStop(1, '#4c6b3d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 128);
  const envTex = new THREE.CanvasTexture(c);
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  envTex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(envTex).texture;
  envTex.dispose();
  pmrem.dispose();
}

// Procedural material textures for color-only GLB materials (such as racing-kit
// road/grass/grey/red/bark/_defaultMat) and energy rings so every asset in the
// scene has a real surface texture.
const surfaceTexCache = new Map();
function surfaceTexFor(matName, hexColor) {
  const key = `${matName}|${hexColor}`;
  if (surfaceTexCache.has(key)) return surfaceTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const name = (matName || '').toLowerCase();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle luminance-only grain multiplied by material.color so base tint stays exact.
  if (name.includes('road')) {
    // Asphalt aggregate grain + subtle weathered speckles
    ctx.fillStyle = '#d4d6dc';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2600; i++) {
      const v = 165 + ((i * 73) % 70);
      ctx.fillStyle = `rgb(${v},${v},${v + 4})`;
      ctx.fillRect((i * 37) % 128, (i * 59) % 128, 2, 2);
    }
  } else if (name.includes('grass')) {
    for (let i = 0; i < 1800; i++) {
      const v = 215 + ((i * 53) % 40);
      ctx.fillStyle = `rgb(${v - 8},${v},${v - 10})`;
      ctx.fillRect((i * 29) % 128, (i * 47) % 128, 2, 3);
    }
  } else if (name.includes('bark') || name.includes('wood')) {
    for (let x = 0; x < 128; x += 4) {
      const v = 215 + ((x * 19) % 35);
      ctx.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
      ctx.fillRect(x, 0, 4, 128);
    }
  } else {
    // Matte concrete / painted surface micro-grain
    for (let i = 0; i < 1400; i++) {
      const v = 228 + ((i * 41) % 27);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect((i * 31) % 128, (i * 67) % 128, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  surfaceTexCache.set(key, tex);
  return tex;
}

// Kenney kits ship flat colormap materials; the character kit in particular
// is marked unlit (KHR_materials_unlit), which GLTFLoader renders as
// MeshBasicMaterial - it ignored the sun entirely and read as flat (ticket
// #9). Convert those to standard materials sharing the same colormap, and
// assign procedural surface textures to color-only materials (racing-kit).
function repairMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const m = o.material;
    const fallbackMap = m.map ?? surfaceTexFor(m.name, m.color ? m.color.getHexString() : 'ffffff');
    if (m.isMeshBasicMaterial || m.isMeshUnlitMaterial) {
      o.material = new THREE.MeshStandardMaterial({
        name: m.name,
        map: fallbackMap,
        color: m.color.clone(),
        roughness: 1,
        metalness: 0,
        side: m.side,
      });
    } else {
      if (!m.map) m.map = fallbackMap;
      m.roughness = 1;
      m.metalness = 0;
      m.needsUpdate = true;
    }
  });
}

// Ground detail (ticket #9): procedural noise texture cached per ground
// color and tile count. `tiles` is how many times the texture repeats across
// the ground it is mapped on, so the detail stays the same size whatever
// the ground's extent.
const groundTexCache = new Map();
function groundTexFor(hexColor, tiles = 48) {
  const key = `${hexColor}|${tiles}`;
  if (groundTexCache.has(key)) return groundTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, 128, 128);
  const base = new THREE.Color(hexColor);
  const r0 = Math.round(base.r * 255);
  const g0 = Math.round(base.g * 255);
  const b0 = Math.round(base.b * 255);
  for (let i = 0; i < 2400; i++) {
    const d = Math.floor((Math.random() - 0.5) * 34);
    const r = Math.max(0, Math.min(255, r0 + d));
    const g = Math.max(0, Math.min(255, g0 + d));
    const b = Math.max(0, Math.min(255, b0 + d));
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.28)`;
    const rad = 1 + Math.random() * 2.5;
    ctx.beginPath();
    ctx.arc(Math.random() * 128, Math.random() * 128, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(tiles, tiles);
  tex.colorSpace = THREE.SRGBColorSpace;
  groundTexCache.set(key, tex);
  return tex;
}
// Streaming hilly spherical terrain (ADR-0004, ticket #43): cube-sphere chunks
// built in a ring well past the fog horizon and dropped behind, sharing one
// triplanar-textured grass material with subtle elevation vertex shading.
const GROUND_TILE_SCALE = 48 / 320; // same detail density as the flat plain
const groundMat = new THREE.MeshStandardMaterial({
  map: groundTexFor(PLANET_GROUND_COLOR, 1),
  vertexColors: true,
  roughness: 1,
  metalness: 0,
});
groundMat.onBeforeCompile = (shader) => {
  shader.uniforms.uTileScale = { value: GROUND_TILE_SCALE };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
varying vec3 vPlanetWorldPos;`)
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
vPlanetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
varying vec3 vPlanetWorldPos;
uniform float uTileScale;`)
    .replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec3 triN = abs(normalize(vPlanetWorldPos));
        vec3 triW = pow(triN, vec3(4.0));
        triW /= max(triW.x + triW.y + triW.z, 1e-5);
        vec4 tx = texture2D(map, vPlanetWorldPos.zy * uTileScale);
        vec4 ty = texture2D(map, vPlanetWorldPos.xz * uTileScale);
        vec4 tz = texture2D(map, vPlanetWorldPos.xy * uTileScale);
        diffuseColor *= tx * triW.x + ty * triW.y + tz * triW.z;
      #endif`,
    );
};
const terrainGroup = new THREE.Group();
scene.add(terrainGroup);
const chunkMeshes = new Map();
let activeChunkIds = new Set();
let pendingChunkQueue = [];
let lastChunkUpdatePos = null;
const CHUNK_BUILD_BUDGET_PER_FRAME = 1;
const CHUNK_REQUERY_DISTANCE = 12;

function clearTerrainChunks() {
  for (const mesh of chunkMeshes.values()) {
    terrainGroup.remove(mesh);
    mesh.geometry.dispose();
  }
  chunkMeshes.clear();
  activeChunkIds = new Set();
  pendingChunkQueue = [];
  lastChunkUpdatePos = null;
}

function buildChunkMesh(id) {
  const data = buildChunkGeometryData(planet.terrain, id);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, groundMat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  terrainGroup.add(mesh);
  chunkMeshes.set(id, mesh);
}

function syncTerrainChunks(pos, immediate = false) {
  if (immediate || !lastChunkUpdatePos || greatCircleDistance(lastChunkUpdatePos, pos, planet.radius) >= CHUNK_REQUERY_DISTANCE) {
    const { active, toLoad, toDrop } = updateChunkRing(activeChunkIds, pos, planet.radius);
    activeChunkIds = active;
    lastChunkUpdatePos = { ...pos };
    if (toDrop.length > 0) {
      const dropSet = new Set(toDrop);
      pendingChunkQueue = pendingChunkQueue.filter((id) => !dropSet.has(id));
      for (const id of toDrop) {
        const mesh = chunkMeshes.get(id);
        if (mesh) {
          terrainGroup.remove(mesh);
          mesh.geometry.dispose();
          chunkMeshes.delete(id);
        }
      }
    }
    for (const id of toLoad) {
      if (!chunkMeshes.has(id)) pendingChunkQueue.push(id);
    }
  }
  if (pendingChunkQueue.length === 0) return;
  const budget = immediate ? pendingChunkQueue.length : CHUNK_BUILD_BUDGET_PER_FRAME;
  let built = 0;
  while (pendingChunkQueue.length > 0 && built < budget) {
    const id = pendingChunkQueue.shift();
    if (activeChunkIds.has(id) && !chunkMeshes.has(id)) {
      buildChunkMesh(id);
      built++;
    }
  }
}


// Input backends (ADR-0005, tickets #40/#41): Touch and Desktop own separate
// state objects and map into shared game commands. No input state is shared.
const desktopState = createDesktopState();
const touchState = createTouchState();
const inputSelector = createInputSelector({
  initialCoarse: matchMedia('(pointer: coarse)').matches,
  setting: loadControlsSetting(),
});
let activeBackend = resolveActiveBackend(inputSelector);
const controlsOptionEls = Array.from(document.querySelectorAll('[data-controls-mode]'));

function syncBackendUi() {
  activeBackend = resolveActiveBackend(inputSelector);
  document.body.dataset.inputBackend = activeBackend;
  document.body.dataset.controlsSetting = inputSelector.setting;
  for (const btn of controlsOptionEls) {
    const selected = btn.dataset.controlsMode === inputSelector.setting;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-pressed', String(selected));
  }
}
function onInputActivity(kind, opts = {}) {
  recordInputAndResetInactive(inputSelector, kind, inputResetters, {
    ...opts,
    hasActiveDesktopKeys: desktopHandle?.hasHeldDrivingKeys?.() ?? false,
  });
  syncBackendUi();
}
function applyControlsSetting(mode) {
  setControlsSettingAndResetInactive(inputSelector, mode, inputResetters);
  saveControlsSetting(inputSelector.setting);
  syncBackendUi();
}
// In Auto mode, mouse clicks on touch controls belong to Desktop (switching
// backends cleanly without mutating touchState); forced Touch accepts mouse.
function acceptTouchPointer(e) {
  return !e.pointerType || e.pointerType !== 'mouse' || inputSelector.setting === 'touch';
}
syncBackendUi();

for (const btn of controlsOptionEls) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  bindHudButtonClick(btn, () => applyControlsSetting(btn.dataset.controlsMode));
}
// Allow touch on the viewport to switch back to Touch even while Desktop hides touch overlays,
// without letting stray touches wipe actively held Desktop driving keys (ticket #85).
addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') onInputActivity('touch', { intentional: false });
});

const desktopHandle = desktopBackend(desktopState, renderer.domElement, globalThis, {
  document,
  isPlaying: () => menu.screen === 'playing',
  onActivity: () => onInputActivity('desktop'),
});
let touchStickHandle = null;
const stickEl = document.getElementById('stick');
if (stickEl) {
  touchStickHandle = touchBackend(touchState, stickEl, globalThis, {
    document,
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
  });
}
let handbrakeHandle = null;
const driftEl = document.getElementById('drift');
if (driftEl) {
  handbrakeHandle = handbrakeButtonBackend(touchState, driftEl, globalThis, {
    document,
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
    onChange: (active) => driftEl.classList.toggle('active', active),
  });
}
let aimStickHandle = null;
inputResetters = {
  desktop: () => {
    desktopHandle?.reset?.();
    resetDesktopState(desktopState);
  },
  desktopSuspend: () => {
    desktopHandle?.suspend?.();
  },
  desktopResume: () => {
    desktopHandle?.resume?.();
  },
  touch: () => {
    touchStickHandle?.reset?.();
    handbrakeHandle?.reset?.();
    aimStickHandle?.reset?.();
    resetTouchState(touchState);
  },
};

const aimRaycaster = new THREE.Raycaster();
const aimNdc = new THREE.Vector2();
function updateDesktopAimPoint() {
  if (!desktopState.cursorMoved) return;
  aimNdc.set(desktopState.cursorNdcX, desktopState.cursorNdcY);
  aimRaycaster.setFromCamera(aimNdc, camera);
  const focusPos = driving ? activeCar.pos : player.pos;
  const baseR = planet.radius + sampleTerrainHeight(planet.terrain, focusPos);
  let hit = intersectSphereRay(aimRaycaster.ray.origin, aimRaycaster.ray.direction, baseR);
  if (hit) {
    const refinedR = planet.radius + sampleTerrainHeight(planet.terrain, normalize(hit));
    hit = intersectSphereRay(aimRaycaster.ray.origin, aimRaycaster.ray.direction, refinedR) ?? hit;
  }
  desktopState.aimPoint = hit;
}

// Per-backend adapter table so frame() reads shared commands instead of
// branching on activeBackend and mutating backend state directly.
const PARKED_CAR_INPUT = { throttle: 0, steer: 0, handbrake: false };
const inputBackends = {
  desktop: {
    preFrame: updateDesktopAimPoint,
    step: (dt) => stepDesktopState(desktopState, dt),
    commands: () => desktopToCommands(desktopState),
    clearAction: () => { desktopState.action = false; },
    clearJump: () => {},
    showActionButton: false,
  },
  touch: {
    preFrame: () => {},
    step: () => {},
    commands: () => touchToCommands(touchState),
    clearAction: () => { touchState.action = false; },
    clearJump: () => { touchState.jump = false; },
    showActionButton: true,
  },
};

// Spawns come from the Planet's definition (src/planet.js).
const player = createPlayerOnSphere(planet.playerSpawn.pos, planet.playerSpawn.forward);
let playerObj = null;
let viewForward = { ...planet.playerSpawn.forward };

// Starter Car + Found Cars on the Planet (ticket #45). Leaving a Car parks it
// where it stopped; any Car within ENTER_RADIUS can be entered.
function createStarterCar(pos, forward) {
  const starter = createCarOnSphere(pos, forward);
  starter.id = 'starter-car';
  starter.archetype = null;
  starter.stats = BASE_CAR_STATS;
  return starter;
}
let cars = [];
let activeCar = createStarterCar(planet.carSpawn.pos, planet.carSpawn.forward);
let driving = false;
const actionEl = document.getElementById('action');
actionEl.addEventListener('pointerdown', (e) => {
  if (!acceptTouchPointer(e)) return;
  e.preventDefault();
  if (e.pointerType === 'mouse') e.stopPropagation();
  onInputActivity('touch');
  touchState.action = true;
});
const jumpEl = document.getElementById('jump');
if (jumpEl) {
  jumpEl.addEventListener('pointerdown', (e) => {
    if (!acceptTouchPointer(e)) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') e.stopPropagation();
    onInputActivity('touch');
    touchState.jump = true;
  });
}
const stickKnobEl = document.getElementById('stick-knob');
const particles = createParticleSystem(scene);

// Aim stick (ticket #33): floating twin-stick on the right half; it fires
// past the deadzone, so the old fire button is gone on touch. Base + knob
// visuals appear where the thumb lands.
const aimZoneEl = document.getElementById('aim-zone');
const aimBaseEl = document.getElementById('aim-base');
const aimKnobEl = document.getElementById('aim-knob');
if (aimZoneEl) {
  aimStickHandle = aimStickBackend(touchState, aimZoneEl, globalThis, {
    document,
    acceptPointer: acceptTouchPointer,
    onActivity: () => onInputActivity('touch'),
    onPlace(x, y) {
      if (aimBaseEl) {
        aimBaseEl.style.left = `${x - 62}px`;
        aimBaseEl.style.top = `${y - 62}px`;
        aimBaseEl.style.display = 'block';
      }
      if (aimKnobEl) aimKnobEl.style.transform = 'translate(0px, 0px)';
    },
    onMove(dx, dy) {
      if (aimKnobEl) aimKnobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    },
    onEnd() {
      if (aimBaseEl) aimBaseEl.style.display = 'none';
    },
  });
}

// The always-live gun (ticket #4) and Zombie swarm (ticket #49).
const gun = createGunState();
const shots = [];
const shotMeshes = new Map(); // projectile -> bolt mesh
let zombieSwarm = createZombieSwarm(planet.seed);
let liveTargets = zombieSwarm.zombies;
const reticleEl = document.getElementById('reticle');
// Blaster bolt (ticket #28): an elongated energy bolt aligned along its
// travel direction, sized to read as a blaster shot at mobile scale. One
// shared geometry + material for every bolt in flight (no per-shot alloc).
// Geometry is pre-rotated so its long axis runs along +z, matching the
// shot direction convention (dx = sin(yaw), dz = cos(yaw)).
const boltGeo = new THREE.CapsuleGeometry(0.055, 0.3, 4, 8);
boltGeo.rotateX(Math.PI / 2);
const boltMat = new THREE.MeshBasicMaterial({ color: 0x7dff5a });
// Muzzle origin (ticket #28): on-foot bolts leave the blaster's barrel tip,
// not the player's body center. Computed analytically from the player pose
// and the measured blaster layout (ticket #18): pivot at local (0.22, 0.9,
// 0.28), muzzle flash at pivot-local +z 0.45 (just past the measured +z
// 0.43 barrel tip) - so the flash sits at (0.22, 0.9, 0.73) in player
// space. Rotation is the
// standard three.js y-rotation matching playerObj.rotation.y = heading.
// Logic (aim, hit detection, ammo, cooldown) is untouched - this only moves
// the 2D spawn point.
const MUZZLE_LOCAL_X = 0.22;
const MUZZLE_LOCAL_Z = 0.73;
const MUZZLE_HEIGHT = 0.9;
function muzzleOriginOnSphere() {
  const frame = localFrame(player.pos, player.forward);
  // Local +x is up x forward = -right; local +z is forward.
  return moveOnSphere(
    player.pos,
    {
      x: -frame.right.x * MUZZLE_LOCAL_X + frame.forward.x * MUZZLE_LOCAL_Z,
      y: -frame.right.y * MUZZLE_LOCAL_X + frame.forward.y * MUZZLE_LOCAL_Z,
      z: -frame.right.z * MUZZLE_LOCAL_X + frame.forward.z * MUZZLE_LOCAL_Z,
    },
    planet.radius,
  );
}

// Compact Planet HUD: debug line, active Delivery + Freshness bar, Cash/Stars,
// and screen-edge compass arrow (tickets #47, #48).
const debugLineEl = document.getElementById('debug-line');
const deliveryHudEl = document.getElementById('delivery-hud');
const deliveryPhaseEl = document.getElementById('delivery-phase');
const deliveryTextEl = document.getElementById('delivery-text');
const freshnessFillEl = document.getElementById('freshness-fill');
const freshnessPctEl = document.getElementById('freshness-pct');
const cashReadoutEl = document.getElementById('cash-readout');
const starsReadoutEl = document.getElementById('stars-readout');
const healthHudEl = document.getElementById('health-hud');
const heartsRowEl = document.getElementById('hearts-row');
let heartEls = Array.from(document.querySelectorAll('#hearts-row .heart'));
const carHealthFillEl = document.getElementById('car-health-fill');
const carHealthTextEl = document.getElementById('car-health-text');
const levelLabelEl = document.getElementById('level-label');
const levelFillEl = document.getElementById('level-fill');
const levelTextEl = document.getElementById('level-text');
const compassHudEl = document.getElementById('compass-hud');
const compassArrowEl = document.getElementById('compass-arrow');
const compassDistEl = document.getElementById('compass-dist');
const radarCanvasEl = document.getElementById('radar-canvas');
const radarCtx = radarCanvasEl ? radarCanvasEl.getContext('2d') : null;
let deliveryState = null;
let progression = createProgressionState(planet.seed);
let latestCompass = null;
let latestRadarBlips = [];

function renderRadar(blips) {
  if (!radarCtx || !radarCanvasEl) return;
  const w = radarCanvasEl.width;
  const h = radarCanvasEl.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = Math.min(cx, cy) - 6;
  radarCtx.clearRect(0, 0, w, h);
  // Subtle inner range ring and crosshair.
  radarCtx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  radarCtx.lineWidth = 1;
  radarCtx.beginPath();
  radarCtx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
  radarCtx.stroke();
  radarCtx.beginPath();
  radarCtx.moveTo(cx - r, cy);
  radarCtx.lineTo(cx + r, cy);
  radarCtx.moveTo(cx, cy - r);
  radarCtx.lineTo(cx, cy + r);
  radarCtx.stroke();
  // Blips for nearby Zombies (style comes from ZOMBIE_TYPES).
  for (const b of blips) {
    const spec = ZOMBIE_TYPES[b.type];
    const bx = cx + b.nx * r;
    const by = cy + b.ny * r;
    radarCtx.fillStyle = spec?.radarColor ?? '#f87171';
    radarCtx.beginPath();
    radarCtx.arc(bx, by, spec?.radarRadius ?? 2.8, 0, Math.PI * 2);
    radarCtx.fill();
  }
  // Center player chevron pointing forward (up).
  radarCtx.fillStyle = '#ffffff';
  radarCtx.beginPath();
  radarCtx.moveTo(cx, cy - 5);
  radarCtx.lineTo(cx + 4, cy + 4);
  radarCtx.lineTo(cx - 4, cy + 4);
  radarCtx.closePath();
  radarCtx.fill();
}

function updateHud() {
  const activePos = driving ? activeCar.pos : player.pos;
  if (debugLineEl) {
    debugLineEl.textContent = planetDebugLine({
      driving,
      distFromStart: greatCircleDistance(planet.startPos, activePos, planet.radius),
      speed: driving ? Math.hypot(activeCar.vf, activeCar.vl) : 0,
      onRoad: driving ? isOnRoad(planet.layout, activeCar.pos, planet.radius) : undefined,
    });
  }
  if (deliveryHudEl && deliveryState?.current) {
    const d = deliveryState.current;
    deliveryHudEl.dataset.phase = d.phase;
    if (deliveryPhaseEl) deliveryPhaseEl.textContent = d.phase === 'pickup' ? 'PICK UP' : 'DELIVER';
    if (deliveryTextEl) deliveryTextEl.textContent = deliveryHudText(d);
    if (d.phase === 'dropoff') {
      const freshness = d.freshness ?? 1;
      const pct = Math.round(freshness * 100);
      if (freshnessFillEl) {
        freshnessFillEl.style.width = `${pct}%`;
        freshnessFillEl.dataset.level = freshness > STARS_FRESH_THRESHOLD ? 'high' : freshness > 0.4 ? 'mid' : 'low';
      }
      if (freshnessPctEl) freshnessPctEl.textContent = `${pct}%`;
    }
  }
  if (deliveryState) {
    if (cashReadoutEl) cashReadoutEl.textContent = `$${deliveryState.cash}`;
    if (starsReadoutEl) starsReadoutEl.textContent = `★ ${metaState.stars}`;
  }
  if (healthHudEl) {
    const healthHud = formatHealthHud({ driving, player, car: activeCar });
    healthHudEl.dataset.mode = healthHud.mode;
    if (healthHud.mode === 'hearts') {
      if (heartsRowEl && heartEls.length !== healthHud.max) {
        heartsRowEl.innerHTML = '';
        heartEls = [];
        for (let i = 0; i < healthHud.max; i++) {
          const span = document.createElement('span');
          span.className = 'heart';
          span.textContent = '♥';
          heartsRowEl.appendChild(span);
          heartEls.push(span);
        }
      }
      for (let i = 0; i < heartEls.length; i++) {
        heartEls[i].classList.toggle('filled', i < healthHud.current);
      }
    } else {
      const pct = Math.round(healthHud.fraction * 100);
      if (carHealthFillEl) {
        carHealthFillEl.style.width = `${pct}%`;
        carHealthFillEl.dataset.level = healthHud.fraction > 0.5 ? 'high' : healthHud.fraction > 0.25 ? 'mid' : 'low';
      }
      if (carHealthTextEl) carHealthTextEl.textContent = healthHud.text;
    }
  }
  if (progression) {
    const lvlHud = formatLevelHud(progression);
    if (levelLabelEl) levelLabelEl.textContent = lvlHud.label;
    if (levelFillEl) levelFillEl.style.width = `${Math.round(lvlHud.fraction * 100)}%`;
    if (levelTextEl) levelTextEl.textContent = lvlHud.text;
  }
  if (gunNameEl) {
    gunNameEl.textContent = formatGunHud(shopState).text;
  }
  const target = activeDeliveryTarget(deliveryState?.current ?? null);
  if (target) {
    const compass = computeCompass(activePos, viewForward, target.pos, planet.radius);
    const screen = compassScreenPosition(compass.bearing, innerWidth, innerHeight);
    const distanceText = formatDistance(compass.distance);
    latestCompass = { ...compass, distanceText, screen };
    if (compassHudEl) {
      compassHudEl.dataset.phase = target.kind;
      compassHudEl.style.left = `${screen.x}px`;
      compassHudEl.style.top = `${screen.y}px`;
    }
    if (compassArrowEl) {
      compassArrowEl.style.transform = `rotate(${screen.angleRad}rad)`;
    }
    if (compassDistEl) {
      compassDistEl.textContent = distanceText;
    }
  } else {
    latestCompass = null;
  }
  latestRadarBlips = computeRadarBlips(activePos, viewForward, zombieSwarm.zombies, {
    range: RADAR_RANGE,
    radius: planet.radius,
  });
  renderRadar(latestRadarBlips);
}

const loader = new GLTFLoader();
const assets = await loadAssetIndex();
const assetLoader = createAssetLoader({
  assetIndex: assets,
  loadUrl: (url) => loader.loadAsync(url),
  baseUrl: import.meta.env?.BASE_URL ?? '/',
  maxConcurrency: 6,
  backgroundConcurrency: 4,
});

/** @type {Map<string, Array<{ onDone: (gltf: any, scale: number) => void, errorLabel?: string }>>} */
const assetHandlers = new Map();
/** @type {Set<string>} */
const deliveredAssets = new Set();

// Register an asset consumer without eagerly triggering a thundering herd of
// network fetches. Assets are scheduled in Tier 1 (Run-critical) then Tier 2
// (background prefetch) via startTieredAssetLoading() (ADR-0010, ticket #113).
function registerAssetConsumer(name, onDone, errorLabel) {
  let list = assetHandlers.get(name);
  if (!list) {
    list = [];
    assetHandlers.set(name, list);
  }
  list.push({ onDone, errorLabel });
}

function deliverAsset(name, gltf, scale) {
  if (deliveredAssets.has(name)) return;
  deliveredAssets.add(name);
  const list = assetHandlers.get(name);
  if (!list) return;
  for (const h of list) {
    h.onDone(gltf, scale);
  }
}

function logAssetError(name, err) {
  const label = assetHandlers.get(name)?.[0]?.errorLabel ?? `failed to load ${name}:`;
  console.error(label, err);
}

// ---- Roads and instanced Town props (ticket #45) ----
// Procedural toy-box asphalt texture shared by inter-Town Road ribbons and
// Town plazas/cross-streets (1 shared material, zero z-fighting via polygonOffset).
function createRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3d4452';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle asphalt grain
  for (let i = 0; i < 900; i++) {
    const v = 52 + ((i * 37) % 28);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
    ctx.fillRect((i * 29) % 128, (i * 53) % 128, 2, 2);
  }
  // Light toy-box road edges
  ctx.fillStyle = '#c8d0dc';
  ctx.fillRect(0, 0, 6, 128);
  ctx.fillRect(122, 0, 6, 128);
  // Dashed yellow centerline
  ctx.fillStyle = '#f4c542';
  ctx.fillRect(61, 16, 6, 48);
  ctx.fillRect(61, 80, 6, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const roadMat = new THREE.MeshStandardMaterial({
  map: createRoadTexture(),
  roughness: 0.95,
  metalness: 0,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const townPadMat = new THREE.MeshStandardMaterial({
  color: 0x4b5363,
  roughness: 0.95,
  metalness: 0,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});

const dropOffRingGeo = new THREE.RingGeometry(DROP_OFF_RADIUS * 0.72, DROP_OFF_RADIUS, 28);
dropOffRingGeo.rotateX(-Math.PI / 2);
const dropOffRingMat = new THREE.MeshBasicMaterial({
  color: 0xffd23f,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -3,
  polygonOffsetUnits: -3,
});
const dropOffFillGeo = new THREE.CircleGeometry(DROP_OFF_RADIUS * 0.72, 28);
dropOffFillGeo.rotateX(-Math.PI / 2);
const dropOffFillMat = new THREE.MeshBasicMaterial({
  color: 0x3ddc84,
  transparent: true,
  opacity: 0.45,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const gatePostGeo = new THREE.BoxGeometry(0.42, 2.35, 0.42);
gatePostGeo.translate(0, 1.175, 0);
const gatePostMat = new THREE.MeshStandardMaterial({
  color: 0xffd23f,
  roughness: 0.65,
  metalness: 0,
});

const worldFeaturesGroup = new THREE.Group();
scene.add(worldFeaturesGroup);
const streamedRoads = new Map(); // roadId -> THREE.Mesh
const streamedTowns = new Map(); // townId -> { group, instancedCount }
const streamedFarmhouses = new Map(); // customerId -> { group, instancedCount }
const activeCountrysideIds = new Set(); // roadside landmark clusterIds currently in streamed batch
let streamedCountrysideEntry = null; // { group, instancedCount } | null (solid chunk + landmark props)
let streamedChunkClutterEntry = null; // { group, instancedCount } | null (non-solid clutter, castShadow=false)
let streamedBreakablesEntry = null; // { group, instancedCount } | null (unbroken breakables, castShadow=false)
let chunkPropStream = null;
let activeChunkBreakables = [];
let activeRoadBreakables = [];
const breakableInstanceSlots = new Map(); // propId -> Array<{ mesh, index }>
const ZERO_SCALE_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
let breakablesState = null;
const townPropTemplates = new Map(); // assetName -> { geometry, material, parts, scale }
const ALL_TOWN_PROP_ASSETS = [...new Set([
  ...TOWN_BUILDING_ASSETS.houses,
  ...TOWN_BUILDING_ASSETS.farmhouses,
  TOWN_BUILDING_ASSETS.restaurant,
  TOWN_BUILDING_ASSETS.gunShop,
  TOWN_BUILDING_ASSETS.garage,
  TOWN_BUILDING_ASSETS.mechanic,
  ...TOWN_BUILDING_ASSETS.trees,
  TOWN_BUILDING_ASSETS.fence,
  TOWN_BUILDING_ASSETS.path,
  ...TOWN_BUILDING_ASSETS.customers,
  ...COUNTRYSIDE_PROP_ASSETS.groves,
  ...COUNTRYSIDE_PROP_ASSETS.rocks,
  ...COUNTRYSIDE_PROP_ASSETS.landmarks,
  ...ALL_BREAKABLE_ASSETS,
  ...getAllBiomeAssetKeys(),
])];
let townTemplatesLoaded = 0;
let townTemplatesDirty = false;

function buildBufferGeometryFromData(data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

function disposeFeatureEntry(entry) {
  worldFeaturesGroup.remove(entry.group);
  entry.group.traverse((o) => {
    if (o.isInstancedMesh) o.dispose();
    else if (o.isMesh && o.geometry && o.geometry !== dropOffRingGeo && o.geometry !== dropOffFillGeo && o.geometry !== gatePostGeo) {
      o.geometry.dispose();
    }
  });
}

function clearWorldFeatures() {
  for (const mesh of streamedRoads.values()) {
    worldFeaturesGroup.remove(mesh);
    mesh.geometry.dispose();
  }
  streamedRoads.clear();
  for (const entry of streamedTowns.values()) {
    disposeFeatureEntry(entry);
  }
  streamedTowns.clear();
  for (const entry of streamedFarmhouses.values()) {
    disposeFeatureEntry(entry);
  }
  streamedFarmhouses.clear();
  if (streamedCountrysideEntry) {
    disposeFeatureEntry(streamedCountrysideEntry);
    streamedCountrysideEntry = null;
  }
  if (streamedChunkClutterEntry) {
    disposeFeatureEntry(streamedChunkClutterEntry);
    streamedChunkClutterEntry = null;
  }
  if (streamedBreakablesEntry) {
    disposeFeatureEntry(streamedBreakablesEntry);
    streamedBreakablesEntry = null;
  }
  breakableInstanceSlots.clear();
  activeCountrysideIds.clear();
  activeChunkBreakables = [];
  activeRoadBreakables = [];
  clearChunkPropStream(chunkPropStream);
}

function hideBreakableProp(propId) {
  const slots = breakableInstanceSlots.get(propId);
  if (!slots) return;
  for (let i = 0; i < slots.length; i++) {
    const { mesh, index } = slots[i];
    mesh.setMatrixAt(index, ZERO_SCALE_MATRIX);
    mesh.instanceMatrix.needsUpdate = true;
  }
  breakableInstanceSlots.delete(propId);
}

function addInstancedPropsToGroup(group, propItems, slotMap = null, { castShadow = true } = {}) {
  const byAsset = new Map();
  for (const p of propItems) {
    let list = byAsset.get(p.asset);
    if (!list) {
      list = [];
      byAsset.set(p.asset, list);
    }
    list.push(p);
  }

  const dummy = new THREE.Object3D();
  let instancedCount = 0;
  for (const [assetName, items] of byAsset) {
    const tpl = townPropTemplates.get(assetName);
    if (!tpl) continue;
    const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
    const matrices = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      orientOnTerrain(dummy, item.pos, item.forward, 0, false);
      dummy.scale.setScalar(tpl.scale * (item.scale ?? 1));
      dummy.updateMatrix();
      matrices[i] = dummy.matrix.clone();
    }
    for (const part of parts) {
      const imesh = new THREE.InstancedMesh(part.geometry, part.material, items.length);
      imesh.castShadow = castShadow;
      imesh.receiveShadow = true;
      for (let i = 0; i < matrices.length; i++) {
        imesh.setMatrixAt(i, matrices[i]);
        if (slotMap && items[i].id) {
          let slots = slotMap.get(items[i].id);
          if (!slots) {
            slots = [];
            slotMap.set(items[i].id, slots);
          }
          slots.push({ mesh: imesh, index: i });
        }
      }
      imesh.instanceMatrix.needsUpdate = true;
      imesh.computeBoundingSphere();
      group.add(imesh);
      instancedCount++;
    }
  }
  return instancedCount;
}

function addDropOffMarkersToGroup(group, customers) {
  if (!customers || customers.length === 0) return 0;
  const dummy = new THREE.Object3D();
  const ringMesh = new THREE.InstancedMesh(dropOffRingGeo, dropOffRingMat, customers.length);
  const fillMesh = new THREE.InstancedMesh(dropOffFillGeo, dropOffFillMat, customers.length);
  const postCount = customers.reduce((sum, c) => sum + (c.gatePosts?.length ?? 0), 0);
  const postMesh = postCount > 0 ? new THREE.InstancedMesh(gatePostGeo, gatePostMat, postCount) : null;
  ringMesh.castShadow = false;
  ringMesh.receiveShadow = false;
  fillMesh.castShadow = false;
  fillMesh.receiveShadow = false;
  if (postMesh) {
    postMesh.castShadow = true;
    postMesh.receiveShadow = true;
  }
  let postIdx = 0;
  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    orientOnTerrain(dummy, c.doorPos, c.forward, 0.16, false);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    ringMesh.setMatrixAt(i, dummy.matrix);
    fillMesh.setMatrixAt(i, dummy.matrix);
    if (postMesh && c.gatePosts) {
      for (const gp of c.gatePosts) {
        orientOnTerrain(dummy, gp.pos, gp.forward, 0, false);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        postMesh.setMatrixAt(postIdx++, dummy.matrix);
      }
    }
  }
  ringMesh.instanceMatrix.needsUpdate = true;
  fillMesh.instanceMatrix.needsUpdate = true;
  ringMesh.computeBoundingSphere();
  fillMesh.computeBoundingSphere();
  group.add(ringMesh, fillMesh);
  if (postMesh) {
    postMesh.instanceMatrix.needsUpdate = true;
    postMesh.computeBoundingSphere();
    group.add(postMesh);
    return 3;
  }
  return 2;
}

function buildTownInstancedEntry(town) {
  const group = new THREE.Group();
  // Single merged spherical-surface mesh for Town plaza + N-S / E-W cross-streets (1 draw call).
  const streetsData = buildTownStreetsData(planet.terrain, town);
  const streetsMesh = new THREE.Mesh(buildBufferGeometryFromData(streetsData), townPadMat);
  streetsMesh.receiveShadow = true;
  streetsMesh.castShadow = false;
  group.add(streetsMesh);

  // Group all static Town props (buildings, trees, Yard fences, walkways, Customers, dressing) into InstancedMeshes.
  const solidTownProps = [town.restaurant, ...town.shops, ...town.houses, ...town.trees];
  for (const c of town.customers ?? []) {
    solidTownProps.push(...c.fences, ...c.paths, c.customer);
  }
  const clutterTownProps = [];
  for (const p of town.props ?? []) {
    if (p.solid) solidTownProps.push(p);
    else clutterTownProps.push(p);
  }
  let instancedCount = addInstancedPropsToGroup(group, solidTownProps, null, { castShadow: true });
  if (clutterTownProps.length > 0) {
    instancedCount += addInstancedPropsToGroup(group, clutterTownProps, null, { castShadow: false });
  }
  instancedCount += addDropOffMarkersToGroup(group, town.customers);

  worldFeaturesGroup.add(group);
  return { group, instancedCount };
}

function buildFarmhouseInstancedEntry(farm) {
  const group = new THREE.Group();
  const solidFarmProps = [
    farm.house,
    ...farm.fences,
    ...farm.paths,
    ...(farm.trees ?? []),
    farm.customer,
  ];
  const clutterFarmProps = [];
  for (const p of farm.props ?? []) {
    if (p.solid) solidFarmProps.push(p);
    else clutterFarmProps.push(p);
  }
  let instancedCount = addInstancedPropsToGroup(group, solidFarmProps, null, { castShadow: true });
  if (clutterFarmProps.length > 0) {
    instancedCount += addInstancedPropsToGroup(group, clutterFarmProps, null, { castShadow: false });
  }
  instancedCount += addDropOffMarkersToGroup(group, [farm]);
  worldFeaturesGroup.add(group);
  return { group, instancedCount };
}

function syncWorldFeatures(focusPos) {
  if (!planet.layout) return;
  let forceBatchRebuild = false;
  if (townTemplatesDirty) {
    for (const entry of streamedTowns.values()) disposeFeatureEntry(entry);
    streamedTowns.clear();
    for (const entry of streamedFarmhouses.values()) disposeFeatureEntry(entry);
    streamedFarmhouses.clear();
    if (streamedCountrysideEntry) {
      disposeFeatureEntry(streamedCountrysideEntry);
      streamedCountrysideEntry = null;
    }
    if (streamedChunkClutterEntry) {
      disposeFeatureEntry(streamedChunkClutterEntry);
      streamedChunkClutterEntry = null;
    }
    if (streamedBreakablesEntry) {
      disposeFeatureEntry(streamedBreakablesEntry);
      streamedBreakablesEntry = null;
    }
    breakableInstanceSlots.clear();
    activeCountrysideIds.clear();
    townTemplatesDirty = false;
    forceBatchRebuild = true;
  }
  const townLoad = CHUNK_LOAD_RADIUS + TOWN_PAD_RADIUS;
  const townDrop = CHUNK_DROP_RADIUS + TOWN_PAD_RADIUS;
  for (const town of planet.layout.towns) {
    const dist = greatCircleDistance(focusPos, town.center, planet.radius);
    const existing = streamedTowns.get(town.id);
    if (!existing && dist <= townLoad) {
      if (townTemplatesLoaded > 0) {
        streamedTowns.set(town.id, buildTownInstancedEntry(town));
      }
    } else if (existing && dist > townDrop) {
      disposeFeatureEntry(existing);
      streamedTowns.delete(town.id);
    }
  }

  const farmLoad = CHUNK_LOAD_RADIUS + 40;
  const farmDrop = CHUNK_DROP_RADIUS + 40;
  for (const farm of planet.layout.farmhouses ?? []) {
    const dist = greatCircleDistance(focusPos, farm.center, planet.radius);
    const existing = streamedFarmhouses.get(farm.id);
    if (!existing && dist <= farmLoad) {
      if (townTemplatesLoaded > 0) {
        streamedFarmhouses.set(farm.id, buildFarmhouseInstancedEntry(farm));
      }
    } else if (existing && dist > farmDrop) {
      disposeFeatureEntry(existing);
      streamedFarmhouses.delete(farm.id);
    }
  }

  let roadsChanged = false;
  for (const road of planet.layout.roads) {
    const dist = distanceToRoadSegment(focusPos, road.startPos, road.endPos, planet.radius);
    const existing = streamedRoads.get(road.id);
    if (!existing && dist <= CHUNK_LOAD_RADIUS) {
      const data = buildRoadRibbonData(planet.terrain, road);
      const mesh = new THREE.Mesh(buildBufferGeometryFromData(data), roadMat);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      worldFeaturesGroup.add(mesh);
      streamedRoads.set(road.id, mesh);
      roadsChanged = true;
    } else if (existing && dist > CHUNK_DROP_RADIUS) {
      worldFeaturesGroup.remove(existing);
      existing.geometry.dispose();
      streamedRoads.delete(road.id);
      roadsChanged = true;
    }
  }

  // Batch all currently-streamed Biome chunk props, roadside landmarks, and
  // Road-shoulder dressing into shared InstancedMeshes per (assetName, materialPart)
  // across all active chunks so Mobile-first draw calls stay lean (ADR-0006, tickets #89, #90).
  const chunkSync = chunkPropStream
    ? syncChunkPropStream(chunkPropStream, activeChunkIds)
    : { changed: false };
  const countrysideLandmarks = planet.layout.countrysideLandmarks ?? [];
  let landmarksChanged = false;
  for (const cluster of countrysideLandmarks) {
    const dist = greatCircleDistance(focusPos, cluster.center, planet.radius);
    const isActive = activeCountrysideIds.has(cluster.id);
    if (!isActive && dist <= CHUNK_LOAD_RADIUS + cluster.radius) {
      activeCountrysideIds.add(cluster.id);
      landmarksChanged = true;
    } else if (isActive && dist > CHUNK_DROP_RADIUS + cluster.radius) {
      activeCountrysideIds.delete(cluster.id);
      landmarksChanged = true;
    }
  }

  const hasAnyActive = activeCountrysideIds.size > 0 || activeChunkIds.size > 0 || streamedRoads.size > 0;
  const needsBatchRebuild =
    forceBatchRebuild ||
    chunkSync.changed ||
    landmarksChanged ||
    roadsChanged ||
    (!streamedCountrysideEntry && !streamedChunkClutterEntry && hasAnyActive);

  if (townTemplatesLoaded > 0 && needsBatchRebuild) {
    if (streamedCountrysideEntry) {
      disposeFeatureEntry(streamedCountrysideEntry);
      streamedCountrysideEntry = null;
    }
    if (streamedChunkClutterEntry) {
      disposeFeatureEntry(streamedChunkClutterEntry);
      streamedChunkClutterEntry = null;
    }
    if (streamedBreakablesEntry) {
      disposeFeatureEntry(streamedBreakablesEntry);
      streamedBreakablesEntry = null;
    }
    breakableInstanceSlots.clear();
    activeChunkBreakables = [];
    activeRoadBreakables = [];

    if (hasAnyActive) {
      const visibleSolids = [];
      const visibleClutter = [];
      const visibleBreakables = [];
      for (const cluster of countrysideLandmarks) {
        if (!activeCountrysideIds.has(cluster.id)) continue;
        visibleSolids.push(...cluster.props);
        if (cluster.breakables) {
          for (const bp of cluster.breakables) {
            if (!isBreakableBroken(breakablesState, bp.id)) {
              visibleBreakables.push(bp);
            }
          }
        }
      }

      for (const road of planet.layout.roads) {
        if (!streamedRoads.has(road.id)) continue;
        if (road.shoulderSolids) {
          for (let i = 0; i < road.shoulderSolids.length; i++) {
            visibleSolids.push(road.shoulderSolids[i]);
          }
        }
        if (road.shoulderClutter) {
          for (let i = 0; i < road.shoulderClutter.length; i++) {
            visibleClutter.push(road.shoulderClutter[i]);
          }
        }
        if (road.shoulderBreakables) {
          for (let i = 0; i < road.shoulderBreakables.length; i++) {
            const bp = road.shoulderBreakables[i];
            if (!isBreakableBroken(breakablesState, bp.id)) {
              visibleBreakables.push(bp);
              activeRoadBreakables.push(bp);
            }
          }
        }
      }

      const chunkCollected = collectActiveChunkProps(chunkPropStream, breakablesState);
      for (let i = 0; i < chunkCollected.solidProps.length; i++) {
        visibleSolids.push(chunkCollected.solidProps[i]);
      }
      for (let i = 0; i < chunkCollected.clutterProps.length; i++) {
        visibleClutter.push(chunkCollected.clutterProps[i]);
      }
      for (let i = 0; i < chunkCollected.breakableProps.length; i++) {
        visibleBreakables.push(chunkCollected.breakableProps[i]);
      }
      activeChunkBreakables = chunkCollected.breakableProps;

      if (visibleSolids.length > 0) {
        const sGroup = new THREE.Group();
        const sCount = addInstancedPropsToGroup(sGroup, visibleSolids, null, {
          castShadow: true,
        });
        worldFeaturesGroup.add(sGroup);
        streamedCountrysideEntry = { group: sGroup, instancedCount: sCount };
      }
      if (visibleClutter.length > 0) {
        const cGroup = new THREE.Group();
        const cCount = addInstancedPropsToGroup(cGroup, visibleClutter, null, {
          castShadow: false,
        });
        worldFeaturesGroup.add(cGroup);
        streamedChunkClutterEntry = { group: cGroup, instancedCount: cCount };
      }
      if (visibleBreakables.length > 0) {
        const bGroup = new THREE.Group();
        const bCount = addInstancedPropsToGroup(bGroup, visibleBreakables, breakableInstanceSlots, {
          castShadow: false,
        });
        worldFeaturesGroup.add(bGroup);
        streamedBreakablesEntry = { group: bGroup, instancedCount: bCount };
      }
    }
  }
}

function extractMergedTemplate(root, scale) {
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  if (meshes.length === 0) return null;

  // Group sub-meshes by material so multi-material GLBs (e.g. racing-kit trees,
  // billboards, tents, light posts) retain all materials without dropping parts.
  const byMaterial = new Map();
  for (const m of meshes) {
    let list = byMaterial.get(m.material);
    if (!list) {
      list = [];
      byMaterial.set(m.material, list);
    }
    list.push(m);
  }

  const parts = [];
  for (const [material, groupMeshes] of byMaterial) {
    const geos = groupMeshes.map((o) => {
      o.updateWorldMatrix(true, false);
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
          g.deleteAttribute(attr);
        }
      }
      return g;
    });

    if (geos.length === 1) {
      parts.push({ geometry: geos[0], material });
      continue;
    }

    // Only merge geometries that share the exact same attribute keys.
    const firstKey = Object.keys(geos[0].attributes).sort().join(',');
    const allCompatible = geos.every((g) => Object.keys(g.attributes).sort().join(',') === firstKey);
    const merged = allCompatible ? mergeGeometries(geos, false) : null;
    if (merged) {
      for (const g of geos) g.dispose();
      parts.push({ geometry: merged, material });
    } else {
      for (const g of geos) {
        parts.push({ geometry: g, material });
      }
    }
  }

  if (parts.length === 0) return null;
  return {
    geometry: parts[0].geometry,
    material: parts[0].material,
    parts,
    scale,
  };
}

for (const name of ALL_TOWN_PROP_ASSETS) {
  registerAssetConsumer(name, (gltf, scale) => {
    const cloned = gltf.scene.clone(true);
    repairMaterials(cloned);
    const tpl = extractMergedTemplate(cloned, scale);
    if (!tpl) return;
    townPropTemplates.set(name, tpl);
    townTemplatesLoaded++;
    townTemplatesDirty = true;
  }, `failed to load ${name}:`);
}

// Active Delivery ground zone markers (ticket #47): reused meshes for the
// active Restaurant pickup zone (amber) and active Customer Drop-off highlight.
const pickupRingGeo = new THREE.RingGeometry(PICKUP_RADIUS * 0.82, PICKUP_RADIUS, 36);
pickupRingGeo.rotateX(-Math.PI / 2);
const pickupRingMat = new THREE.MeshBasicMaterial({
  color: 0xffb703,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -3,
  polygonOffsetUnits: -3,
});
const pickupFillGeo = new THREE.CircleGeometry(PICKUP_RADIUS * 0.82, 36);
pickupFillGeo.rotateX(-Math.PI / 2);
const pickupFillMat = new THREE.MeshBasicMaterial({
  color: 0xfb8500,
  transparent: true,
  opacity: 0.34,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const pickupZoneGroup = new THREE.Group();
pickupZoneGroup.add(new THREE.Mesh(pickupRingGeo, pickupRingMat), new THREE.Mesh(pickupFillGeo, pickupFillMat));
pickupZoneGroup.visible = false;
scene.add(pickupZoneGroup);

const activeDropOffGeo = new THREE.RingGeometry(DROP_OFF_RADIUS * 1.05, DROP_OFF_RADIUS * 1.38, 32);
activeDropOffGeo.rotateX(-Math.PI / 2);
const activeDropOffMat = new THREE.MeshBasicMaterial({
  color: 0x38e07b,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -4,
  polygonOffsetUnits: -4,
});
const activeDropOffMesh = new THREE.Mesh(activeDropOffGeo, activeDropOffMat);
activeDropOffMesh.visible = false;
scene.add(activeDropOffMesh);

// 200 m tall Beacon column of light at the active Restaurant or Customer (ticket #48).
// fog: false so the Beacon reads clearly over the Planet horizon from ~900 m.
const beaconOuterGeo = new THREE.CylinderGeometry(2.2, 4.2, BEACON_HEIGHT, 16, 1, true);
beaconOuterGeo.translate(0, BEACON_HEIGHT / 2, 0);
const beaconOuterMat = new THREE.MeshBasicMaterial({
  color: 0xf59e0b,
  transparent: true,
  opacity: 0.42,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const beaconCoreGeo = new THREE.CylinderGeometry(0.8, 1.5, BEACON_HEIGHT, 12, 1, true);
beaconCoreGeo.translate(0, BEACON_HEIGHT / 2, 0);
const beaconCoreMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a,
  transparent: true,
  opacity: 0.85,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const beaconGroup = new THREE.Group();
const beaconOuterMesh = new THREE.Mesh(beaconOuterGeo, beaconOuterMat);
beaconGroup.add(beaconOuterMesh);
beaconGroup.add(new THREE.Mesh(beaconCoreGeo, beaconCoreMat));
beaconGroup.visible = false;
scene.add(beaconGroup);

function updateBeaconVisibility(focusPos, camAltitude) {
  const target = activeDeliveryTarget(deliveryState?.current ?? null);
  if (!target) {
    beaconGroup.visible = false;
    return;
  }
  beaconGroup.visible = isBeaconVisibleOverHorizon(
    focusPos,
    target.pos,
    camAltitude,
    planet.radius,
    BEACON_HEIGHT,
  );
  if (beaconGroup.visible) {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045);
    beaconOuterMat.opacity = 0.32 + pulse * 0.22;
    const s = 0.94 + pulse * 0.14;
    beaconOuterMesh.scale.set(s, 1, s);
  }
}

function syncDeliveryMarkers() {
  const target = activeDeliveryTarget(deliveryState?.current ?? null);
  if (!target) {
    pickupZoneGroup.visible = false;
    activeDropOffMesh.visible = false;
    beaconGroup.visible = false;
    return;
  }
  const frame = localFrame(target.pos);
  orientOnTerrain(beaconGroup, target.pos, frame.forward, 0, false);
  if (target.kind === 'pickup') {
    orientOnTerrain(pickupZoneGroup, target.pos, frame.forward, 0.18, false);
    pickupZoneGroup.visible = true;
    activeDropOffMesh.visible = false;
    beaconOuterMat.color.setHex(0xf59e0b);
    beaconCoreMat.color.setHex(0xfef08a);
  } else {
    orientOnTerrain(activeDropOffMesh, target.pos, frame.forward, 0.2, false);
    activeDropOffMesh.visible = true;
    pickupZoneGroup.visible = false;
    beaconOuterMat.color.setHex(0x22c55e);
    beaconCoreMat.color.setHex(0xbbf7d0);
  }
}

// Put bodies back on given spawns: Run starts parked at HQ in the Starter Car,
// with Found Cars placed across the Planet (ticket #47).
function placeBodiesAtSpawns(playerSpawn, carSpawn) {
  player.pos = { ...playerSpawn.pos };
  player.forward = { ...playerSpawn.forward };
  player.y = 0;
  player.vy = 0;
  player.airborne = false;
  player.pitch = 0;
  resetPlayerHearts(player);
  const starter = createStarterCar(carSpawn.pos, carSpawn.forward);
  const found = (planet.layout?.foundCars ?? []).map((fc) => createFoundCarOnSphere(fc));
  cars = [starter, ...found];
  activeCar = starter;
  driving = true;
  viewForward = { ...carSpawn.forward };
  sunRefForward = { ...carSpawn.forward };
}

// Load the toy cars (tickets #3, #31, #45). Every archetype body preloads into
// carModelCache; nearby Cars (Starter Car + Found Cars) clone from the cache
// and stream in/out within CHUNK_LOAD_RADIUS.
const carModelCache = new Map(); // asset name -> { scene, scale }
const carMeshEntries = new Map(); // car.id -> { group, tiltGroup, wheels, assetName }
const carsGroup = new THREE.Group();
scene.add(carsGroup);

function clearCarMeshes() {
  for (const entry of carMeshEntries.values()) {
    carsGroup.remove(entry.group);
  }
  carMeshEntries.clear();
}

function createCarMeshEntry(carState) {
  const assetName = carModelAssetForStats(carState.stats);
  const cached = carModelCache.get(assetName);
  if (!cached) return null;
  const group = new THREE.Group();
  const tiltGroup = new THREE.Group();
  const body = cached.scene.clone(true);
  tiltGroup.add(body);
  group.add(tiltGroup);
  group.scale.setScalar(cached.scale);
  carsGroup.add(group);
  const entry = { group, tiltGroup, wheels: findCarWheels(body), assetName, wreckedStyled: false };
  if (carState.wrecked) applyWreckVisual(entry);
  return entry;
}

const wreckMaterialCache = new WeakMap();
function darkenMaterial(mat) {
  let darkened = wreckMaterialCache.get(mat);
  if (!darkened) {
    darkened = mat.clone();
    if (darkened.color) darkened.color.multiplyScalar(0.32);
    wreckMaterialCache.set(mat, darkened);
  }
  return darkened;
}

function applyWreckVisual(entry) {
  if (entry.wreckedStyled) return;
  entry.wreckedStyled = true;
  entry.tiltGroup.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.material = Array.isArray(o.material)
      ? o.material.map(darkenMaterial)
      : darkenMaterial(o.material);
  });
  entry.tiltGroup.rotation.z = 0.14;
}

function syncCarMeshes(focusPos) {
  for (const c of cars) {
    const dist = greatCircleDistance(focusPos, c.pos, planet.radius);
    const mustKeep = c === activeCar;
    const existing = carMeshEntries.get(c.id);
    if (!existing && (mustKeep || dist <= CHUNK_LOAD_RADIUS)) {
      const created = createCarMeshEntry(c);
      if (created) {
        orientOnTerrain(created.group, c.pos, c.forward, 0, true);
        carMeshEntries.set(c.id, created);
      }
    } else if (existing && !mustKeep && dist > CHUNK_DROP_RADIUS) {
      carsGroup.remove(existing.group);
      carMeshEntries.delete(c.id);
    }
  }
}

function cacheCarModel(name, gltf, scale) {
  const carProto = gltf.scene.clone(true);
  carProto.rotation.y = Math.PI; // kit nose ships along -z; flip to +z
  carProto.userData.assetName = name;
  repairMaterials(carProto);
  carModelCache.set(name, { scene: carProto, scale });
  syncCarMeshes(driving ? activeCar.pos : player.pos);
}

// Single InstancedMesh for the entire Zombie swarm (ticket #49): one draw call
// for all 150 Zombies, no shadows, per-instance scale and tint, cheap shamble.
let zombieMesh = null;
let zombieBaseScale = 1;
const _zDummy = new THREE.Object3D();
const _zShambleQ = new THREE.Quaternion();
const _zShambleEuler = new THREE.Euler();
const _zColor = new THREE.Color();
const _zLastTints = new Int32Array(ZOMBIE_CAP).fill(-1);

function updateZombieMesh() {
  if (!zombieMesh) return;
  const list = zombieSwarm.zombies;
  const count = Math.min(list.length, ZOMBIE_CAP);
  let colorDirty = false;
  for (let i = 0; i < count; i++) {
    const z = list[i];
    const bob = Math.abs(Math.sin(z.shamblePhase)) * 0.14 * z.scale;
    orientOnTerrain(_zDummy, z.pos, z.forward, bob, false);
    _zShambleEuler.set(0.12, 0, Math.sin(z.shamblePhase) * 0.14);
    _zShambleQ.setFromEuler(_zShambleEuler);
    _zDummy.quaternion.multiply(_zShambleQ);
    _zDummy.scale.setScalar(z.scale * zombieBaseScale);
    _zDummy.updateMatrix();
    zombieMesh.setMatrixAt(i, _zDummy.matrix);
    if (_zLastTints[i] !== z.tint) {
      zombieMesh.setColorAt(i, _zColor.setHex(z.tint));
      _zLastTints[i] = z.tint;
      colorDirty = true;
    }
  }
  zombieMesh.count = count;
  zombieMesh.instanceMatrix.needsUpdate = true;
  if (colorDirty && zombieMesh.instanceColor) zombieMesh.instanceColor.needsUpdate = true;
}

registerAssetConsumer(ZOMBIE_ASSET, (gltf, scale) => {
  const cloned = gltf.scene.clone(true);
  repairMaterials(cloned);
  const tpl = extractMergedTemplate(cloned, scale);
  if (!tpl) return;
  zombieBaseScale = tpl.scale;
  const mat = tpl.material.clone();
  mat.color.setHex(0xffffff);
  const imesh = new THREE.InstancedMesh(tpl.geometry, mat, ZOMBIE_CAP);
  imesh.castShadow = false;
  imesh.receiveShadow = false;
  imesh.frustumCulled = false;
  // Pre-allocate instanceColor buffer for all ZOMBIE_CAP slots.
  for (let i = 0; i < ZOMBIE_CAP; i++) {
    imesh.setColorAt(i, _zColor.setHex(0xffffff));
  }
  imesh.count = 0;
  imesh.instanceMatrix.needsUpdate = true;
  if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
  scene.add(imesh);
  zombieMesh = imesh;
  updateZombieMesh();
}, `failed to load ${ZOMBIE_ASSET}:`);

// Single InstancedMesh for dropped coins (ticket #51): one draw call for all
// active coins on the Planet, spinning gently above the terrain.
let coinMesh = null;
let coinBaseScale = 1;
const _coinDummy = new THREE.Object3D();
const _coinSpinQ = new THREE.Quaternion();
const _coinSpinAxis = new THREE.Vector3(0, 1, 0);

function updateCoinMesh(timeSec = 0) {
  if (!coinMesh || !progression) return;
  const list = progression.coins;
  const count = Math.min(list.length, COIN_MAX_COUNT);
  for (let i = 0; i < count; i++) {
    const c = list[i];
    const bob = 0.55 + Math.sin(timeSec * 4 + c.id) * 0.12;
    const frame = localFrame(c.pos);
    orientOnTerrain(_coinDummy, c.pos, frame.forward, bob, false);
    _coinSpinQ.setFromAxisAngle(_coinSpinAxis, timeSec * 2.8 + c.id);
    _coinDummy.quaternion.multiply(_coinSpinQ);
    _coinDummy.scale.setScalar(coinBaseScale * 1.35);
    _coinDummy.updateMatrix();
    coinMesh.setMatrixAt(i, _coinDummy.matrix);
  }
  coinMesh.count = count;
  coinMesh.instanceMatrix.needsUpdate = true;
}

registerAssetConsumer(COIN_ASSET, (gltf, scale) => {
  const cloned = gltf.scene.clone(true);
  repairMaterials(cloned);
  const tpl = extractMergedTemplate(cloned, scale);
  if (!tpl) return;
  coinBaseScale = tpl.scale;
  const imesh = new THREE.InstancedMesh(tpl.geometry, tpl.material, COIN_MAX_COUNT);
  imesh.castShadow = false;
  imesh.receiveShadow = false;
  imesh.frustumCulled = false;
  imesh.count = 0;
  imesh.instanceMatrix.needsUpdate = true;
  scene.add(imesh);
  coinMesh = imesh;
  updateCoinMesh();
}, `failed to load ${COIN_ASSET}:`);

function renderPerkModal() {
  if (!perkChoicesEl || !progression?.activeOffer) return;
  if (perkTitleEl) {
    perkTitleEl.textContent = `Driver Level ${progression.level}`;
  }
  perkChoicesEl.innerHTML = '';
  progression.activeOffer.forEach((offer, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'perk-card';
    btn.dataset.perkId = offer.id;
    btn.dataset.perkIndex = String(idx + 1);
    const header = document.createElement('div');
    header.className = 'perk-card-header';
    const nameEl = document.createElement('span');
    nameEl.className = 'perk-card-name';
    nameEl.textContent = offer.name;
    const lvlEl = document.createElement('span');
    lvlEl.className = 'perk-card-level';
    lvlEl.textContent = `Lv ${offer.currentLevel} -> ${offer.nextLevel}/${offer.maxLevel}`;
    header.appendChild(nameEl);
    header.appendChild(lvlEl);
    const descEl = document.createElement('span');
    descEl.className = 'perk-card-desc';
    descEl.textContent = offer.description;
    btn.appendChild(header);
    btn.appendChild(descEl);
    btn.addEventListener('click', () => selectPerk(offer.id));
    perkChoicesEl.appendChild(btn);
  });
}

let shopState = createShopState();
let foundGunsState = [];
let lastDrivingSwapSpotId = null;
const blasterPrototypes = new Map();
let foundGunPedestalProto = null;
const foundGunMeshes = new Map(); // spotId -> { group, pedestalHolder, blasterHolder, haloRing, gunId, hasPedestal }
const foundGunHaloGeo = new THREE.RingGeometry(1.05, 1.55, 24);
foundGunHaloGeo.rotateX(-Math.PI / 2);
const foundGunHaloMat = new THREE.MeshBasicMaterial({
  color: 0xfbbf24,
  transparent: true,
  opacity: 0.65,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const foundGunGlowGeo = new THREE.CircleGeometry(1.05, 24);
foundGunGlowGeo.rotateX(-Math.PI / 2);
const foundGunGlowMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a,
  transparent: true,
  opacity: 0.24,
  side: THREE.DoubleSide,
  depthWrite: false,
});

function clearFoundGunMeshes() {
  for (const entry of foundGunMeshes.values()) {
    scene.remove(entry.group);
  }
  foundGunMeshes.clear();
}

function refreshFoundGunVisual(entry, spot) {
  if (!entry || !spot) return;
  if (foundGunPedestalProto && !entry.hasPedestal) {
    while (entry.pedestalHolder.children.length > 0) {
      entry.pedestalHolder.remove(entry.pedestalHolder.children[0]);
    }
    const crateClone = foundGunPedestalProto.scene.clone(true);
    crateClone.scale.setScalar(foundGunPedestalProto.scale * 1.35);
    repairMaterials(crateClone);
    entry.pedestalHolder.add(crateClone);
    entry.hasPedestal = true;
  }
  const gunDef = getGunById(resolveGunId(spot.gunId));
  const proto = gunDef ? blasterPrototypes.get(gunDef.asset) : null;
  if (proto && (entry.gunId !== spot.gunId || entry.blasterHolder.children.length === 0)) {
    while (entry.blasterHolder.children.length > 0) {
      entry.blasterHolder.remove(entry.blasterHolder.children[0]);
    }
    const blasterClone = proto.scene.clone(true);
    blasterClone.scale.setScalar(proto.scale * 1.8);
    repairMaterials(blasterClone);
    entry.blasterHolder.add(blasterClone);
    entry.gunId = spot.gunId;
  }
}

function createFoundGunEntry(spot) {
  const group = new THREE.Group();
  const haloRing = new THREE.Mesh(foundGunHaloGeo, foundGunHaloMat);
  haloRing.position.y = 0.14;
  group.add(haloRing);
  const glowDisc = new THREE.Mesh(foundGunGlowGeo, foundGunGlowMat);
  glowDisc.position.y = 0.12;
  group.add(glowDisc);

  const pedestalHolder = new THREE.Group();
  group.add(pedestalHolder);

  const blasterHolder = new THREE.Group();
  blasterHolder.position.y = 1.55;
  group.add(blasterHolder);

  orientOnTerrain(group, spot.pos, spot.forward, 0, false);
  scene.add(group);
  const entry = {
    group,
    pedestalHolder,
    blasterHolder,
    haloRing,
    gunId: null,
    hasPedestal: false,
  };
  refreshFoundGunVisual(entry, spot);
  return entry;
}

function syncFoundGunMeshes(focusPos, timeSec = 0) {
  if (!Array.isArray(foundGunsState) || foundGunsState.length === 0) return;
  for (let i = 0; i < foundGunsState.length; i++) {
    const spot = foundGunsState[i];
    const dist = greatCircleDistance(focusPos, spot.pos, planet.radius);
    let entry = foundGunMeshes.get(spot.id);
    if (!entry && dist <= CHUNK_LOAD_RADIUS) {
      entry = createFoundGunEntry(spot);
      foundGunMeshes.set(spot.id, entry);
    } else if (entry && dist > CHUNK_DROP_RADIUS) {
      scene.remove(entry.group);
      foundGunMeshes.delete(spot.id);
      continue;
    }
    if (entry) {
      if (!entry.hasPedestal || entry.gunId !== spot.gunId || entry.blasterHolder.children.length === 0) {
        refreshFoundGunVisual(entry, spot);
      }
      const phase = timeSec * 2.2 + i * 0.9;
      entry.blasterHolder.rotation.y = phase;
      entry.blasterHolder.position.y = 1.55 + Math.sin(timeSec * 3.0 + i) * 0.14;
      const pulse = 1 + Math.sin(timeSec * 3.5 + i) * 0.08;
      entry.haloRing.scale.set(pulse, 1, pulse);
    }
  }
}

function syncEquippedBlasterModel() {
  const gunDef = getEquippedGun(shopState);
  const proto = blasterPrototypes.get(gunDef.asset);
  if (!proto) return;
  if (blasterPivot) {
    for (let i = blasterPivot.children.length - 1; i >= 0; i--) {
      const child = blasterPivot.children[i];
      if (child !== muzzleFlash) blasterPivot.remove(child);
    }
    const heldClone = proto.scene.clone(true);
    repairMaterials(heldClone);
    blasterPivot.add(heldClone);
    blasterPivot.scale.setScalar(proto.scale);
  }
  if (carGunGroup) {
    while (carGunGroup.children.length > 0) carGunGroup.remove(carGunGroup.children[0]);
    const carClone = proto.scene.clone(true);
    carClone.scale.setScalar(proto.scale * 1.6);
    repairMaterials(carClone);
    carGunGroup.add(carClone);
  }
}

function applyImmediatePerkEffects() {
  const mods = getPerkModifiers(progression);
  const gearMods = getGearModifiers(shopState);
  const passiveMods = getPassiveModifiers(metaState);
  const combinedCarHealth = {
    carHealthMultiplier: mods.carHealthMultiplier * gearMods.carHealthMultiplier * passiveMods.carHealthMultiplier,
  };
  applyExtraHeartPerk(player, HEARTS_MAX, mods);
  for (const c of cars) {
    const baseMax = c.stats?.maxHealth ?? BASE_CAR_STATS.maxHealth;
    applyCarHealthPerk(c, baseMax, combinedCarHealth);
  }
}

function getActiveShopOffers() {
  const cash = deliveryState?.cash ?? 0;
  const kind = shopState?.activeShop?.kind ?? 'gun-shop';
  if (kind === 'garage') return getGarageOffers(activeCar, cash);
  if (kind === 'mechanic') return getMechanicOffers(activeCar, cash);
  return getShopOffers(shopState, cash, { seed: planet?.seed ?? shopState?.seed ?? 0 });
}

function renderShopModal() {
  if (!shopChoicesEl || !shopState) return;
  const cash = deliveryState?.cash ?? 0;
  const kind = shopState.activeShop?.kind ?? 'gun-shop';
  if (shopTitleEl) {
    shopTitleEl.textContent = kind === 'garage' ? 'Garage' : kind === 'mechanic' ? 'Mechanic' : 'Gun Shop';
  }
  if (shopCashEl) shopCashEl.textContent = `Cash: $${cash}`;
  if (shopCloseEl) {
    shopCloseEl.textContent = activeBackend === 'desktop' ? 'Leave Shop (Esc)' : 'Leave Shop';
  }
  const offers = getActiveShopOffers();
  shopChoicesEl.innerHTML = '';
  if (offers.length === 0) {
    const doneMsg = document.createElement('p');
    doneMsg.className = 'subtitle';
    doneMsg.textContent =
      kind === 'mechanic'
        ? 'Car is at full health!'
        : kind === 'garage'
          ? 'No Cars available.'
          : 'All Guns and Gear maxed!';
    shopChoicesEl.appendChild(doneMsg);
    return;
  }
  offers.forEach((offer, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'shop-card';
    btn.dataset.offerKey = offer.key;
    btn.dataset.offerIndex = String(idx + 1);
    btn.disabled = !offer.affordable;
    const header = document.createElement('div');
    header.className = 'perk-card-header';
    const nameEl = document.createElement('span');
    nameEl.className = 'perk-card-name';
    nameEl.textContent = activeBackend === 'desktop' ? `[${idx + 1}] ${offer.name}` : offer.name;
    const priceEl = document.createElement('span');
    priceEl.className = 'shop-card-price';
    priceEl.textContent = `$${offer.price}`;
    header.appendChild(nameEl);
    header.appendChild(priceEl);
    const tierEl = document.createElement('span');
    tierEl.className = 'perk-card-level';
    tierEl.textContent = offer.tierLabel;
    const descEl = document.createElement('span');
    descEl.className = 'perk-card-desc';
    descEl.textContent = offer.description;
    btn.appendChild(header);
    btn.appendChild(tierEl);
    btn.appendChild(descEl);
    btn.addEventListener('click', () => purchaseShopOffer(offer.key));
    shopChoicesEl.appendChild(btn);
  });
}

function openGunShop(shop) {
  if (!shopState || menu.screen !== 'playing') return;
  shopState.activeShop = shop;
  menu = openShop(menu);
  renderShopModal();
  renderMenu();
  sfx.gateOpen();
}

function closeGunShop() {
  if (menu.screen !== 'shop') return;
  if (shopState?.activeShop) {
    shopState.lastClosedShopKey = shopState.activeShop.key;
    shopState.activeShop = null;
  }
  menu = closeShop(menu);
  renderMenu();
  updateHud();
}

function purchaseShopOffer(offerKey) {
  if (!shopState || !deliveryState) return { bought: false, reason: 'unavailable' };
  if (typeof offerKey === 'string' && offerKey.startsWith('car:')) {
    const archetype = offerKey.slice(4);
    const mods = getPerkModifiers(progression);
    const gearMods = getGearModifiers(shopState);
    const passiveMods = getPassiveModifiers(metaState);
    const result = buyGarageCar(archetype, deliveryState, { activeCar, cars }, {
      carHealthMultiplier: mods.carHealthMultiplier * gearMods.carHealthMultiplier * passiveMods.carHealthMultiplier,
    });
    if (!result.bought) return result;
    activeCar = result.car;
    sfx.pickup();
    if (menu.screen === 'shop') renderShopModal();
    updateHud();
    return result;
  }
  if (offerKey === 'repair:full') {
    const result = repairCar(activeCar, deliveryState);
    if (!result.repaired) return { bought: false, ...result };
    sfx.pickup();
    if (menu.screen === 'shop') renderShopModal();
    updateHud();
    return { bought: true, kind: 'repair', ...result };
  }
  const result = buyShopOffer(shopState, deliveryState, offerKey, {
    seed: planet?.seed ?? shopState?.seed ?? 0,
  });
  if (!result.bought) return result;
  if (result.kind === 'gun') {
    resetGunBurst(gun);
    syncEquippedBlasterModel();
  } else if (result.kind === 'gear' && result.id === 'armor') {
    applyImmediatePerkEffects();
  }
  sfx.pickup();
  if (menu.screen === 'shop') renderShopModal();
  updateHud();
  return result;
}

if (shopCloseEl) shopCloseEl.addEventListener('click', closeGunShop);
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (menu.screen === 'shop') {
      e.preventDefault();
      closeGunShop();
      return;
    }
    if (menu.screen === 'playing') {
      e.preventDefault();
      openPauseMenu();
      return;
    }
    if (menu.screen === 'paused') {
      e.preventDefault();
      resumeFromPause();
      return;
    }
    if (menu.screen === 'settings') {
      e.preventDefault();
      closeSettingsMenu();
      return;
    }
  }
  if (menu.screen !== 'shop') return;
  if (e.code.startsWith('Digit')) {
    const idx = Number(e.code.slice(5)) - 1;
    const offers = getActiveShopOffers();
    if (idx >= 0 && idx < offers.length) {
      e.preventDefault();
      purchaseShopOffer(offers[idx].key);
    }
  }
});

function awardXpAndCheckLevelUp(amount) {
  if (!progression || amount <= 0) return;
  const passiveMods = getPassiveModifiers(metaState);
  const scaledAmount = Math.max(1, Math.round(amount * passiveMods.xpMultiplier));
  addXp(progression, scaledAmount);
  if (progression.activeOffer && menu.screen === 'playing') {
    menu = openLevelUp(menu);
    renderPerkModal();
    renderMenu();
    sfx.levelUp();
  }
}

function selectPerk(perkId) {
  if (!progression?.activeOffer) return false;
  choosePerk(progression, perkId);
  applyImmediatePerkEffects();
  sfx.pickup();
  if (progression.activeOffer) {
    renderPerkModal();
  } else if (menu.screen === 'levelUp') {
    menu = closeLevelUp(menu);
    renderMenu();
  }
  updateHud();
  return true;
}

let lastCarCollision = null;

// Reset the seeded hilly Planet and build the initial chunk ring (tickets #43, #45, #55).
// When `checkpoint` is provided, restores the saved Run state at Delivery start.
function applyPlanet(checkpoint = null) {
  scene.background = new THREE.Color(PLANET_SKY_COLOR);
  const passiveMods = getPassiveModifiers(metaState);
  runDistanceDriven = 0;
  runCashEarned = 0;
  lastHitByZombieType = null;
  lastCarCollision = null;
  zombieSwarm = createZombieSwarm(planet.seed);
  liveTargets = zombieSwarm.zombies;
  progression = createProgressionState(planet.seed, { perkOfferCount: passiveMods.perkOfferCount });
  breakablesState = createBreakablesState(planet.layout?.breakableProps ?? [], planet.seed);
  shopState = createShopState(planet.seed);
  if (checkpoint?.progression) {
    progression.level = checkpoint.progression.level;
    progression.xp = checkpoint.progression.xp;
    progression.totalXp = checkpoint.progression.totalXp;
    progression.xpToNext = checkpoint.progression.xpToNext;
    progression.pendingLevels = checkpoint.progression.pendingLevels;
    progression.perks = { ...(checkpoint.progression.perks ?? {}) };
  }
  if (checkpoint?.shop) {
    shopState.gunId = resolveGunId(checkpoint.shop);
    shopState.gear = { ...shopState.gear, ...(checkpoint.shop.gear ?? {}) };
  }
  resetGunBurst(gun);
  lastDrivingSwapSpotId = null;
  syncEquippedBlasterModel();
  for (const mesh of shotMeshes.values()) scene.remove(mesh);
  shotMeshes.clear();
  shots.length = 0;
  clearTerrainChunks();
  clearWorldFeatures();
  clearFoundGunMeshes();
  clearCarMeshes();
  chunkPropStream = createChunkPropStream({
    seed: planet.seed,
    layout: planet.layout,
    terrain: planet.terrain,
    radius: planet.radius,
  });
  if (planet.layout) {
    planet.layout.chunkPropStream = chunkPropStream;
  }
  foundGunsState = createFoundGunsState(planet.layout?.foundGuns ?? [], checkpoint?.foundGunOverrides ?? null);
  placeBodiesAtSpawns(planet.playerSpawn, planet.carSpawn);
  if (checkpoint) {
    zombieSwarm.runTime = checkpoint.runTime;
    zombieSwarm.killedCount = checkpoint.killedCount ?? 0;
    runDistanceDriven = Math.max(0, Number(checkpoint.runDistanceDriven) || 0);
    runCashEarned = Math.max(0, Number(checkpoint.runCashEarned) || 0);
    player.pos = { ...checkpoint.player.pos };
    player.forward = { ...checkpoint.player.forward };
    player.maxHearts = checkpoint.player.maxHearts;
    player.hearts = checkpoint.player.hearts;
    const matchedCar = restoreCarFromCheckpoint(checkpoint, cars);
    if (matchedCar) {
      activeCar = matchedCar;
    }
    driving = Boolean(checkpoint.driving);
    const fwd = driving ? activeCar.forward : player.forward;
    viewForward = { ...fwd };
    sunRefForward = { ...fwd };
    deliveryState = restoreDeliveryFromCheckpoint(checkpoint, planet.layout, planet.radius);
  } else {
    applyImmediatePerkEffects();
    deliveryState = createDeliveryState(planet.layout, planet.seed);
    deliveryState.cash = passiveMods.startingCash;
  }
  const anchorPos = driving ? activeCar.pos : player.pos;
  syncDeliveryMarkers();
  updateBeaconVisibility(anchorPos, INITIAL_CAMERA_ALTITUDE);
  syncTerrainChunks(anchorPos, true);
  syncWorldFeatures(anchorPos);
  syncFoundGunMeshes(anchorPos, performance.now() / 1000);
  syncCarMeshes(anchorPos);
  updateZombieMesh();
  updateCoinMesh();
  updateHud();
}

// Boot onto the seeded spherical Planet (tickets #42, #43, #45).
applyPlanet();

for (const name of Object.values(CAR_MODEL_BY_ARCHETYPE)) {
  registerAssetConsumer(name, (gltf, scale) => cacheCarModel(name, gltf, scale), `failed to load ${name}:`);
}

// Load the player character and keep the handle for the follow camera
let blasterPivot = null; // held blaster (ticket #18), parented once both load
let playerAnimator = null;
registerAssetConsumer('character-a', (gltf, scale) => {
  // character-a is a SkinnedMesh with single ownership.
  playerObj = gltf.scene;
  // 1.8m human reference comes from the manifest (blocky-characters kit).
  playerObj.scale.setScalar(scale);
  repairMaterials(playerObj);
  playerAnimator = createCharacterAnimator(gltf);
  scene.add(playerObj);
  // The blaster may have finished loading first; attach it now if so.
  if (blasterPivot) playerObj.add(blasterPivot);
});

// Held blaster (ticket #18): a Kenney Blaster Kit model parented to the
// on-foot character, oriented with the player heading (it follows the
// character's rotation because it is parented). Firing logic is untouched -
// this only adds a visible muzzle flash and a small recoil kick on shots
// fired on foot. A handful of extra draw calls while on foot (the GLB's
// meshes plus one reused flash sphere), well inside the mobile budget.
let muzzleFlash = null;
let muzzleTimer = 0; // seconds the flash stays visible
let recoilT = 0; // 1 -> 0 recoil kick decay
const MUZZLE_TIME = 0.08;
const RECOIL_TIME = 0.12;
let blasterBaseZ = 0;
registerAssetConsumer('blaster-a', (gltf, scale) => {
  blasterPivot = new THREE.Group();
  // Measured bounds (GLB accessor walk): 0.18 x 0.42 x 0.8m at scale 1,
  // barrel tip at +z 0.43, stock at -z 0.37 - the blaster aims along +z,
  // matching the game heading convention (ADR-0001), so no pivot flip
  // (unlike the toy car, whose nose ships along -z).
  blasterPivot.add(gltf.scene.clone(true));
  blasterPivot.scale.setScalar(scale);
  repairMaterials(blasterPivot);
  // Right hand, slightly forward of the body center.
  blasterPivot.position.set(0.22, 0.9, 0.28);
  blasterBaseZ = blasterPivot.position.z;
  // Muzzle flash: one small additive quad-sphere at the barrel tip, reused
  // every shot (no per-shot allocation).
  muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffee88, transparent: true, opacity: 0.9 })
  );
  muzzleFlash.position.set(0, 0, 0.45); // just past the measured +z barrel tip
  muzzleFlash.visible = false;
  blasterPivot.add(muzzleFlash);
  if (playerObj) playerObj.add(blasterPivot);
  syncEquippedBlasterModel();
}, 'failed to load blaster-a:');

// Car-mounted blaster (ticket #32): a Blaster Kit model at the car's nose,
// aimed along the car's gun direction. It lives in scene space (meters) and
// follows the car pose each frame - the blaster kit's manifest scale is not
// the toy-car kit's, so it must not parent inside carObj. The blaster aims
// along +z like every Blaster Kit model (measured on blaster-a, ticket #18),
// matching the game heading convention, so no pivot flip. This is the visible
// muzzle only; car shots keep the body-pose origin. The arc offset is owned
// by the dual-stick ticket (#33) and stays 0 until then.
let carGunGroup = null;
let carGunYawOffset = 0; // radians relative to car.heading (full 360 deg)
registerAssetConsumer(CAR_GUN_ASSET, (gltf, scale) => {
  carGunGroup = new THREE.Group();
  const mountedBlaster = gltf.scene.clone(true);
  mountedBlaster.scale.setScalar(scale * 1.6); // 1.6x: read at toy-car proportions
  repairMaterials(mountedBlaster);
  carGunGroup.add(mountedBlaster);
  carGunGroup.visible = false; // until the first pose update
  scene.add(carGunGroup);
  syncEquippedBlasterModel();
}, 'failed to load blaster-l:');

// Register all 10 Gun catalog Kenney blaster models (tickets #52, #81, #83) so buying
// or swapping a Gun updates held, Car-mounted, and Found Gun blasters immediately.
for (const gunDef of GUN_CATALOG) {
  registerAssetConsumer(gunDef.asset, (gltf, scale) => {
    blasterPrototypes.set(gunDef.asset, { scene: gltf.scene.clone(true), scale });
    if (getEquippedGun(shopState).asset === gunDef.asset) {
      syncEquippedBlasterModel();
    }
    for (const spot of foundGunsState) {
      if (spot.gunId === gunDef.id) {
        const entry = foundGunMeshes.get(spot.id);
        if (entry) refreshFoundGunVisual(entry, spot);
      }
    }
  }, `failed to load ${gunDef.asset}:`);
}

// Register the Kenney crate pedestal for Found Guns (ticket #83).
registerAssetConsumer(FOUND_GUN_PEDESTAL_ASSET, (gltf, scale) => {
  foundGunPedestalProto = { scene: gltf.scene.clone(true), scale };
  for (const spot of foundGunsState) {
    const entry = foundGunMeshes.get(spot.id);
    if (entry) refreshFoundGunVisual(entry, spot);
  }
}, `failed to load ${FOUND_GUN_PEDESTAL_ASSET}:`);

// 3-tier loading schedule (ADR-0010, ticket #113):
// Tier 1 Run-critical GLBs start immediately on Title idle; clicking Play
// shows the cold-visit progress bar only until Tier 1 resolves. Tier 2
// streams in low-priority background prefetch right after Tier 1 completes.
const savedCp = loadCheckpoint();
const checkpointCarAsset = savedCp?.car?.archetype
  ? CAR_MODEL_BY_ARCHETYPE[savedCp.car.archetype]
  : null;
const tier1Names = [...new Set([
  ...TIER_1_ASSETS,
  ...(checkpointCarAsset ? [checkpointCarAsset] : []),
])].filter((name) => assetHandlers.has(name));
const tier1Set = new Set(tier1Names);
const tier2Names = [...assetHandlers.keys()].filter((name) => !tier1Set.has(name));

for (const name of tier1Names) {
  assetLoader
    .load(name, { priority: 'high' })
    .then(({ gltf, scale }) => deliverAsset(name, gltf, scale))
    .catch((err) => logAssetError(name, err));
}
tier1Promise = assetLoader
  .preloadTier(tier1Names, {
    onProgress: updateLoadingProgress,
    onError: logAssetError,
  })
  .then(() => {
    tier1Ready = true;
    void assetLoader.prefetchBackground(tier2Names, {
      onEach: ({ name, gltf, scale }) => deliverAsset(name, gltf, scale),
      onError: logAssetError,
    });
  });

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Fixed-timestep simulation, render at whatever rate the display gives
let acc = 0;
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  let elapsed = (now - last) / 1000;
  last = now;
  if (elapsed > 0.25) elapsed = 0.25; // tab-back guard
  acc += elapsed;
  // The sim only runs while the test plain is being played; menu screens
  // freeze the world.
  if (menu.screen !== 'playing') acc = 0;
  const backend = inputBackends[activeBackend];
  backend.preFrame();
  while (acc >= FIXED_DT) {
    backend.step(FIXED_DT);
    const cmd = backend.commands();
    const perkMods = getPerkModifiers(progression);
    const gearMods = getGearModifiers(shopState);
    const passiveMods = getPassiveModifiers(metaState);
    const equippedGun = getEquippedGun(shopState);

    if (driving) {
      const prevCarPos = { x: activeCar.pos.x, y: activeCar.pos.y, z: activeCar.pos.z };
      const onRoad = isOnRoad(planet.layout, activeCar.pos, planet.radius);
      const effectiveCarStats = applyCarSpeedPerk(applyCarGear(activeCar.stats, gearMods), perkMods);
      stepCarOnSphere(activeCar, cmd.drive, FIXED_DT, effectiveCarStats, planet.radius, planet.terrain, { onRoad });
      resolveCarYardCollision(activeCar, planet.layout.customers, planet.radius);
      const obsCol = resolveCarObstacleCollision(activeCar, planet.layout, planet.radius);
      if (obsCol.collided) {
        lastCarCollision = {
          kind: obsCol.kind,
          count: obsCol.count ?? 1,
          passes: obsCol.passes ?? 1,
          time: zombieSwarm?.runTime ?? 0,
          vf: activeCar.vf,
          vl: activeCar.vl,
        };
      }
      const breakRes = resolveCarBreakableCollisions(activeCar, breakablesState, {
        planetRadius: planet.radius,
        progression,
        chunkPropStream,
        extraProps: activeRoadBreakables,
        dropChanceMultiplier: passiveMods.coinDropChanceMultiplier,
        valueMultiplier: passiveMods.coinValueMultiplier,
      });
      if (breakRes.broken.length > 0) {
        sfx.smash();
        for (const hit of breakRes.broken) {
          hideBreakableProp(hit.prop.id);
          const bpt = terrainSurfacePoint(planet.terrain, hit.prop.pos, 0.55);
          particles.spawnPop(bpt.x, bpt.y, bpt.z, hit.prop.pos, hit.tint, 8);
        }
      }
      runDistanceDriven += greatCircleDistance(prevCarPos, activeCar.pos, planet.radius);
    } else {
      stepPlayerOnSphere(player, cmd.walk, FIXED_DT, viewForward, planet.radius, {
        speedMultiplier: perkMods.onFootSpeedMultiplier,
      });
      resolvePlayerYardCollision(player, planet.layout.customers, planet.radius);
      const jumpNow = cmd.jump;
      backend.clearJump();
      stepVertical(player, FIXED_DT, { jumpPressed: jumpNow });
      if (player.justLaunched) sfx.jump();
      if (player.justLanded) sfx.land();
    }
    const body = driving ? activeCar : player;

    stepGun(gun, FIXED_DT);
    const aim = resolveGunAimOnSphere(cmd, body, body.pos, liveTargets, viewForward, planet.radius);
    if (!driving && aim.source !== 'heading') {
      player.forward = localFrame(player.pos, aim.dir).forward;
    }
    const muzzlePos = driving ? body.pos : muzzleOriginOnSphere();
    carGunYawOffset = driving ? aim.turretYawOffset : 0;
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
      carVelocity: driving ? carVelocityOnSphere(activeCar) : null,
      originPos: body.pos,
      planetRadius: planet.radius,
    };
    const burstFired = stepGunBurstOnSphere(gun, muzzlePos, aim.dir, fireOpts);
    const triggerFired = aim.fire ? tryFireVolleyOnSphere(gun, muzzlePos, aim.dir, fireOpts) : [];
    const fired = burstFired.length > 0 || triggerFired.length > 0
      ? [...burstFired, ...triggerFired]
      : [];
    if (fired.length > 0) {
      shots.push(...fired);
      sfx.shoot();
      // Held-blaster cue (ticket #18): flash + recoil on on-foot shots only.
      if (!driving) {
        muzzleTimer = MUZZLE_TIME;
        recoilT = 1;
      }
    }
    const emitZombieHitFeedback = (pos, altitude) => {
      const pt = terrainSurfacePoint(planet.terrain, pos, altitude);
      particles.spawnSmoke(pt.x, pt.y, pt.z, pos);
      sfx.hit();
    };
    const handleKilledZombies = (killedList) => {
      if (killedList.length > 0) sfx.zombiePop();
      for (const z of killedList) {
        const zpt = terrainSurfacePoint(planet.terrain, z.pos, 0.9);
        particles.spawnPop(zpt.x, zpt.y, zpt.z, z.pos, z.tint, z.type === 'brute' ? 12 : 7);
        maybeDropCoin(progression, z, {
          dropChanceMultiplier: passiveMods.coinDropChanceMultiplier,
          valueMultiplier: passiveMods.coinValueMultiplier,
        });
        awardXpAndCheckLevelUp(xpForZombieKill(z.type));
      }
    };

    stepProjectilesOnSphere(shots, FIXED_DT, planet.radius);
    if (shots.length > 0 && liveTargets.length > 0) {
      const { hits, hitDetails, remaining, splashHits, explosions } = detectHitsOnSphere(
        shots,
        liveTargets,
        undefined,
        planet.radius,
      );
      if (hits.length > 0) {
        shots.length = 0;
        shots.push(...remaining);
        const damageMult = GUN_BASE_DAMAGE * perkMods.gunDamageMultiplier * passiveMods.gunDamageMultiplier;
        const directEntries = hitDetails.map((hd) => ({
          target: hd.target,
          damage: (hd.damage ?? equippedGun.damage) * damageMult,
        }));
        const { killed } = applyGunHitsToZombies(
          zombieSwarm,
          directEntries,
          equippedGun.damage * damageMult,
        );
        for (const hit of hits) emitZombieHitFeedback(hit.pos, MUZZLE_HEIGHT);
        if (splashHits.length > 0) {
          const splashEntries = splashHits.map((sh) => ({
            target: sh.target,
            damage: (sh.damage ?? equippedGun.splashDamage ?? equippedGun.damage) * damageMult,
          }));
          const splashRes = applyGunHitsToZombies(zombieSwarm, splashEntries);
          killed.push(...splashRes.killed);
          for (const sh of splashHits) emitZombieHitFeedback(sh.target.pos, MUZZLE_HEIGHT);
        }
        for (const exp of explosions) {
          const ept = terrainSurfacePoint(planet.terrain, exp.pos, 0.8);
          particles.spawnPop(ept.x, ept.y, ept.z, exp.pos, 0xf97316, 10);
          sfx.smash();
        }
        handleKilledZombies(killed);
        if (menu.screen !== 'playing') {
          acc = 0;
          break;
        }
      }
    }

    // Zombie swarm: endless horizon-biased spawning, Customer crowds, pursuit, ramming (ticket #49).
    // On foot, bias horizon spawns along actual walk direction (not Gun aim, which overwrites player.forward).
    let travelForward = activeCar.forward;
    if (!driving) {
      const camFrame = localFrame(player.pos, viewForward);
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
    const zombieEvents = stepZombies(zombieSwarm, FIXED_DT, {
      driving,
      car: activeCar,
      playerPos: player.pos,
      travelForward,
      horizonDist: scene.fog.far,
      customers: planet.layout?.customers,
      layout: planet.layout,
      radius: planet.radius,
    });
    for (const z of zombieEvents.rammed) emitZombieHitFeedback(z.pos, 0.9);
    handleKilledZombies(zombieEvents.rammed);
    if (menu.screen !== 'playing') {
      acc = 0;
      break;
    }

    // Collect nearby coin drops by driving or walking over them (ticket #51).
    const coinPickup = collectCoins(progression, body.pos, planet.radius);
    if (coinPickup.cashEarned > 0 && deliveryState) {
      deliveryState.cash += coinPickup.cashEarned;
      runCashEarned += coinPickup.cashEarned;
      sfx.coin();
      const cpt = terrainSurfacePoint(planet.terrain, body.pos, 0.7);
      particles.spawnSparkle(cpt.x, cpt.y, cpt.z, body.pos, 0xfbbf24, 6);
    }

    // Car contact damage and Wreck ejection (ticket #50).
    const carDamage = stepCarDamage(activeCar, player, zombieSwarm.zombies, FIXED_DT, {
      driving,
      radius: planet.radius,
    });
    if (carDamage.wrecked) {
      driving = false;
      resolvePlayerYardCollision(player, planet.layout.customers, planet.radius);
      sfx.wreck();
      triggerCameraShake(cameraShake, 0.7, 0.35);
      const wpt = terrainSurfacePoint(planet.terrain, activeCar.pos, 0.8);
      particles.spawnSmoke(wpt.x, wpt.y, wpt.z, activeCar.pos);
    }

    // Player Hearts On foot and refill in Car (ticket #50).
    const heartEvent = stepPlayerHearts(player, zombieSwarm.zombies, FIXED_DT, {
      driving,
      radius: planet.radius,
    });
    if (heartEvent.hit) {
      if (heartEvent.attackerType) lastHitByZombieType = heartEvent.attackerType;
      sfx.heartLoss();
      triggerCameraShake(cameraShake, 0.45, 0.22);
      const hpt = terrainSurfacePoint(planet.terrain, player.pos, 1.0);
      particles.spawnSmoke(hpt.x, hpt.y, hpt.z, player.pos);
    }
    if (heartEvent.died) {
      clearCheckpoint();
      menu = endRun(menu);
      finalizeRunSummary(heartEvent.attackerType ?? lastHitByZombieType);
      renderMenu();
      acc = 0;
      break;
    }

    // Action button (one-shot edge): Found Gun swap takes precedence when On foot
    // or on the first press while stopped beside a Found Gun in a Car (ticket #83);
    // a second press at that same spot while still in the Car exits the Car instead.
    if (cmd.action) {
      backend.clearAction();
      const nearbyFoundGun = findNearbyFoundGun(
        foundGunsState,
        { driving, player, car: activeCar },
        { planetRadius: planet.radius },
      );
      const nearEnterableCar = !driving
        ? findNearestEnterableCar(player, cars, ENTER_RADIUS, planet.radius)
        : null;
      const decision = resolveFoundGunAction({
        driving,
        nearbyFoundGun,
        shopState,
        nearEnterableCar: Boolean(nearEnterableCar),
        lastDrivingSwapSpotId,
        backend: activeBackend,
      });
      lastDrivingSwapSpotId = decision.nextLastDrivingSwapSpotId;
      if (decision.action === 'swap' && nearbyFoundGun) {
        const swapRes = swapFoundGun(foundGunsState, shopState, nearbyFoundGun.spot.id);
        if (swapRes.swapped) {
          resetGunBurst(gun);
          if (driving) lastDrivingSwapSpotId = nearbyFoundGun.spot.id;
          syncEquippedBlasterModel();
          const entry = foundGunMeshes.get(nearbyFoundGun.spot.id);
          if (entry) refreshFoundGunVisual(entry, nearbyFoundGun.spot);
          sfx.pickup();
          const pt = terrainSurfacePoint(planet.terrain, nearbyFoundGun.spot.pos, 1.3);
          particles.spawnSparkle(pt.x, pt.y, pt.z, nearbyFoundGun.spot.pos, 0xfbbf24, 8);
          updateHud();
        }
      } else if (decision.action === 'exit') {
        exitCarOnSphere(player, activeCar, planet.radius);
        resolvePlayerYardCollision(player, planet.layout.customers, planet.radius);
        driving = false;
        lastDrivingSwapSpotId = null;
      } else if (decision.action === 'enter' && nearEnterableCar) {
        if (tryEnterCarOnSphere(player, nearEnterableCar, planet.radius)) {
          activeCar = nearEnterableCar;
          driving = true;
          lastDrivingSwapSpotId = null;
        }
      }
    }

    // Delivery progression (ticket #47): Car enters Restaurant zone to pick up;
    // player On foot enters Customer Drop-off zone to complete and assign next.
    const deliveryEvent = stepDelivery(
      deliveryState,
      {
        driving,
        carPos: activeCar.pos,
        playerPos: player.pos,
        dt: FIXED_DT,
        freshnessDecayMultiplier:
          perkMods.freshnessDecayMultiplier * gearMods.freshnessDecayMultiplier * passiveMods.freshnessDecayMultiplier,
        cashMultiplier: perkMods.cashMultiplier * passiveMods.deliveryPayMultiplier,
      },
      planet.layout,
    );
    if (deliveryEvent.event) {
      const isPickup = deliveryEvent.event === 'pickup';
      if (isPickup) sfx.pickup();
      else sfx.delivery();
      const anchorPos = isPickup ? activeCar.pos : player.pos;
      const pt = terrainSurfacePoint(planet.terrain, anchorPos, 1.0);
      particles.spawnSmoke(pt.x, pt.y, pt.z, anchorPos);
      syncDeliveryMarkers();
      if (!isPickup && deliveryEvent.payout) {
        if (deliveryEvent.payout.cash) runCashEarned += deliveryEvent.payout.cash;
        if (deliveryEvent.payout.stars) earnStars(metaState, deliveryEvent.payout.stars);
        if (deliveryEvent.payout.xp) awardXpAndCheckLevelUp(deliveryEvent.payout.xp);
      }
      if (shouldSaveCheckpointForDeliveryEvent(deliveryEvent.event)) {
        persistRunCheckpoint();
      }
    }
    if (driving && menu.screen === 'playing') {
      const stoppedShop = findStoppedShop(activeCar, planet.layout, shopState, planet.radius);
      if (stoppedShop) {
        openGunShop(stoppedShop);
      }
    }
    if (menu.screen !== 'playing') {
      acc = 0;
      break;
    }
    acc -= FIXED_DT;
  }

  const frameCmd = backend.commands();

  const nearbyFoundGun = menu.screen === 'playing'
    ? findNearbyFoundGun(foundGunsState, { driving, player, car: activeCar }, { planetRadius: planet.radius })
    : null;
  const nearEnterableCar = Boolean(findNearestEnterableCar(player, cars, ENTER_RADIUS, planet.radius));
  const actionDecision = resolveFoundGunAction({
    driving,
    nearbyFoundGun,
    shopState,
    nearEnterableCar,
    lastDrivingSwapSpotId,
    backend: activeBackend,
  });
  if (menu.screen === 'playing') {
    lastDrivingSwapSpotId = actionDecision.nextLastDrivingSwapSpotId;
  }
  const foundGunPrompt = actionDecision.prompt;

  // Contextual Action button: visible on Touch when it can swap a Found Gun or enter/exit a Car.
  actionEl.style.display =
    backend.showActionButton && actionDecision.action !== 'none'
      ? 'block'
      : 'none';
  actionEl.textContent = actionDecision.label || (driving ? 'Exit' : 'Enter');

  if (foundGunPromptEl) {
    if (foundGunPrompt) {
      foundGunPromptEl.hidden = false;
      foundGunPromptEl.textContent = foundGunPrompt.text;
    } else {
      foundGunPromptEl.hidden = true;
    }
  }

  if (foundCarPromptEl) {
    const nearbyPrompt = !foundGunPrompt && !driving && menu.screen === 'playing'
      ? formatNearbyCarPrompt(player, cars, { planetRadius: planet.radius })
      : null;
    if (nearbyPrompt) {
      foundCarPromptEl.hidden = false;
      const enterHint = nearbyPrompt.canEnter && activeBackend === 'desktop' ? ' · [E] Enter' : '';
      foundCarPromptEl.textContent = `${nearbyPrompt.text}${enterHint}`;
    } else {
      foundCarPromptEl.hidden = true;
    }
  }

  if (playerObj) {
    playerObj.visible = !driving;
    orientOnTerrain(playerObj, player.pos, player.forward, player.y ?? 0, false);
  }
  if (playerAnimator) {
    const moveMag = Math.hypot(frameCmd.walk.moveX, frameCmd.walk.moveZ);
    if (driving) {
      playerAnimator.play('drive');
    } else if (muzzleTimer > 0) {
      playerAnimator.play('holding-right-shoot', { speed: 1.3 });
    } else if (moveMag > 0.75) {
      playerAnimator.play('sprint', { speed: 1.1 });
    } else if (moveMag > 0.1) {
      playerAnimator.play('walk', { speed: 1.0 });
    } else {
      playerAnimator.play('idle');
    }
    playerAnimator.update(elapsed);
  }
  if (stickKnobEl) {
    stickKnobEl.style.transform = `translate(${touchState.moveX * 36}px, ${-touchState.moveZ * 36}px)`;
  }
  if (driftEl) driftEl.style.display = driving ? 'block' : 'none';
  if (jumpEl) jumpEl.style.display = driving ? 'none' : 'block';
  // Held-blaster cue decay (ticket #18): flash window and recoil ease-back,
  // scaled by frame elapsed time so the timing is display-rate independent.
  if (muzzleTimer > 0) muzzleTimer = Math.max(0, muzzleTimer - elapsed);
  if (recoilT > 0) recoilT = Math.max(0, recoilT - elapsed / RECOIL_TIME);
  if (muzzleFlash) {
    muzzleFlash.visible = muzzleTimer > 0;
    // Shrink as the flash dies out (fraction of flash time remaining).
    muzzleFlash.scale.setScalar(0.5 + (muzzleTimer / MUZZLE_TIME) * 0.8);
  }
  if (blasterPivot) blasterPivot.position.z = blasterBaseZ - recoilT * 0.08;
  for (const c of cars) {
    const entry = carMeshEntries.get(c.id);
    if (!entry) continue;
    orientOnTerrain(entry.group, c.pos, c.forward, 0, true);
    if (c.wrecked) {
      applyWreckVisual(entry);
      if (Math.random() < 0.08) {
        const wpt = terrainSurfacePoint(planet.terrain, c.pos, 0.7);
        particles.spawnSmoke(wpt.x, wpt.y, wpt.z, c.pos);
      }
      continue;
    }
    const isActive = driving && c === activeCar;
    updateCarVisuals(entry.tiltGroup, entry.wheels, c, isActive ? frameCmd.drive : PARKED_CAR_INPUT, elapsed);
    if (isActive && c.drifting && Math.random() < 0.45) {
      const cpt = terrainSurfacePoint(planet.terrain, c.pos, 0);
      particles.spawnSmoke(cpt.x, cpt.y, cpt.z, c.pos);
    }
  }
  // Car gun mounts on the nose only while driving; On foot the player holds it.
  if (carGunGroup) {
    carGunGroup.visible = driving;
    if (driving) {
      const nosePos = moveOnSphere(
        activeCar.pos,
        {
          x: activeCar.forward.x * CAR_GUN_NOSE_OFFSET,
          y: activeCar.forward.y * CAR_GUN_NOSE_OFFSET,
          z: activeCar.forward.z * CAR_GUN_NOSE_OFFSET,
        },
        planet.radius,
      );
      const gunDir = rotateInTangentPlane(activeCar.forward, activeCar.pos, carGunYawOffset);
      orientOnTerrain(carGunGroup, nosePos, localFrame(nosePos, gunDir).forward, CAR_GUN_HEIGHT, true);
    }
  }
  particles.update(elapsed);

  // Follow camera on the sphere: behind and above in the local ground frame,
  // using local up as camera.up so laps never flip or jitter (ADR-0004).
  const focus = driving ? activeCar : player;
  viewForward = localFrame(focus.pos, viewForward).forward;
  if (driving) {
    const diff = signedTangentAngle(viewForward, focus.forward, focus.pos);
    viewForward = rotateInTangentPlane(viewForward, focus.pos, diff * Math.min(1, elapsed * 4));
  }
  const { dist: camDist, height: camHeight } = cameraOffsetFor(activeBackend, driving);
  const focusTerrainH = sampleTerrainHeight(planet.terrain, focus.pos);
  const focusAltitude = focus.y ?? 0;
  const camAnchor = surfacePoint(focus.pos, planet.radius, focusTerrainH + camHeight + focusAltitude * 0.65);
  const shakeOffset = stepCameraShake(cameraShake, elapsed, settings.cameraShake && menu.screen === 'playing');
  camera.position.set(
    camAnchor.x - viewForward.x * camDist + focus.pos.x * shakeOffset.y,
    camAnchor.y - viewForward.y * camDist + focus.pos.y * shakeOffset.y + shakeOffset.x,
    camAnchor.z - viewForward.z * camDist + focus.pos.z * shakeOffset.y,
  );
  // Keep the chase camera clear of hills directly behind the active body.
  const camDir = normalize(camera.position);
  const camGroundH = sampleTerrainHeight(planet.terrain, camDir);
  const minCamR = planet.radius + camGroundH + 2.5;
  const camLen = camera.position.length();
  if (camLen < minCamR) camera.position.multiplyScalar(minCamR / camLen);
  camera.up.set(focus.pos.x, focus.pos.y, focus.pos.z);
  const lookAtPt = surfacePoint(focus.pos, planet.radius, focusTerrainH + 1 + focusAltitude * 0.5);
  camera.lookAt(lookAtPt.x, lookAtPt.y, lookAtPt.z);
  camera.updateMatrixWorld();

  // Fog ends at the geometric horizon for the camera's height above local ground.
  const camAltitude = Math.max(2, camera.position.length() - (planet.radius + camGroundH));
  const horizonDist = horizonDistance(camAltitude, planet.radius);
  scene.fog.near = horizonDist * 0.45;
  scene.fog.far = horizonDist;
  updateBeaconVisibility(focus.pos, camAltitude);

  // Stream terrain chunks, Towns, Roads, Found Guns, and Cars ahead of the active body.
  syncTerrainChunks(focus.pos, false);
  syncWorldFeatures(focus.pos);
  syncFoundGunMeshes(focus.pos, now / 1000);
  syncCarMeshes(focus.pos);

  backend.preFrame();

  // Reticle: shares resolveGunAimOnSphere with the sim loop so Desktop and Touch stay in sync.
  if (reticleEl) {
    const showReticle = menu.screen === 'playing' && gun.reloadTimer === 0;
    if (showReticle) {
      const rBody = driving ? activeCar : player;
      const rOrigin = driving ? activeCar.pos : muzzleOriginOnSphere();
      const rAim = resolveGunAimOnSphere(backend.commands(), rBody, rBody.pos, liveTargets, viewForward, planet.radius);
      const rSpherePos = rAim.targetPos ?? reticlePointOnSphere(rOrigin, rAim.dir);
      const rAlt = rAim.source === 'cursor' ? 0 : MUZZLE_HEIGHT;
      const rWorld = terrainSurfacePoint(planet.terrain, rSpherePos, rAlt);
      const rPt = new THREE.Vector3(rWorld.x, rWorld.y, rWorld.z);
      const v = rPt.project(camera);
      if (v.z < 1) {
        reticleEl.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
        reticleEl.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
        reticleEl.style.display = 'block';
        reticleEl.classList.toggle('hot', rayTargetHitOnSphere(rOrigin, rAim.dir, liveTargets));
      } else {
        reticleEl.style.display = 'none';
      }
    } else {
      reticleEl.style.display = 'none';
    }
  }

  // Projectile meshes mirror the logic-layer list (ticket #4)
  for (const [shot, mesh] of shotMeshes) {
    if (!shots.includes(shot)) {
      scene.remove(mesh);
      shotMeshes.delete(shot);
    }
  }
  for (const shot of shots) {
    let mesh = shotMeshes.get(shot);
    if (!mesh) {
      mesh = new THREE.Mesh(boltGeo, boltMat);
      scene.add(mesh);
      shotMeshes.set(shot, mesh);
    }
    orientOnTerrain(mesh, shot.pos, shot.dir, MUZZLE_HEIGHT, false);
  }

  updateZombieMesh();
  updateCoinMesh(now * 0.001);
  updateHud();

  updateShadowRig(focus);
  renderer.render(scene, camera);
}

// Debug handle for tests / console poking; not used by game logic.
window.__game = {
  player,
  get car() { return activeCar; },
  get cars() { return cars; },
  get planet() { return planet; },
  gun,
  shots,
  desktopState,
  touchState,
  camera,
  get screen() { return menu.screen; },
  get menu() { return menu; },
  get driving() { return driving; },
  get onRoad() { return isOnRoad(planet.layout, (driving ? activeCar : player).pos, planet.radius); },
  get activeBackend() { return activeBackend; },
  get controlsSetting() { return inputSelector.setting; },
  setControlsSetting: applyControlsSetting,
  get targets() { return liveTargets; },
  get zombies() { return zombieSwarm.zombies; },
  get zombieCount() { return zombieSwarm.zombies.length; },
  get zombiesKilled() { return zombieSwarm.killedCount; },
  get runTime() { return zombieSwarm.runTime; },
  get radarBlips() { return latestRadarBlips; },
  get zombieMeshCount() { return zombieMesh ? zombieMesh.count : 0; },
  get hearts() { return player.hearts; },
  get maxHearts() { return player.maxHearts; },
  get playerDead() { return player.dead; },
  get carHealth() { return activeCar.health; },
  get carMaxHealth() { return activeCar.maxHealth; },
  get carWrecked() { return activeCar.wrecked; },
  get wreckCount() { return cars.filter((c) => c.wrecked).length; },
  get healthHud() { return formatHealthHud({ driving, player, car: activeCar }); },
  spawnZombie: (type, pos, opts) => spawnZombie(zombieSwarm, type, pos, opts),
  get carGunYawOffset() { return carGunYawOffset; },
  get viewForward() { return viewForward; },
  get horizonDistance() { return scene.fog.far; },
  get seed() { return planet.seed; },
  get chunkCount() { return chunkMeshes.size; },
  get activeChunkIds() { return Array.from(activeChunkIds); },
  get townCount() { return planet.layout.towns.length; },
  get roadCount() { return planet.layout.roads.length; },
  get foundCarCount() { return planet.layout.foundCars.length; },
  get customerCount() { return planet.layout.customers.length; },
  get farmhouseCount() { return planet.layout.farmhouses.length; },
  get streamedTownCount() { return streamedTowns.size; },
  get streamedFarmhouseCount() { return streamedFarmhouses.size; },
  get streamedRoadCount() { return streamedRoads.size; },
  get inDropOffZone() {
    if (driving) return false;
    return planet.layout.customers.some((c) => isInDropOffZone(player.pos, c, planet.radius));
  },
  get delivery() { return deliveryState?.current ?? null; },
  get carryingFood() { return Boolean(deliveryState?.carryingFood); },
  get deliveriesCompleted() { return deliveryState?.completedCount ?? 0; },
  get cash() { return deliveryState?.cash ?? 0; },
  get stars() { return metaState.stars; },
  get runStars() { return deliveryState?.stars ?? 0; },
  get metaState() { return metaState; },
  get passiveModifiers() { return getPassiveModifiers(metaState); },
  get lastRunSummary() { return lastRunSummary; },
  buyPassiveUpgrade: (upgradeId) => {
    const res = buyPassiveUpgrade(metaState, upgradeId);
    if (menu.screen === 'spendStars') renderSpendStarsScreen();
    updateHud();
    return res;
  },
  get xp() { return progression?.totalXp ?? 0; },
  get driverLevel() { return progression?.level ?? 1; },
  get driverXp() { return progression?.xp ?? 0; },
  get driverXpToNext() { return progression?.xpToNext ?? 100; },
  get perkOffer() { return progression?.activeOffer ?? null; },
  get perks() { return progression ? { ...progression.perks } : {}; },
  get perkModifiers() { return getPerkModifiers(progression); },
  get levelHud() { return formatLevelHud(progression); },
  get gunHud() { return formatGunHud(shopState); },
  get equippedGun() { return getEquippedGun(shopState); },
  get gear() { return shopState ? { ...shopState.gear } : {}; },
  get gearModifiers() { return getGearModifiers(shopState); },
  get shopOffers() { return getShopOffers(shopState, deliveryState?.cash ?? 0, { seed: planet?.seed ?? shopState?.seed ?? 0 }); },
  get garageOffers() { return getGarageOffers(activeCar, deliveryState?.cash ?? 0); },
  get repairCost() { return getRepairCost(activeCar); },
  get nearbyCarPrompt() { return formatNearbyCarPrompt(player, cars, { planetRadius: planet.radius }); },
  get foundGuns() { return foundGunsState; },
  get nearbyFoundGunPrompt() {
    const nearby = findNearbyFoundGun(foundGunsState, { driving, player, car: activeCar }, { planetRadius: planet.radius });
    return formatFoundGunPrompt(nearby, shopState, { backend: activeBackend });
  },
  buyShopOffer: (offerKey) => purchaseShopOffer(offerKey),
  openShop: (shop = { key: 'debug:gun-shop', kind: 'gun-shop' }) => openGunShop(shop),
  closeShop: () => closeGunShop(),
  addCash: (amount) => {
    if (!deliveryState) return 0;
    deliveryState.cash = Math.max(0, (deliveryState.cash ?? 0) + amount);
    if (menu.screen === 'shop') renderShopModal();
    updateHud();
    return deliveryState.cash;
  },
  get coins() { return progression?.coins ?? []; },
  get coinCount() { return progression?.coins?.length ?? 0; },
  get coinsCollected() { return progression?.coinsCollected ?? 0; },
  addXp: (amount) => awardXpAndCheckLevelUp(amount),
  choosePerk: (perkId) => selectPerk(perkId),
  spawnCoin: (pos, value = 2) => {
    if (!progression) return null;
    const coin = spawnCoin(progression, pos, value);
    updateCoinMesh();
    return coin;
  },
  get freshness() { return deliveryState?.current?.freshness ?? 1; },
  get lastPayout() { return deliveryState?.lastPayout ?? null; },
  get deliveryTarget() { return activeDeliveryTarget(deliveryState?.current ?? null); },
  get deliveryHudText() { return deliveryHudText(deliveryState?.current ?? null); },
  get compass() { return latestCompass; },
  get beaconVisible() { return beaconGroup.visible; },
  get hqRestaurant() { return planet.layout?.towns?.[0]?.restaurant ?? null; },
  get breakableProps() { return [...(planet.layout?.breakableProps ?? []), ...activeChunkBreakables, ...activeRoadBreakables]; },
  get breakableCount() { return countActiveBreakables(breakablesState, [...activeChunkBreakables, ...activeRoadBreakables]); },
  get brokenBreakableCount() { return breakablesState?.brokenCount ?? 0; },
  get chunkPropStream() { return chunkPropStream; },
  get instancedPropMeshes() {
    let n = 0;
    for (const entry of streamedTowns.values()) n += entry.instancedCount;
    for (const entry of streamedFarmhouses.values()) n += entry.instancedCount;
    if (streamedCountrysideEntry) n += streamedCountrysideEntry.instancedCount;
    if (streamedChunkClutterEntry) n += streamedChunkClutterEntry.instancedCount;
    if (streamedBreakablesEntry) n += streamedBreakablesEntry.instancedCount;
    return n;
  },
  sampleHeight: (pos) => sampleTerrainHeight(planet.terrain, pos),
  get distFromStart() { return greatCircleDistance(planet.startPos, driving ? activeCar.pos : player.pos, planet.radius); },
  get drawCalls() { return renderer.info.render.calls; },
  scene,
};
window.__gameDebug = {
  get held() { return desktopHandle.getHeldKeys(); },
  get desktopState() {
    return {
      throttle: desktopState.throttle,
      steerTarget: desktopState.steerTarget,
      steer: desktopState.steer,
      handbrake: desktopState.handbrake,
      action: desktopState.action,
    };
  },
  get activeBackend() { return activeBackend; },
  get menu() { return { screen: menu.screen }; },
  get car() {
    return {
      vf: activeCar?.vf ?? 0,
      vl: activeCar?.vl ?? 0,
      speed: Math.hypot(activeCar?.vf ?? 0, activeCar?.vl ?? 0),
    };
  },
  get lastCollision() { return lastCarCollision ? { ...lastCarCollision } : null; },
};
requestAnimationFrame(frame);
