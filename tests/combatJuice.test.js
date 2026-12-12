import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getGunById } from '../src/game/shop.js';
import { createPlanet } from '../src/game/planet.js';
import { createMetaState } from '../src/game/metaProgression.js';
import { FIXED_DT, createRunState } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { createParticleSystem } from '../src/render/effects.js';
import { readFileSync } from 'node:fs';
import { play } from '../src/ui/menus.js';
import {
  HEART_LOSS_FLASH_DURATION,
  HEART_REFILL_PULSE_DURATION,
  createHeartCueState,
  createHud,
  resetHeartCues,
  stepHeartCues,
  triggerHeartLossCue,
  triggerHeartRefillCue,
} from '../src/ui/hud.js';
import {
  ZOMBIE_HIT_FLASH_RGB,
  computeKillPopConfig,
  computeGunRecoilPunch,
  computeOnFootBlinkVisible,
  createCombatRenderer,
} from '../src/render/combatRenderer.js';
import {
  ZOMBIE_HIT_FLASH_DURATION,
  ZOMBIE_HIT_KNOCKBACK,
  applyGunHitsToZombies,
  createZombieSwarm,
  spawnZombie,
  stepZombies,
} from '../src/game/zombies.js';
import { PLANET_RADIUS, dot, greatCircleDistance, localFrame, moveOnSphere } from '../src/game/sphere.js';
import {
  HITSTOP_COOLDOWN_SECONDS,
  HITSTOP_DURATIONS_MS,
  HITSTOP_MAX_MS,
  HITSTOP_MIN_MS,
  HITSTOP_MULTI_KILL_MIN,
  createHitstopFeedbackSubscriber,
  createHitstopState,
  resetHitstop,
  stepHitstop,
  triggerHitstop,
} from '../src/game/hitstop.js';

