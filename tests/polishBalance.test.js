import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { createSoundEngine } from '../src/audio/audio.js';
import { createParticleSystem } from '../src/render/effects.js';
import { ZOMBIE_CAP, spawnRateForTime, healthScaleForTime } from '../src/game/zombies.js';

function makeFakeAudioContext() {
  const oscCalls = [];
  class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = 'running';
      this.destination = {};
    }
    resume() {
      return Promise.resolve();
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscCalls.push(osc);
      return osc;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
    }
  }
  return { FakeAudioContext, oscCalls };
}

describe('Ticket #57 audio events and mute', () => {
  const origWindow = globalThis.window;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.window = origWindow;
  });

  it('emits tones for every required #57 event when unmuted and none when muted', () => {
    const { FakeAudioContext, oscCalls } = makeFakeAudioContext();
    globalThis.window = { AudioContext: FakeAudioContext };

    const sfx = createSoundEngine();
    const events = [
      'shoot',
      'hit',
      'zombiePop',
      'pickup',
      'coin',
      'delivery',
      'levelUp',
      'heartLoss',
      'wreck',
    ];

    for (const name of events) {
      expect(typeof sfx[name]).toBe('function');
      const before = oscCalls.length;
      sfx[name]();
      vi.runAllTimers();
      expect(oscCalls.length, `${name} should emit at least one tone`).toBeGreaterThan(before);
    }

    sfx.setMuted(true);
    expect(sfx.isMuted()).toBe(true);
    const mutedBefore = oscCalls.length;
    for (const name of events) {
      sfx[name]();
    }
    vi.runAllTimers();
    expect(oscCalls.length).toBe(mutedBefore);

    sfx.toggleMute();
    expect(sfx.isMuted()).toBe(false);
    sfx.zombiePop();
    vi.runAllTimers();
    expect(oscCalls.length).toBeGreaterThan(mutedBefore);
  });
});

describe('Ticket #57/#117 pooled particles, Zombie pop-apart, and coin sparkles', () => {
  it('uses fixed-capacity pooled InstancedMeshes, pops Zombies into pieces with no blood, and expires cleanly', () => {
    const scene = new THREE.Scene();
    const particles = createParticleSystem(scene);

    // Five pooled InstancedMesh draw calls added to the scene (cubes, smoke, sparks, decalRings, skids).
    expect(scene.children.length).toBe(5);
    for (const child of scene.children) {
      expect(child.isInstancedMesh).toBe(true);
    }
    expect(typeof particles.spawnPop).toBe('function');
    expect(typeof particles.spawnSparkle).toBe('function');

    // Pop a Zombie on the sphere; pieces stay non-blood toy colors.
    particles.spawnPop(0, 100, 0, { x: 0, y: 1, z: 0 }, 0x8fd175, 8);
    particles.spawnSparkle(0, 100, 0, { x: 0, y: 1, z: 0 }, 0xfbbf24, 6);

    expect(scene.children.length).toBe(5);
    expect(particles.getActiveCount()).toBe(14);

    particles.update(0.1);
    const totalRendered = scene.children.reduce((sum, m) => sum + m.count, 0);
    expect(totalRendered).toBe(14);

    // Advance past max lifetime so all particles expire.
    particles.update(2.0);
    expect(particles.getActiveCount()).toBe(0);
    expect(scene.children.reduce((sum, m) => sum + m.count, 0)).toBe(0);
  });
});

describe('Ticket #57 difficulty curve balance', () => {
  it('keeps the 150-Zombie cap, ramps to peak pressure before 12 min, and makes >20 min rare', () => {
    expect(ZOMBIE_CAP).toBe(150);
    expect(spawnRateForTime(0)).toBe(0); // inside Grace period
    expect(spawnRateForTime(720)).toBeGreaterThanOrEqual(5); // full swarm pressure by 12 min

    const hp12 = healthScaleForTime(720);
    const hp20 = healthScaleForTime(1200);
    // At 12 min (4 doublings): 16x HP — tough but survivable with upgrades.
    expect(hp12).toBeGreaterThanOrEqual(12);
    expect(hp12).toBeLessThanOrEqual(24);
    // At 20 min: >80x HP — surviving past 20 min is genuinely rare.
    expect(hp20).toBeGreaterThan(80);
  });
});
