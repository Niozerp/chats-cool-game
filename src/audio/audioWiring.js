// Semantic feedback router subscriber, per-frame vehicle telemetry adapter, and
// adaptive music state router keeping src/main.js thin (ADR-0009, tickets #127, #128).

import { DRIFT_BOOST_TIER2_TIME } from '../game/carModel.js';
import { isOnRoad } from '../game/planetGenerator.js';
import { getMusicIntensitySignals } from '../game/runEvents.js';
import { resolveMusicState } from './musicSequencer.js';

/**
 * Resolve the current 5-state adaptive soundtrack state from Run state and forward
 * it to the sound engine's lookahead music sequencer.
 */
export function updateMusicFromState(sfx, state, screenOverride = null) {
  if (!sfx?.setMusicState || !state) return null;
  const signals = getMusicIntensitySignals(state.runEvents, state.zombieSwarm);
  const nextState = resolveMusicState({
    screen: screenOverride ?? state.menu?.screen ?? 'title',
    driving: Boolean(state.driving),
    isDinnerRushActive: signals.isDinnerRushActive,
    hasActiveBoss: signals.hasActiveBoss,
    inOvertime: signals.inOvertime,
  });
  sfx.setMusicState(nextState);
  return nextState;
}

/**
 * Create the audio subscriber for `createFeedbackRouter` in `src/main.js`.
 * @param {ReturnType<import('./audio.js').createSoundEngine>} sfx
 * @param {any} state
 */
export function createAudioFeedbackSubscriber(sfx, state) {
  return {
    onShot({ gun } = {}) {
      const gunId = gun?.id ?? state?.shopState?.gunId ?? 'dart';
      sfx.shoot(gunId);
    },
    onZombieHit() {
      sfx.hit();
    },
    onZombieKilled({ batchIndex } = {}) {
      if (batchIndex === 0) sfx.zombiePop();
    },
    onExplosion({ radius } = {}) {
      sfx.explosion(radius);
    },
    onBreakableSmash() {
      sfx.smash();
    },
    onCarCollision({ speed } = {}) {
      sfx.collision(speed);
    },
    onCarEnterExit() {
      updateMusicFromState(sfx, state);
    },
    onCarWreck() {
      sfx.wreck();
      sfx.muteVehicle?.();
      sfx.playStinger?.('wreck');
    },
    onHeartLoss() {
      sfx.heartLoss();
    },
    onHeartRefill() {
      sfx.heartRefill?.();
    },
    onCoinPickup() {
      sfx.coin();
    },
    onDeliveryEvent({ event, hotStreak } = {}) {
      if (event === 'pickup') {
        sfx.pickup();
      } else {
        sfx.delivery();
        if ((hotStreak ?? 0) >= 2) {
          sfx.playStinger?.('hotStreak', { streak: hotStreak });
        } else {
          sfx.playStinger?.('deliveryComplete');
        }
      }
    },
    onLevelUp() {
      sfx.levelUp();
      sfx.playStinger?.('levelUp');
    },
    onSynergyActivated() {
      (sfx.levelComplete ?? sfx.levelUp)?.();
      sfx.playStinger?.('synergy');
    },
    onShopOpen() {
      sfx.gateOpen();
    },
    onJump() {
      sfx.jump();
    },
    onLand() {
      sfx.land();
    },
    onFoundGunSwap() {
      sfx.pickup();
    },
    onPurchase() {
      sfx.pickup();
    },
    onDriftBoost({ kind, tier } = {}) {
      if (kind === 'chargeTier') sfx.driftBoostChime?.(tier);
      else sfx.driftBoostRelease?.(tier);
    },
    onDinnerRush({ active = true } = {}) {
      if (active) sfx.dinnerRush?.();
      updateMusicFromState(sfx, state);
    },
    onBossSpawn() {
      updateMusicFromState(sfx, state);
    },
    onBossSlam({ radius } = {}) {
      sfx.explosion?.(radius ?? 6);
    },
    onBossDefeated() {
      sfx.explosion?.(8);
      sfx.shiftComplete?.();
      sfx.playStinger?.('bossDefeated');
      updateMusicFromState(sfx, state);
    },
    onShiftComplete() {
      sfx.shiftComplete?.();
      sfx.playStinger?.('shiftComplete');
      updateMusicFromState(sfx, state);
    },
    onScreenChange({ prev, next } = {}) {
      if (next !== 'playing') sfx.muteVehicle?.();
      updateMusicFromState(sfx, state, next);
      if (next === 'runOver' && prev !== 'runOver' && prev !== 'spendStars') {
        sfx.playStinger?.('runOver');
      }
    },
  };
}