describe('Marquee-only micro-hitstop controller (ticket #120)', () => {
  it('defines 25-50 ms marquee durations and triggers only on Brute, Boss, multi-kill (>= 3), and Car Wreck', () => {
    for (const ms of Object.values(HITSTOP_DURATIONS_MS)) {
      expect(ms).toBeGreaterThanOrEqual(HITSTOP_MIN_MS);
      expect(ms).toBeLessThanOrEqual(HITSTOP_MAX_MS);
    }
    expect(HITSTOP_MIN_MS).toBe(25);
    expect(HITSTOP_MAX_MS).toBe(50);
    expect(HITSTOP_MULTI_KILL_MIN).toBe(3);

    // Regular Walker or Runner kills (1 or 2 in a tick) NEVER trigger hitstop.
    const state = createHitstopState();
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'walker' }, batchSize: 1 })).toBe(false);
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'runner' }, batchSize: 2 })).toBe(false);
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'spitter' }, batchSize: 1 })).toBe(false);
    expect(state.remaining).toBe(0);
    expect(state.triggerCount).toBe(0);

    // Brute kill triggers 25-50 ms hitstop.
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'brute' }, batchSize: 1 })).toBe(true);
    expect(state.remaining).toBeCloseTo(HITSTOP_DURATIONS_MS.bruteKill / 1000, 6);
    expect(state.lastReason).toBe('bruteKill');
    expect(state.triggerCount).toBe(1);

    // Multi-kill (>= 3 kills in one tick) triggers after reset/cooldown.
    resetHitstop(state);
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'walker' }, batchSize: 3 })).toBe(true);
    expect(state.remaining).toBeCloseTo(HITSTOP_DURATIONS_MS.multiKill / 1000, 6);
    expect(state.lastReason).toBe('multiKill');

    // Car Wreck triggers hitstop.
    resetHitstop(state);
    expect(triggerHitstop(state, 'carWreck')).toBe(true);
    expect(state.remaining).toBeCloseTo(HITSTOP_DURATIONS_MS.carWreck / 1000, 6);
    expect(state.lastReason).toBe('carWreck');

    // Boss kill triggers hitstop (ready for #125).
    resetHitstop(state);
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'boss' }, batchSize: 1 })).toBe(true);
    expect(state.remaining).toBeCloseTo(HITSTOP_DURATIONS_MS.bossKill / 1000, 6);
    expect(state.lastReason).toBe('bossKill');
  });

  it('enforces re-trigger cooldown, freezes fixed ticks while active, and disables under Reduced Motion', () => {
    const state = createHitstopState();
    expect(triggerHitstop(state, 'carWreck')).toBe(true);
    const initial = state.remaining;

    // First frame inside freeze window reports frozen and decays remaining.
    const s1 = stepHitstop(state, 0.016, { screen: 'playing' });
    expect(s1.frozen).toBe(true);
    expect(state.remaining).toBeCloseTo(initial - 0.016, 5);

    // Finish freeze window.
    stepHitstop(state, 0.04, { screen: 'playing' });
    expect(state.remaining).toBe(0);

    // Immediately after freeze ends, cooldown blocks rapid chain re-triggers.
    const sAfter = stepHitstop(state, 0.016, { screen: 'playing' });
    expect(sAfter.frozen).toBe(false);
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'brute' }, batchSize: 1 })).toBe(false);
    expect(state.remaining).toBe(0);

    // Once cooldown expires, marquee hitstop can fire again.
    for (let i = 0; i < 10; i++) {
      stepHitstop(state, HITSTOP_COOLDOWN_SECONDS / 5, { screen: 'playing' });
    }
    expect(triggerHitstop(state, 'zombieKill', { zombie: { type: 'brute' }, batchSize: 1 })).toBe(true);

    // Reduced Motion suppresses hitstop completely and clears any active freeze.
    const reducedRes = stepHitstop(state, 0.016, { screen: 'playing', reducedMotion: true });
    expect(reducedRes.frozen).toBe(false);
    expect(state.remaining).toBe(0);
    expect(triggerHitstop(state, 'carWreck', { reducedMotion: true })).toBe(false);
  });

  it('resets cleanly on Pause, modal open, Run Over, and non-playing screens via feedback subscriber', () => {
    const hitstop = createHitstopState();
    const settings = { reducedMotion: false };
    const sub = createHitstopFeedbackSubscriber({ hitstop, getSettings: () => settings });

    sub.onZombieKilled({ zombie: { type: 'walker' }, batchIndex: 0, batchSize: 1 });
    expect(hitstop.remaining).toBe(0);

    sub.onZombieKilled({ zombie: { type: 'brute' }, batchIndex: 0, batchSize: 1 });
    expect(hitstop.remaining).toBeGreaterThan(0);

    // Leaving playing (pause / shop / levelUp / runOver / title) zeroes hitstop immediately.
    for (const next of ['paused', 'shop', 'levelUp', 'runOver', 'title']) {
      resetHitstop(hitstop);
      sub.onCarWreck();
      expect(hitstop.remaining).toBeGreaterThan(0);
      sub.onScreenChange({ prev: 'playing', next });
      expect(hitstop.remaining).toBe(0);
      expect(hitstop.cooldown).toBe(0);
    }
  });
});

