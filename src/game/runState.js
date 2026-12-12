// Shared mutable Run state container (ticket #114).
// Pure and headless so simulation, UI, renderers, and tests read/write one
// structured context without depending on Three.js or DOM globals.
import { BASE_CAR_STATS, createCarOnSphere } from './carModel.js';
import { getUnlockedCarArchetypes } from './garage.js';
import { createGunState } from './gun.js';
import { loadMetaState } from './metaProgression.js';
import { createPlanet } from './planet.js';
import { createPlayerOnSphere } from './player.js';
import { createProgressionState } from './progression.js';
import { createImportConfirmation } from './saveData.js';
import { createCameraShake, createResetConfirmation, loadSettings } from './settings.js';
import { createShopState } from './shop.js';
import { localFrame, moveOnSphere } from './sphere.js';
import { createRunEventsState } from './runEvents.js';
import { createZombieSwarm } from './zombies.js';
import { createMenuState } from '../ui/menus.js';

export const FIXED_DT = 1 / 60;
export const MUZZLE_LOCAL_X = 0.22;
export const MUZZLE_LOCAL_Z = 0.73;
export const MUZZLE_HEIGHT = 0.9;

export function freshSeed() {
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}

export function createStarterCar(pos, forward) {
  const starter = createCarOnSphere(pos, forward);
  starter.id = 'starter-car';
  starter.archetype = null;
  starter.stats = BASE_CAR_STATS;
  return starter;
}

// Muzzle origin (ticket #28): on-foot bolts leave the blaster's barrel tip,
// not the player's body center. Pivot at local (0.22, 0.9, 0.28), flash at +z 0.45
// -> (0.22, 0.9, 0.73) in player space.
export function muzzleOriginOnSphere(player, planetRadius) {
  const frame = localFrame(player.pos, player.forward);
  return moveOnSphere(
    player.pos,
    {
      x: -frame.right.x * MUZZLE_LOCAL_X + frame.forward.x * MUZZLE_LOCAL_Z,
      y: -frame.right.y * MUZZLE_LOCAL_X + frame.forward.y * MUZZLE_LOCAL_Z,
      z: -frame.right.z * MUZZLE_LOCAL_X + frame.forward.z * MUZZLE_LOCAL_Z,
    },
    planetRadius,
  );
}

/**
 * Create the shared Run state container.
 * @param {{
 *   seed?: number,
 *   settings?: ReturnType<typeof loadSettings>,
 *   metaState?: ReturnType<typeof loadMetaState>,
 * }} [options]
 */
export function createRunState(options = {}) {
  const seed = options.seed ?? freshSeed();
  const metaState = options.metaState ?? loadMetaState();
  const planet = createPlanet({
    seed,
    unlockedArchetypes: getUnlockedCarArchetypes(metaState),
  });
  const player = createPlayerOnSphere(planet.playerSpawn.pos, planet.playerSpawn.forward);
  const starterCar = createStarterCar(planet.carSpawn.pos, planet.carSpawn.forward);
  const zombieSwarm = createZombieSwarm(planet.seed);

  return {
    planet,
    menu: createMenuState(),
    settings: options.settings ?? loadSettings(),
    resetConfirm: createResetConfirmation(),
    importConfirm: createImportConfirmation(),
    cameraShake: createCameraShake(),
    metaState,
    player,
    viewForward: { ...planet.playerSpawn.forward },
    cars: [starterCar],
    activeCar: starterCar,
    driving: false,
    gun: createGunState(),
    shots: [],
    zombieSwarm,
    liveTargets: zombieSwarm.zombies,
    runEvents: createRunEventsState(planet.seed),
    deliveryState: null,
    progression: createProgressionState(planet.seed, { metaState }),
    roofTurretState: { cooldown: 0, shotSeq: 0 },
    shopState: createShopState(planet.seed),
    foundGunsState: [],
    lastDrivingSwapSpotId: null,
    breakablesState: null,
    chunkPropStream: null,
    activeChunkBreakables: [],
    activeRoadBreakables: [],
    carGunYawOffset: 0,
    runDistanceDriven: 0,
    runCashEarned: 0,
    lastHitByZombieType: null,
    lastRunSummary: null,
    lastCarCollision: null,
    runStartPending: false,
  };
}
