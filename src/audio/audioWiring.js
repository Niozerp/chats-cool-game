// Semantic feedback router subscriber and per-frame vehicle telemetry adapter
// keeping src/main.js thin and well under 400 lines (ADR-0009, ticket #127).

import { isOnRoad } from '../game/planetGenerator.js';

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
    onCarWreck() {
      sfx.wreck();
      sfx.muteVehicle?.();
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
    onDeliveryEvent({ event } = {}) {
      if (event === 'pickup') sfx.pickup();
      else sfx.delivery();
    },
    onLevelUp() {
      sfx.levelUp();
    },
    onSynergyActivated() {
      (sfx.levelComplete ?? sfx.levelUp)?.();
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
    },
    onBossSlam({ radius } = {}) {
      sfx.explosion?.(radius ?? 6);
    },
    onBossDefeated() {
      sfx.explosion?.(8);
      sfx.shiftComplete?.();
    },
    onShiftComplete() {
      sfx.shiftComplete?.();
    },
    onScreenChange({ next } = {}) {
      if (next !== 'playing') sfx.muteVehicle?.();
    },
  };
}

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
    sfx.updateVehicle({
      playing,
      driving,
      wrecked,
      speed: 0,
      maxSpeed: car?.stats?.maxSpeed ?? 20,
      throttle: 0,
      lateralSpeed: 0,
      drifting: false,
      onRoad: true,
      driftBoostTier: 0,
      driftBoostCharge: 0,
      preset: car?.archetype ?? 'base',
    });
    return;
  }

  const onRoad = state.planet?.layout
    ? isOnRoad(state.planet.layout, car.pos, state.planet.radius)
    : true;

  sfx.updateVehicle({
    playing: true,
    driving: true,
    wrecked: false,
    speed: Math.hypot(car.vf ?? 0, car.vl ?? 0),
    maxSpeed: car.stats?.maxSpeed ?? 20,
    throttle: cmd?.drive?.throttle ?? 0,
    lateralSpeed: car.vl ?? 0,
    drifting: Boolean(car.drifting),
    onRoad,
    driftBoostTier: car.driftBoostTier ?? 0,
    driftBoostCharge: car.driftBoostCharge ?? 0,
    preset: car.archetype ?? 'base',
  });
}
