import { describe, expect, it } from 'vitest';
import { createRunState, FIXED_DT } from '../src/game/runState.js';
import { createFeedbackRouter, createSimulation } from '../src/game/simulation.js';
import { createMetaState } from '../src/game/metaProgression.js';
import { play } from '../src/ui/menus.js';
import { exitCarOnSphere } from '../src/game/carModel.js';
import { spawnZombie } from '../src/game/zombies.js';

function makeNeutralCmd(overrides = {}) {
  return {
    drive: { throttle: 0, steer: 0, handbrake: false },
    walk: { moveX: 0, moveZ: 0 },
    aimPoint: null,
    aimYaw: null,
    aimActive: false,
    fire: false,
    action: false,
    jump: false,
    ...overrides,
  };
}

describe('Semantic feedback router & simulation seam (ticket #114)', () => {
  it('fans out semantic feedback events to multiple subscribers without requiring every handler', () => {
    const seen = [];
    const router = createFeedbackRouter([
      {
        onShot(payload) {
          seen.push(['a:shot', payload.driving]);
        },
        onLevelUp(payload) {
          seen.push(['a:level', payload.level]);
        },
      },
      {
        onShot(payload) {
          seen.push(['b:shot', payload.gun.id]);
        },
      },
    ]);

    router.emit('onShot', { driving: true, gun: { id: 'dart' }, origin: { x: 0, y: 1, z: 0 } });
    router.emit('onLevelUp', { level: 2 });
    router.emit('onJump', {});

    expect(seen).toEqual([
      ['a:shot', true],
      ['b:shot', 'dart'],
      ['a:level', 2],
    ]);
  });

  it('resets transient state on applyPlanet and notifies onPlanetReset listeners', () => {
    const state = createRunState({
      seed: 12345,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    const resets = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([]),
      onPlanetReset: [(payload) => resets.push(payload.seed)],
      onScreenChange: [],
      getHorizonDist: () => 220,
      storage: null,
    });

    state.gun.burstRemaining = 3;
    state.shots.push({ id: 'stale' });
    state.lastDrivingSwapSpotId = 'spot-1';
    state.lastCarCollision = { kind: 'tree' };

    sim.applyPlanet();

    expect(state.gun.burstRemaining).toBe(0);
    expect(state.shots).toHaveLength(0);
    expect(state.lastDrivingSwapSpotId).toBeNull();
    expect(state.lastCarCollision).toBeNull();
    expect(resets).toEqual([12345]);
  });

  it('returns { halted: false } during normal play and emits onShot when firing', () => {
    const state = createRunState({
      seed: 4242,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    const events = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onShot(payload) {
            events.push({ type: 'shot', driving: payload.driving, gunId: payload.gun.id });
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage: null,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);

    const res = sim.stepSimulation(makeNeutralCmd({ fire: true }), FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });

    expect(res.halted).toBe(false);
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].type).toBe('shot');
    expect(events[0].driving).toBe(true);
    expect(state.shots.length).toBeGreaterThan(0);
  });

  it('returns { halted: true } and emits onHeartLoss + onScreenChange when player dies on foot', () => {
    const state = createRunState({
      seed: 777,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    const events = [];
    const screenTransitions = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onHeartLoss(payload) {
            events.push(['heartLoss', payload.heartsRemaining]);
          },
        },
      ]),
      onScreenChange: [(ev) => screenTransitions.push(ev)],
      getHorizonDist: () => 220,
      storage: null,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);
    sim.notifyScreenChange();
    exitCarOnSphere(state.player, state.activeCar, state.planet.radius);
    state.driving = false;
    state.player.hearts = 1;
    state.player.hitGraceTimer = 0;
    spawnZombie(state.zombieSwarm, 'walker', { ...state.player.pos });

    const res = sim.stepSimulation(makeNeutralCmd(), FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });

    expect(res.halted).toBe(true);
    expect(state.menu.screen).toBe('runOver');
    expect(events).toEqual([['heartLoss', 0]]);
    expect(screenTransitions.at(-1)).toEqual({ prev: 'playing', next: 'runOver' });
  });

  it('returns { halted: true } and emits onLevelUp when killing a zombie levels up the driver', () => {
    const state = createRunState({
      seed: 909,
      settings: { sound: true, cameraShake: true },
      metaState: createMetaState(),
    });
    const events = [];
    const sim = createSimulation({
      state,
      feedback: createFeedbackRouter([
        {
          onLevelUp(payload) {
            events.push(['levelUp', payload.level]);
          },
          onZombieKilled(payload) {
            events.push(['killed', payload.zombie.type]);
          },
        },
      ]),
      getHorizonDist: () => 220,
      storage: null,
    });
    sim.applyPlanet();
    state.menu = play(state.menu);
    state.progression.xp = state.progression.xpToNext - 1;
    state.activeCar.vf = 18;
    spawnZombie(state.zombieSwarm, 'walker', { ...state.activeCar.pos });

    const res = sim.stepSimulation(makeNeutralCmd(), FIXED_DT, {
      activeBackend: 'desktop',
      clearAction: () => {},
      clearJump: () => {},
    });

    expect(res.halted).toBe(true);
    expect(state.menu.screen).toBe('levelUp');
    expect(events).toContainEqual(['killed', 'walker']);
    expect(events).toContainEqual(['levelUp', 2]);
  });
});