describe('Zombie white hit-flash, directional knockback, and idempotent kills (ticket #120)', () => {
  it('sets 60-80 ms hitFlashTimer on non-lethal hits, decays it cleanly in stepZombies, and applies Brute-weighted directional knockback', () => {
    expect(ZOMBIE_HIT_FLASH_DURATION).toBeGreaterThanOrEqual(0.06);
    expect(ZOMBIE_HIT_FLASH_DURATION).toBeLessThanOrEqual(0.08);
    expect(ZOMBIE_HIT_KNOCKBACK.brute.speed).toBeGreaterThan(0);
    expect(ZOMBIE_HIT_KNOCKBACK.brute.speed).toBeLessThan(ZOMBIE_HIT_KNOCKBACK.default.speed);

    const swarm = createZombieSwarm(12);
    const origin = { x: 0, y: 1, z: 0 };
    const shotDir = { x: 0, y: 0, z: 1 };
    const walkerPos = moveOnSphere(origin, { x: 0, y: 0, z: 10 }, PLANET_RADIUS);
    const brutePos = moveOnSphere(origin, { x: 4, y: 0, z: 10 }, PLANET_RADIUS);
    const walker = spawnZombie(swarm, 'walker', walkerPos);
    const brute = spawnZombie(swarm, 'brute', brutePos);
    expect(walker.hitFlashTimer).toBe(0);
    expect(brute.hitFlashTimer).toBe(0);

    const res = applyGunHitsToZombies(swarm, [
      { target: walker, damage: 1, dir: shotDir },
      { target: brute, damage: 1, dir: shotDir },
    ]);
    expect(res.killed).toHaveLength(0);
    expect(walker.hitFlashTimer).toBeCloseTo(ZOMBIE_HIT_FLASH_DURATION, 5);
    expect(brute.hitFlashTimer).toBeCloseTo(ZOMBIE_HIT_FLASH_DURATION, 5);
    expect(walker.pushback).toBeTruthy();
    expect(brute.pushback).toBeTruthy();
    expect(brute.pushback.speed).toBeLessThan(walker.pushback.speed);
    expect(dot(walker.pushback.dir, localFrame(walker.pos, shotDir).forward)).toBeGreaterThan(0.95);

    // Step 0.04 s: both move along shotDir (walker farther than brute) and hitFlashTimer still active.
    const walkerStart = { ...walker.pos };
    const bruteStart = { ...brute.pos };
    stepZombies(swarm, 0.04, {
      driving: false,
      playerPos: origin,
      car: { pos: origin, forward: shotDir, vf: 0, vl: 0 },
    });
    const walkerDisp = greatCircleDistance(walkerStart, walker.pos, PLANET_RADIUS);
    const bruteDisp = greatCircleDistance(bruteStart, brute.pos, PLANET_RADIUS);
    expect(walkerDisp).toBeGreaterThan(bruteDisp);
    expect(walker.hitFlashTimer).toBeGreaterThan(0);
    expect(walker.hitFlashTimer).toBeLessThan(ZOMBIE_HIT_FLASH_DURATION);

    // Step another 0.05 s: hit-flash expires cleanly to 0.
    stepZombies(swarm, 0.05, {
      driving: false,
      playerPos: origin,
      car: { pos: origin, forward: shotDir, vf: 0, vl: 0 },
    });
    expect(walker.hitFlashTimer).toBe(0);
    expect(brute.hitFlashTimer).toBe(0);
  });

  it('keeps kills strictly idempotent across overlapping direct + splash hits and records kill impulse dir', () => {
    const swarm = createZombieSwarm(99);
    const origin = { x: 0, y: 1, z: 0 };
    const shotDir = { x: 0, y: 0, z: 1 };
    const target = spawnZombie(swarm, 'walker', moveOnSphere(origin, { x: 0, y: 0, z: 8 }, PLANET_RADIUS));

    const res = applyGunHitsToZombies(swarm, [
      { target, damage: 5, dir: shotDir },
      { target, damage: 5, dir: shotDir },
    ]);
    expect(res.killed).toHaveLength(1);
    expect(swarm.killedCount).toBe(1);
    expect(res.killed[0].lastHitDir).toBeTruthy();
    expect(dot(res.killed[0].lastHitDir, localFrame(target.pos, shotDir).forward)).toBeGreaterThan(0.95);

    // Calling again on the already-dead Zombie is a strict no-op.
    const second = applyGunHitsToZombies(swarm, [{ target, damage: 5, dir: shotDir }]);
    expect(second.killed).toHaveLength(0);
    expect(swarm.killedCount).toBe(1);
  });
});