const _vehicleTelemetry = {
  playing: false,
  driving: false,
  wrecked: false,
  speed: 0,
  maxSpeed: 20,
  throttle: 0,
  lateralSpeed: 0,
  drifting: false,
  onRoad: true,
  driftBoostTier: 0,
  driftBoostCharge: 0,
  boostTier: 0,
  boostCharge: 0,
  boostCancelled: false,
  preset: 'base',
};

/**
 * Feed live Car telemetry from Run state into the persistent zero-allocation vehicle synth.
 */
export function updateVehicleAudioFromState(sfx, state, cmd = null) {
  if (!sfx?.updateVehicle || !state) return;
  const playing = state.menu?.screen === 'playing';
  const driving = Boolean(state.driving);
  const car = state.activeCar;
  const wrecked = Boolean(car?.wrecked);

  if (!playing || !driving || !car || wrecked) {
    _vehicleTelemetry.playing = playing;
    _vehicleTelemetry.driving = driving;
    _vehicleTelemetry.wrecked = wrecked;
    _vehicleTelemetry.speed = 0;
    _vehicleTelemetry.maxSpeed = car?.stats?.maxSpeed ?? 20;
    _vehicleTelemetry.throttle = 0;
    _vehicleTelemetry.lateralSpeed = 0;
    _vehicleTelemetry.drifting = false;
    _vehicleTelemetry.onRoad = true;
    _vehicleTelemetry.driftBoostTier = 0;
    _vehicleTelemetry.driftBoostCharge = 0;
    _vehicleTelemetry.boostTier = 0;
    _vehicleTelemetry.boostCharge = 0;
    _vehicleTelemetry.boostCancelled = false;
    _vehicleTelemetry.preset = car?.archetype ?? 'base';
    sfx.updateVehicle(_vehicleTelemetry);
    return;
  }

  const onRoad =
    typeof car.onRoad === 'boolean'
      ? car.onRoad
      : state.planet?.layout
        ? isOnRoad(state.planet.layout, car.pos, state.planet.radius)
        : true;
  const boostTier = car.driftBoostTier ?? car.driftChargeTier ?? 0;
  const boostCharge = Number.isFinite(car.driftCharge)
    ? Math.max(0, Math.min(1, car.driftCharge / DRIFT_BOOST_TIER2_TIME))
    : Math.max(0, Math.min(1, Number(car.driftBoostCharge) || 0));
  const boostCancelled = Boolean(car.lastWallImpact?.cancelledDrift);

  _vehicleTelemetry.playing = true;
  _vehicleTelemetry.driving = true;
  _vehicleTelemetry.wrecked = false;
  _vehicleTelemetry.speed = Math.hypot(car.vf ?? 0, car.vl ?? 0);
  _vehicleTelemetry.maxSpeed = car.stats?.maxSpeed ?? 20;
  _vehicleTelemetry.throttle = cmd?.drive?.throttle ?? 0;
  _vehicleTelemetry.lateralSpeed = car.vl ?? 0;
  _vehicleTelemetry.drifting = Boolean(car.drifting);
  _vehicleTelemetry.onRoad = onRoad;
  _vehicleTelemetry.driftBoostTier = boostTier;
  _vehicleTelemetry.driftBoostCharge = boostCharge;
  _vehicleTelemetry.boostTier = boostTier;
  _vehicleTelemetry.boostCharge = boostCharge;
  _vehicleTelemetry.boostCancelled = boostCancelled;
  _vehicleTelemetry.preset = car.archetype ?? 'base';
  sfx.updateVehicle(_vehicleTelemetry);
}