describe('Car & On-foot muzzle recoil, Zombie InstancedMesh white hit-flash, and On-foot blink (ticket #120)', () => {
  const sharedPlanet = createPlanet({ seed: 120 });

  function makeMockGltf() {
    const scene = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x888888 }),
    );
    scene.add(mesh);
    return { scene, animations: [] };
  }

  function createTestCombatHarness() {
    const scene = new THREE.Scene();
    const consumers = new Map();
    const planet = sharedPlanet;
    const swarm = createZombieSwarm(120);
    const state = {
      planet,
      driving: true,
      player: {
        pos: { ...planet.playerSpawn.pos },
        forward: { ...planet.playerSpawn.forward },
        y: 0,
        hitGraceTimer: 0,
        hearts: 5,
        maxHearts: 5,
      },
      activeCar: {
        pos: { ...planet.carSpawn.pos },
        forward: { ...planet.carSpawn.forward },
        vf: 0,
        vl: 0,
      },
      carGunYawOffset: 0,
      zombieSwarm: swarm,
      shopState: { gunId: 'dart', gear: {} },
      foundGunsState: [],
      settings: { reducedMotion: false },
    };
    const combat = createCombatRenderer({
      scene,
      registerAssetConsumer: (assetKey, onLoad) => {
        const list = consumers.get(assetKey) ?? [];
        list.push(onLoad);
        consumers.set(assetKey, list);
      },
      getState: () => state,
    });
    // Hydrate character, blasters, Car blaster, and Zombie InstancedMesh.
    for (const key of ['character-a', 'blaster-a', 'blaster-l', 'zombie-a']) {
      for (const fn of consumers.get(key) ?? []) fn(makeMockGltf(), 1);
    }
    return { scene, state, combat };
  }

  it('mirrors toneMapped:false muzzle flash and spring-damped Gun-punch-scaled kick recoil onto both Car and On-foot blasters', () => {
    const dartPunch = computeGunRecoilPunch(getGunById('dart'));
    const smgPunch = computeGunRecoilPunch(getGunById('smg'));
    const sniperPunch = computeGunRecoilPunch(getGunById('sniper'));
    const splashPunch = computeGunRecoilPunch(getGunById('splash'));
    expect(sniperPunch).toBeGreaterThan(dartPunch);
    expect(splashPunch).toBeGreaterThan(dartPunch);
    expect(smgPunch).toBeLessThan(dartPunch);

    const { state, combat } = createTestCombatHarness();
    const frameCmd = { walk: { moveX: 0, moveZ: 0 } };

    // Fire while driving -> Car muzzle flash visible + backward kick recoil active.
    state.driving = true;
    combat.triggerMuzzleFlash({ driving: true, gun: getGunById('sniper') });
    combat.updatePlayerAndGunVisuals(state, frameCmd, 1 / 60);
    const carActive = combat.getMuzzleState();
    expect(carActive.car.flashTimer).toBeGreaterThan(0);
    expect(carActive.car.recoilOffset).toBeGreaterThan(0);
    expect(carActive.car.flashToneMapped).toBe(false);
    expect(carActive.car.flashVisible).toBe(true);

    // Step spring to settle back to rest cleanly.
    for (let i = 0; i < 40; i++) {
      combat.updatePlayerAndGunVisuals(state, frameCmd, 1 / 60);
    }
    const carSettled = combat.getMuzzleState();
    expect(carSettled.car.flashTimer).toBe(0);
    expect(carSettled.car.flashVisible).toBe(false);
    expect(carSettled.car.recoilOffset).toBeCloseTo(0, 3);

    // Fire On foot -> On-foot muzzle flash visible + spring recoil scales higher for Heavy than Dart.
    state.driving = false;
    combat.triggerMuzzleFlash({ driving: false, gun: getGunById('dart') });
    combat.updatePlayerAndGunVisuals(state, frameCmd, 1 / 60);
    const dartOffset = combat.getMuzzleState().onFoot.recoilOffset;
    expect(combat.getMuzzleState().onFoot.flashToneMapped).toBe(false);
    expect(combat.getMuzzleState().onFoot.flashVisible).toBe(true);

    for (let i = 0; i < 40; i++) combat.updatePlayerAndGunVisuals(state, frameCmd, 1 / 60);

    combat.triggerMuzzleFlash({ driving: false, gun: getGunById('heavy') });
    combat.updatePlayerAndGunVisuals(state, frameCmd, 1 / 60);
    const heavyOffset = combat.getMuzzleState().onFoot.recoilOffset;
    expect(heavyOffset).toBeGreaterThan(dartOffset);
  });

  it('flashes hit Zombies bright white on InstancedMesh instanceColor and recovers cleanly to base tint', () => {
    const { scene, state, combat } = createTestCombatHarness();
    const z = spawnZombie(state.zombieSwarm, 'walker', { ...state.player.pos });
    combat.updateZombieMesh(state);

    const zombieInstanced = scene.children.find((c) => c.isInstancedMesh);
    expect(zombieInstanced).toBeTruthy();
    const cBefore = new THREE.Color();
    zombieInstanced.getColorAt(0, cBefore);
    const baseTint = new THREE.Color(z.tint);
    expect(cBefore.r).toBeCloseTo(baseTint.r, 3);
    expect(cBefore.g).toBeCloseTo(baseTint.g, 3);
    expect(cBefore.b).toBeCloseTo(baseTint.b, 3);

    // Non-lethal hit -> bright white flash (> 1.0 HDR white on instanceColor).
    z.hitFlashTimer = ZOMBIE_HIT_FLASH_DURATION;
    combat.updateZombieMesh(state);
    const cFlash = new THREE.Color();
    zombieInstanced.getColorAt(0, cFlash);
    expect(cFlash.r).toBeCloseTo(ZOMBIE_HIT_FLASH_RGB, 2);
    expect(cFlash.g).toBeCloseTo(ZOMBIE_HIT_FLASH_RGB, 2);
    expect(cFlash.b).toBeCloseTo(ZOMBIE_HIT_FLASH_RGB, 2);

    // Timer expires -> clean recovery to exact base tint.
    z.hitFlashTimer = 0;
    combat.updateZombieMesh(state);
    const cAfter = new THREE.Color();
    zombieInstanced.getColorAt(0, cAfter);
    expect(cAfter.r).toBeCloseTo(baseTint.r, 3);
    expect(cAfter.g).toBeCloseTo(baseTint.g, 3);
    expect(cAfter.b).toBeCloseTo(baseTint.b, 3);
  });

  it('blinks On-foot character during Heart-loss grace and disables strobe blink under Reduced Motion', () => {
    expect(computeOnFootBlinkVisible({ hitGraceTimer: 0.5 }, { driving: true, reducedMotion: false })).toBe(false);
    expect(computeOnFootBlinkVisible({ hitGraceTimer: 0 }, { driving: false, reducedMotion: false })).toBe(true);

    // Normal motion alternates visibility across the grace window.
    const samples = [0.95, 0.88, 0.81, 0.74, 0.67].map((t) =>
      computeOnFootBlinkVisible({ hitGraceTimer: t }, { driving: false, reducedMotion: false }),
    );
    expect(samples).toContain(true);
    expect(samples).toContain(false);

    // Reduced Motion holds character steadily visible (no strobe blink).
    for (const t of [0.95, 0.88, 0.81, 0.74, 0.67]) {
      expect(computeOnFootBlinkVisible({ hitGraceTimer: t }, { driving: false, reducedMotion: true })).toBe(true);
    }
  });

  it('scales toy-piece kill pop burst size for Brutes and multi-kills', () => {
    const regular = computeKillPopConfig({ zombie: { type: 'walker' }, batchSize: 1, cause: 'gun' });
    const multi = computeKillPopConfig({ zombie: { type: 'walker' }, batchSize: 4, cause: 'gun' });
    const brute = computeKillPopConfig({ zombie: { type: 'brute' }, batchSize: 1, cause: 'gun' });
    expect(multi.count).toBeGreaterThan(regular.count);
    expect(brute.count).toBeGreaterThan(regular.count);
    expect(brute.scale).toBeGreaterThan(regular.scale);
    expect(brute.sparkCount).toBeGreaterThan(0);
  });
});

describe('Directional toy-piece kill pops and simulation marquee wiring (ticket #120)', () => {
  it('biases spawnPop toy-piece velocities along kill impulse dir using the zero-allocation cube pool', () => {
    const scene = new THREE.Scene();
    const particles = createParticleSystem(scene);
    const up = { x: 0, y: 1, z: 0 };
    const killDir = { x: 0, y: 0, z: 1 };

    particles.spawnPop(0, 100, 0, up, 0x8fd175, 16, {
      dir: killDir,
      impulseSpeed: 9,
      scale: 1.25,
    });
    expect(scene.children).toHaveLength(5);
    expect(particles.getPoolCounts().cubes).toBe(16);

    // Step forward and verify mean toy-piece displacement is strongly along +Z (killDir).
    particles.update(0.15);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let sumZ = 0;
    for (let i = 0; i < particles.meshes.cubes.count; i++) {
      particles.meshes.cubes.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      sumZ += p.z;
    }
    const meanZ = sumZ / particles.meshes.cubes.count;
    expect(meanZ).toBeGreaterThan(0.45);
  });

  it('routes directional kill dir and marquee-only hitstop through simulation without firing on regular Walker kills', () => {
    const state = createRunState({
      seed: 120,
      settings: { sound: true, cameraShake: true, reducedMotion: false },
      metaState: createMetaState(),
    });
    const hitstop = createHitstopState();
    const killedEvents = [];
    const feedback = createFeedbackRouter([
      createHitstopFeedbackSubscriber({ hitstop, getSettings: () => state.settings }),
      {
        onZombieKilled(payload) {
          killedEvents.push(payload);
        },
      },
    ]);
    const sim = createSimulation({ state, feedback, getHorizonDist: () => 220, storage: null });
    sim.applyPlanet();
    state.menu = play(state.menu);
    const neutralCmd = {
      drive: { throttle: 0, steer: 0, handbrake: false },
      walk: { moveX: 0, moveZ: 0 },
      aimPoint: null,
      aimYaw: null,
      aimActive: false,
      fire: false,
      action: false,
      jump: false,
    };

    // Ram-kill a single Walker -> emits directional kill event, NEVER triggers hitstop.
    state.activeCar.vf = 18;
    spawnZombie(state.zombieSwarm, 'walker', { ...state.activeCar.pos });
    sim.stepSimulation(neutralCmd, FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });
    expect(killedEvents).toHaveLength(1);
    expect(killedEvents[0].dir).toBeTruthy();
    expect(hitstop.remaining).toBe(0);

    // Multi-kill (3 Walkers in one ram tick) -> triggers marquee multiKill hitstop.
    killedEvents.length = 0;
    state.activeCar.vf = 22;
    spawnZombie(state.zombieSwarm, 'walker', { ...state.activeCar.pos });
    spawnZombie(state.zombieSwarm, 'walker', { ...state.activeCar.pos });
    spawnZombie(state.zombieSwarm, 'walker', { ...state.activeCar.pos });
    sim.stepSimulation(neutralCmd, FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });
    expect(killedEvents).toHaveLength(3);
    expect(hitstop.remaining).toBeGreaterThanOrEqual(HITSTOP_MIN_MS / 1000);
    expect(hitstop.lastReason).toBe('multiKill');
  });
});

describe('Heart-loss flash, 1-Heart coral vignette, mint refill pulse, and Reduced Motion (ticket #120)', () => {
  it('drives Heart-loss flash, 1-Heart vignette gating, mint refill pulse, and Reduced Motion softening', () => {
    const cues = createHeartCueState();

    // Heart loss On foot -> coral flash + 1-Heart vignette active.
    triggerHeartLossCue(cues);
    const lossNormal = stepHeartCues(cues, 0.05, {
      screen: 'playing',
      driving: false,
      hearts: 1,
      reducedMotion: false,
    });
    expect(cues.flashKind).toBe('loss');
    expect(cues.lowHealthActive).toBe(true);
    expect(lossNormal.animate).toBe(true);
    expect(lossNormal.flashOpacity).toBeGreaterThan(0.35);
    expect(lossNormal.vignetteOpacity).toBeGreaterThan(0.2);

    // Reduced Motion softens flash/vignette opacity and disables bounce/pulse animations.
    const lossReduced = stepHeartCues(cues, 0.01, {
      screen: 'playing',
      driving: false,
      hearts: 1,
      reducedMotion: true,
    });
    expect(lossReduced.animate).toBe(false);
    expect(lossReduced.flashOpacity).toBeLessThan(lossNormal.flashOpacity);
    expect(lossReduced.vignetteOpacity).toBeLessThan(lossNormal.vignetteOpacity);

    // Entering the Car immediately hides the 1-Heart On-foot vignette.
    stepHeartCues(cues, HEART_LOSS_FLASH_DURATION + 0.05, {
      screen: 'playing',
      driving: true,
      hearts: 1,
      reducedMotion: false,
    });
    expect(cues.flashKind).toBeNull();
    expect(cues.lowHealthActive).toBe(false);

    // Heart refill inside Car triggers warm mint pulse.
    triggerHeartRefillCue(cues);
    const refillStep = stepHeartCues(cues, 0.05, {
      screen: 'playing',
      driving: true,
      hearts: 2,
      reducedMotion: false,
    });
    expect(cues.flashKind).toBe('refill');
    expect(refillStep.flashOpacity).toBeGreaterThan(0);

    // Leaving playing (pause / runOver) clears all Heart cues cleanly.
    stepHeartCues(cues, 0.016, {
      screen: 'paused',
      driving: false,
      hearts: 1,
      reducedMotion: false,
    });
    expect(cues.flashKind).toBeNull();
    expect(cues.lowHealthActive).toBe(false);
    expect(HEART_REFILL_PULSE_DURATION).toBeGreaterThan(0.25);

    triggerHeartRefillCue(cues);
    resetHeartCues(cues);
    expect(cues.flashKind).toBeNull();
    expect(cues.flashTimer).toBe(0);
  });

  it('syncs Heart vignette and health-HUD attributes cleanly onto DOM and handles Reduced Motion', () => {
    function makeEl() {
      return {
        dataset: {},
        style: {},
        textContent: '',
        hidden: false,
        classList: { toggle() {} },
      };
    }
    const els = {
      'heart-vignette': makeEl(),
      'health-hud': makeEl(),
    };
    const doc = {
      getElementById: (id) => els[id] ?? null,
      querySelectorAll: () => [],
    };
    const hud = createHud({ doc, win: { innerWidth: 1280, innerHeight: 720 } });
    const state = {
      menu: { screen: 'playing' },
      driving: false,
      player: { hearts: 1, maxHearts: 5 },
      settings: { reducedMotion: false },
    };

    hud.triggerHeartLoss();
    hud.updateHeartCues(state, 0.05);
    expect(els['heart-vignette'].dataset.flash).toBe('loss');
    expect(els['heart-vignette'].dataset.lowHealth).toBe('true');
    expect(els['heart-vignette'].dataset.reducedMotion).toBe('false');
    expect(els['health-hud'].dataset.heartCue).toBe('loss');
    expect(els['health-hud'].dataset.lowHealth).toBe('true');

    // Switching into Car and refilling a Heart clears lowHealth and plays warm mint refill cue.
    state.driving = true;
    state.player.hearts = 2;
    state.settings.reducedMotion = true;
    hud.triggerHeartRefill();
    hud.updateHeartCues(state, 0.05);
    expect(els['heart-vignette'].dataset.flash).toBe('refill');
    expect(els['heart-vignette'].dataset.lowHealth).toBe('false');
    expect(els['heart-vignette'].dataset.reducedMotion).toBe('true');
    expect(els['health-hud'].dataset.heartCue).toBe('refill');
    expect(els['health-hud'].dataset.reducedMotion).toBe('true');
  });

  it('emits rising mint sparkles on Heart refill and keeps index.html / main.js invariants intact', () => {
    const scene = new THREE.Scene();
    const particles = createParticleSystem(scene);
    const up = { x: 0, y: 1, z: 0 };
    particles.spawnSparkle(0, 100, 0, up, 0x38e07b, 10, { gravity: -2.2, life: 0.55, critical: true });
    particles.update(0.25);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let sumY = 0;
    for (let i = 0; i < particles.meshes.sparks.count; i++) {
      particles.meshes.sparks.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      sumY += p.y;
    }
    expect(sumY / particles.meshes.sparks.count).toBeGreaterThan(100.4);

    const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(indexHtml).toContain('id="heart-vignette"');
    expect(indexHtml).toContain('body:not([data-screen="playing"]) #heart-vignette');

    const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    expect(mainJs.split(/\r?\n/).length).toBeLessThan(400);
  });
});
