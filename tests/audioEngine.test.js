import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  LIMITER_DEFAULTS,
  NOISE_BUFFER_SECONDS,
  createAudioBus,
  rampParam,
} from '../src/audio/audioBus.js';
import {
  GUN_RECIPE_IDS,
  MAX_CC0_BUDGET_BYTES,
  SFX_PRIORITY,
  SWARM_COOLDOWNS_SEC,
  VOICE_CAP_DESKTOP,
  VOICE_CAP_MOBILE,
  createCc0ClipRegistry,
  createSfxPlayer,
  createVoicePool,
  voiceCapForQualityTier,
} from '../src/audio/sfxRecipes.js';
import {
  VEHICLE_PRESETS,
  VEHICLE_PRESET_IDS,
  createVehicleAudio,
} from '../src/audio/vehicleAudio.js';
import {
  FREEZE_WATCHDOG_MS,
  UNLOCK_GESTURE_EVENTS,
  createSoundEngine,
} from '../src/audio/audio.js';
import {
  createAudioFeedbackSubscriber,
  updateVehicleAudioFromState,
} from '../src/audio/audioWiring.js';
import { createDefaultSettings } from '../src/game/settings.js';
import { createModals } from '../src/ui/modals.js';

function createFakeAudioParam(initialValue = 0, tracker) {
  const calls = [];
  const param = {
    value: initialValue,
    calls,
    setValueAtTime: vi.fn((val, time) => {
      param.value = val;
      calls.push({ op: 'setValueAtTime', val, time });
    }),
    linearRampToValueAtTime: vi.fn((val, time) => {
      param.value = val;
      calls.push({ op: 'linearRampToValueAtTime', val, time });
    }),
    exponentialRampToValueAtTime: vi.fn((val, time) => {
      param.value = val;
      calls.push({ op: 'exponentialRampToValueAtTime', val, time });
    }),
    setTargetAtTime: vi.fn((val, time, tc) => {
      param.value = val;
      calls.push({ op: 'setTargetAtTime', val, time, tc });
    }),
    cancelScheduledValues: vi.fn((time) => {
      calls.push({ op: 'cancelScheduledValues', time });
    }),
    cancelAndHoldAtTime: vi.fn((time) => {
      tracker.cancelAndHoldCalls.push({ param, time });
      throw new Error('AudioParam.cancelAndHoldAtTime is forbidden (unsupported in Firefox)');
    }),
  };
  return param;
}

export function createFakeAudioContext(options = {}) {
  const tracker = {
    nodes: [],
    oscillators: [],
    bufferSources: [],
    gains: [],
    filters: [],
    compressors: [],
    waveShapers: [],
    buffersCreated: [],
    connections: [],
    cancelAndHoldCalls: [],
    resumeCalls: 0,
    suspendCalls: 0,
  };

  const listeners = new Map();

  const destination = { kind: 'destination' };

  function makeNode(kind, extra = {}) {
    const node = {
      kind,
      connectedTo: [],
      disconnected: false,
      connect: vi.fn((target) => {
        node.connectedTo.push(target);
        tracker.connections.push({ from: node, to: target });
        return target;
      }),
      disconnect: vi.fn(() => {
        node.disconnected = true;
      }),
      ...extra,
    };
    tracker.nodes.push(node);
    return node;
  }

  const ctx = options.target ?? {};
  Object.assign(ctx, {
    currentTime: options.initialTime ?? 0,
    sampleRate: options.sampleRate ?? 44100,
    state: options.initialState ?? 'running',
    destination,
    tracker,
    advanceTime(dt) {
      ctx.currentTime += dt;
    },
    setState(nextState) {
      ctx.state = nextState;
      for (const fn of listeners.get('statechange') ?? []) fn({ target: ctx });
    },
    addEventListener: vi.fn((event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
    }),
    removeEventListener: vi.fn((event, fn) => {
      listeners.get(event)?.delete(fn);
    }),
    resume: vi.fn(() => {
      tracker.resumeCalls++;
      if (options.resumeBehavior) {
        return Promise.resolve(options.resumeBehavior(ctx));
      }
      ctx.setState('running');
      return Promise.resolve();
    }),
    suspend: vi.fn(() => {
      tracker.suspendCalls++;
      ctx.setState('suspended');
      return Promise.resolve();
    }),
    createGain: vi.fn(() => {
      const node = makeNode('gain', {
        gain: createFakeAudioParam(1, tracker),
      });
      tracker.gains.push(node);
      return node;
    }),
    createDynamicsCompressor: vi.fn(() => {
      const node = makeNode('compressor', {
        threshold: createFakeAudioParam(-24, tracker),
        knee: createFakeAudioParam(30, tracker),
        ratio: createFakeAudioParam(12, tracker),
        attack: createFakeAudioParam(0.003, tracker),
        release: createFakeAudioParam(0.25, tracker),
      });
      tracker.compressors.push(node);
      return node;
    }),
    createOscillator: vi.fn(() => {
      const node = makeNode('oscillator', {
        type: 'sine',
        frequency: createFakeAudioParam(440, tracker),
        detune: createFakeAudioParam(0, tracker),
        startedAt: null,
        stoppedAt: null,
        start: vi.fn((t = ctx.currentTime) => {
          node.startedAt = t;
        }),
        stop: vi.fn((t = ctx.currentTime) => {
          node.stoppedAt = t;
        }),
      });
      tracker.oscillators.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => {
      const node = makeNode('filter', {
        type: 'lowpass',
        frequency: createFakeAudioParam(350, tracker),
        Q: createFakeAudioParam(1, tracker),
        gain: createFakeAudioParam(0, tracker),
      });
      tracker.filters.push(node);
      return node;
    }),
    createWaveShaper: vi.fn(() => {
      const node = makeNode('waveshaper', {
        curve: null,
        oversample: 'none',
      });
      tracker.waveShapers.push(node);
      return node;
    }),
    createBuffer: vi.fn((channels, length, sampleRate) => {
      const channelData = Array.from({ length: channels }, () => new Float32Array(length));
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (idx) => channelData[idx],
      };
      tracker.buffersCreated.push(buffer);
      return buffer;
    }),
    createBufferSource: vi.fn(() => {
      const node = makeNode('bufferSource', {
        buffer: null,
        loop: false,
        playbackRate: createFakeAudioParam(1, tracker),
        startedAt: null,
        stoppedAt: null,
        start: vi.fn((t = ctx.currentTime) => {
          node.startedAt = t;
        }),
        stop: vi.fn((t = ctx.currentTime) => {
          node.stoppedAt = t;
        }),
      });
      tracker.bufferSources.push(node);
      return node;
    }),
    decodeAudioData: vi.fn((arrayBuffer) => {
      if (options.decodeAudioData) return options.decodeAudioData(arrayBuffer);
      return Promise.resolve({
        numberOfChannels: 1,
        length: 4410,
        sampleRate: 44100,
        duration: 0.1,
        getChannelData: () => new Float32Array(4410),
      });
    }),
  });

  return ctx;
}

describe('Slice 1: Web Audio bus architecture & rampParam (ticket #127)', () => {
  it('routes sfxBus, vehicleBus, and musicBus -> masterGain -> DynamicsCompressorNode -> destination', () => {
    const ctx = createFakeAudioContext();
    const bus = createAudioBus(ctx, {
      masterVolume: 0.85,
      sfxVolume: 0.9,
      musicVolume: 0.65,
      muted: false,
    });

    expect(bus.sfxBus.connectedTo).toContain(bus.masterGain);
    expect(bus.vehicleBus.connectedTo).toContain(bus.masterGain);
    expect(bus.musicBus.connectedTo).toContain(bus.masterGain);
    expect(bus.masterGain.connectedTo).toContain(bus.limiter);
    expect(bus.limiter.connectedTo).toContain(ctx.destination);

    // Limiter defaults match ADR-0009 anti-clipping parameters.
    expect(bus.limiter.threshold.value).toBe(LIMITER_DEFAULTS.threshold);
    expect(bus.limiter.knee.value).toBe(LIMITER_DEFAULTS.knee);
    expect(bus.limiter.ratio.value).toBe(LIMITER_DEFAULTS.ratio);
    expect(bus.limiter.attack.value).toBe(LIMITER_DEFAULTS.attack);
    expect(bus.limiter.release.value).toBe(LIMITER_DEFAULTS.release);

    // Pre-allocated shared white + pink noise buffers (1.5 s mono each, allocated once).
    expect(ctx.tracker.buffersCreated.length).toBe(2);
    expect(bus.noiseBuffers.white.duration).toBeCloseTo(NOISE_BUFFER_SECONDS, 2);
    expect(bus.noiseBuffers.pink.duration).toBeCloseTo(NOISE_BUFFER_SECONDS, 2);
    expect(bus.noiseBuffers.white.numberOfChannels).toBe(1);
    expect(bus.noiseBuffers.pink.numberOfChannels).toBe(1);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);
  });

  it('updates master, sfx (sfxBus+vehicleBus), music, and mute volumes via rampParam without cancelAndHoldAtTime', () => {
    const ctx = createFakeAudioContext({ initialTime: 1.25 });
    const bus = createAudioBus(ctx, {
      masterVolume: 1,
      sfxVolume: 0.8,
      musicVolume: 0.5,
    });

    expect(bus.masterGain.gain.value).toBeCloseTo(1, 3);
    expect(bus.sfxBus.gain.value).toBeCloseTo(0.8, 3);
    expect(bus.vehicleBus.gain.value).toBeCloseTo(0.8, 3);
    expect(bus.musicBus.gain.value).toBeCloseTo(0.5, 3);

    bus.setMasterVolume(0.4);
    bus.setSfxVolume(0.25);
    bus.setMusicVolume(0.9);

    expect(bus.masterGain.gain.value).toBeCloseTo(0.4, 3);
    expect(bus.sfxBus.gain.value).toBeCloseTo(0.25, 3);
    expect(bus.vehicleBus.gain.value).toBeCloseTo(0.25, 3);
    expect(bus.musicBus.gain.value).toBeCloseTo(0.9, 3);

    bus.setMuted(true);
    expect(bus.isMuted()).toBe(true);
    expect(bus.masterGain.gain.value).toBe(0);

    bus.setMuted(false);
    expect(bus.isMuted()).toBe(false);
    expect(bus.masterGain.gain.value).toBeCloseTo(0.4, 3);

    // Background hidden ramp fades master to 0 and restores when visible.
    bus.setBackgroundHidden(true);
    expect(bus.masterGain.gain.value).toBe(0);
    bus.setBackgroundHidden(false);
    expect(bus.masterGain.gain.value).toBeCloseTo(0.4, 3);

    // Verify rampParam uses cancelScheduledValues + setValueAtTime + setTargetAtTime (never cancelAndHoldAtTime).
    const customParam = bus.sfxBus.gain;
    customParam.calls.length = 0;
    rampParam(customParam, 0.7, 2.5, 0.03);
    expect(customParam.calls.map((c) => c.op)).toEqual([
      'cancelScheduledValues',
      'setValueAtTime',
      'setTargetAtTime',
    ]);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);
  });
});

describe('Slice 2: Priority-capped SFX pool, 10 Gun recipes, swarm cooldowns & CC0 fallback', () => {
  it('enforces 12-voice Low/Medium and 16-voice High/Ultra caps with 3-tier priority eviction', () => {
    expect(voiceCapForQualityTier('low')).toBe(VOICE_CAP_MOBILE);
    expect(voiceCapForQualityTier('medium')).toBe(VOICE_CAP_MOBILE);
    expect(voiceCapForQualityTier('high')).toBe(VOICE_CAP_DESKTOP);
    expect(voiceCapForQualityTier('ultra')).toBe(VOICE_CAP_DESKTOP);
    expect(VOICE_CAP_MOBILE).toBe(12);
    expect(VOICE_CAP_DESKTOP).toBe(16);

    const pool = createVoicePool({ maxVoices: VOICE_CAP_MOBILE });
    const stops = [];

    // Fill all 12 mobile slots with Ambient (P3) voices.
    for (let i = 0; i < 12; i++) {
      const stopFn = vi.fn();
      stops.push(stopFn);
      const acq = pool.tryAcquire({
        eventKey: `ambient-${i}`,
        priority: SFX_PRIORITY.AMBIENT,
        now: 1.0 + i * 0.001,
        duration: 0.5,
        stopFn,
      });
      expect(acq.granted).toBe(true);
    }
    expect(pool.getActiveCount(1.05)).toBe(12);

    // Another Ambient voice is dropped when pool is full.
    const droppedAmbient = pool.tryAcquire({
      eventKey: 'ambient-overflow',
      priority: SFX_PRIORITY.AMBIENT,
      now: 1.05,
      duration: 0.5,
      stopFn: vi.fn(),
    });
    expect(droppedAmbient.granted).toBe(false);
    expect(droppedAmbient.reason).toBe('pool-full');

    // Gameplay (P2) steals oldest Ambient (P3) voice and stops it cleanly.
    const gameplayAcq = pool.tryAcquire({
      eventKey: 'shoot:dart',
      priority: SFX_PRIORITY.GAMEPLAY,
      now: 1.06,
      duration: 0.5,
      stopFn: vi.fn(),
    });
    expect(gameplayAcq.granted).toBe(true);
    expect(gameplayAcq.evicted).toBe(true);
    expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(pool.getActiveCount(1.06)).toBe(12);

    // Fill remaining 11 slots with Gameplay so all 12 slots are P2.
    for (let i = 1; i < 12; i++) {
      const acq = pool.tryAcquire({
        eventKey: `gameplay-${i}`,
        priority: SFX_PRIORITY.GAMEPLAY,
        now: 1.07 + i * 0.001,
        duration: 0.5,
        stopFn: vi.fn(),
      });
      expect(acq.granted).toBe(true);
    }
    // Now another Gameplay voice cannot steal Gameplay.
    const droppedGameplay = pool.tryAcquire({
      eventKey: 'gameplay-overflow',
      priority: SFX_PRIORITY.GAMEPLAY,
      now: 1.1,
      duration: 0.5,
      stopFn: vi.fn(),
    });
    expect(droppedGameplay.granted).toBe(false);

    // Critical (P1) steals oldest Gameplay (P2) so player hit/wreck/delivery is never dropped.
    const criticalAcq = pool.tryAcquire({
      eventKey: 'heartLoss',
      priority: SFX_PRIORITY.CRITICAL,
      now: 1.11,
      duration: 0.5,
      stopFn: vi.fn(),
    });
    expect(criticalAcq.granted).toBe(true);
    expect(criticalAcq.evicted).toBe(true);
    expect(pool.getActiveCount(1.11)).toBe(12);

    // Upgrading to desktop cap raises limit to 16 immediately.
    pool.setMaxVoices(VOICE_CAP_DESKTOP);
    expect(pool.getMaxVoices()).toBe(16);
    for (let i = 0; i < 4; i++) {
      const acq = pool.tryAcquire({
        eventKey: `extra-${i}`,
        priority: SFX_PRIORITY.AMBIENT,
        now: 1.12,
        duration: 0.5,
        stopFn: vi.fn(),
      });
      expect(acq.granted).toBe(true);
    }
    expect(pool.getActiveCount(1.12)).toBe(16);
  });

  it('throttles 150-Zombie swarm bursts via 45-60 ms cooldowns and applies subtle pitch jitter', () => {
    expect(SWARM_COOLDOWNS_SEC.zombiePop).toBeGreaterThanOrEqual(0.045);
    expect(SWARM_COOLDOWNS_SEC.zombiePop).toBeLessThanOrEqual(0.06);
    expect(SWARM_COOLDOWNS_SEC.hit).toBeGreaterThanOrEqual(0.045);
    expect(SWARM_COOLDOWNS_SEC.hit).toBeLessThanOrEqual(0.06);
    expect(SWARM_COOLDOWNS_SEC.scrape).toBeGreaterThanOrEqual(0.045);
    expect(SWARM_COOLDOWNS_SEC.scrape).toBeLessThanOrEqual(0.06);

    const ctx = createFakeAudioContext({ initialTime: 10 });
    const bus = createAudioBus(ctx);
    const rngSeq = [0.1, 0.9, 0.25, 0.75];
    let rngIdx = 0;
    const sfxPlayer = createSfxPlayer(bus, {
      maxVoices: 12,
      rng: () => rngSeq[rngIdx++ % rngSeq.length],
    });

    // Simulate 150 simultaneous Zombie pops in a single frame: only 1 triggers.
    let triggered = 0;
    for (let i = 0; i < 150; i++) {
      if (sfxPlayer.zombiePop()) triggered++;
    }
    expect(triggered).toBe(1);

    // Advance 30 ms (still inside cooldown) -> still blocked.
    ctx.advanceTime(0.03);
    expect(sfxPlayer.zombiePop()).toBe(false);

    // Advance another 30 ms (60 ms total > cooldown) -> triggers again with different jittered pitch.
    const oscBeforeSecond = ctx.tracker.oscillators.length;
    const firstStartFreq = ctx.tracker.oscillators[0].frequency.calls[0].val;
    ctx.advanceTime(0.03);
    expect(sfxPlayer.zombiePop()).toBe(true);
    const secondStartFreq = ctx.tracker.oscillators[oscBeforeSecond].frequency.calls[0].val;
    expect(secondStartFreq).not.toBeCloseTo(firstStartFreq, 4);
    // Within ±8% jitter window.
    const ratio = secondStartFreq / firstStartFreq;
    expect(ratio).toBeGreaterThan(0.84);
    expect(ratio).toBeLessThan(1.18);
  });

  it('synthesizes distinct procedural recipes for all 10 Guns with zero per-shot buffer allocs or setTimeout', () => {
    const expectedGuns = [
      'dart',
      'repeater',
      'burst',
      'scatter',
      'twin',
      'smg',
      'heavy',
      'sniper',
      'splash',
      'chaingun',
    ];
    expect(GUN_RECIPE_IDS).toEqual(expectedGuns);

    const ctx = createFakeAudioContext({ initialTime: 5 });
    const bus = createAudioBus(ctx);
    const initialBufferCount = ctx.tracker.buffersCreated.length; // 2 shared noise buffers
    const sfxPlayer = createSfxPlayer(bus, { maxVoices: 16, rng: () => 0.5 });

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const signatures = new Set();

    for (const gunId of expectedGuns) {
      ctx.advanceTime(1.0); // clear cooldowns and let prior voice finish
      const oscStart = ctx.tracker.oscillators.length;
      const bufSrcStart = ctx.tracker.bufferSources.length;
      const filterStart = ctx.tracker.filters.length;

      const fired = sfxPlayer.shoot(gunId);
      expect(fired, `gun ${gunId} should fire`).toBe(true);

      const addedOscs = ctx.tracker.oscillators.slice(oscStart);
      const addedNoise = ctx.tracker.bufferSources.slice(bufSrcStart);
      const addedFilters = ctx.tracker.filters.slice(filterStart);
      expect(addedOscs.length + addedNoise.length).toBeGreaterThan(0);

      const sig = JSON.stringify({
        oscs: addedOscs.map((o) => [
          o.type,
          Math.round(o.frequency.calls[0]?.val ?? 0),
          Math.round(o.frequency.calls[1]?.val ?? 0),
          Math.round(((o.stoppedAt ?? 0) - (o.startedAt ?? 0)) * 1000),
        ]),
        noise: addedNoise.length,
        filters: addedFilters.map((f) => f.type),
      });
      signatures.add(sig);
    }

    // All 10 Gun recipes produce distinct audio signatures.
    expect(signatures.size).toBe(10);
    // Zero AudioBuffer allocations per shot — strictly reuses the 2 pre-allocated shared noise buffers.
    expect(ctx.tracker.buffersCreated.length).toBe(initialBufferCount);
    // Zero setTimeout scheduling (everything scheduled on ctx.currentTime).
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);
    setTimeoutSpy.mockRestore();
  });

  it('enforces <= 1 MB CC0 MP3 manifest budget & license and falls back cleanly to procedural synthesis', async () => {
    expect(MAX_CC0_BUDGET_BYTES).toBe(1024 * 1024);
    const ctx = createFakeAudioContext({ initialTime: 2 });
    const bus = createAudioBus(ctx);
    const registry = createCc0ClipRegistry();

    // Rejects manifests exceeding 1 MB.
    const overBudget = await registry.loadManifest(
      [
        {
          key: 'delivery',
          file: 'delivery.mp3',
          source: 'Kenney',
          author: 'Kenney',
          license: 'CC0-1.0',
          url: '/assets/audio/delivery.mp3',
          bytes: MAX_CC0_BUDGET_BYTES + 1,
        },
      ],
      { ctx },
    );
    expect(overBudget.ok).toBe(false);
    expect(overBudget.reason).toBe('budget-exceeded');

    // Rejects non-CC0 licenses.
    const badLicense = await registry.loadManifest(
      [
        {
          key: 'delivery',
          file: 'delivery.mp3',
          source: 'Other',
          author: 'Someone',
          license: 'CC-BY-4.0',
          url: '/assets/audio/delivery.mp3',
          bytes: 12000,
        },
      ],
      { ctx },
    );
    expect(badLicense.ok).toBe(false);
    expect(badLicense.reason).toBe('invalid-license');

    // Decode failure or missing file does NOT throw and falls back to procedural.
    const failRes = await registry.loadManifest(
      [
        {
          key: 'delivery',
          file: 'delivery.mp3',
          source: 'Kenney',
          author: 'Kenney',
          license: 'CC0-1.0',
          url: '/assets/audio/delivery.mp3',
          bytes: 24000,
        },
      ],
      {
        ctx,
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) }),
        decodeAudioData: async () => {
          throw new Error('corrupt mp3');
        },
      },
    );
    expect(failRes.ok).toBe(true);
    expect(failRes.loadedCount).toBe(0);
    expect(registry.hasClip('delivery')).toBe(false);

    const fallbackFn = vi.fn(() => ({ duration: 0.2, stop: vi.fn() }));
    const usedFallback = registry.playClipOrProcedural('delivery', fallbackFn, {
      ctx,
      destination: bus.sfxBus,
      now: 2,
    });
    expect(usedFallback.source).toBe('procedural');
    expect(fallbackFn).toHaveBeenCalledTimes(1);

    // Valid CC0 MP3 clip decodes and plays via AudioBufferSourceNode without invoking procedural fallback.
    const okRes = await registry.loadManifest(
      [
        {
          key: 'delivery',
          file: 'delivery.mp3',
          source: 'Kenney',
          author: 'Kenney',
          license: 'CC0-1.0',
          url: '/assets/audio/delivery.mp3',
          bytes: 32000,
        },
      ],
      {
        ctx,
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(32) }),
      },
    );
    expect(okRes.ok).toBe(true);
    expect(okRes.loadedCount).toBe(1);
    expect(registry.hasClip('delivery')).toBe(true);

    const proceduralSkip = vi.fn();
    const playedClip = registry.playClipOrProcedural('delivery', proceduralSkip, {
      ctx,
      destination: bus.sfxBus,
      now: 2.5,
    });
    expect(playedClip.source).toBe('cc0-clip');
    expect(proceduralSkip).not.toHaveBeenCalled();
    expect(ctx.tracker.bufferSources.length).toBeGreaterThan(0);
  });
});

describe('Slice 3: Zero-allocation continuous procedural vehicle audio (ticket #127)', () => {
  it('allocates persistent graph once, updates via setTargetAtTime with zero per-frame allocations, and distinguishes all 6 Car presets', () => {
    expect(VEHICLE_PRESET_IDS).toEqual(['base', 'fast', 'heavy', 'drifty', 'ram', 'turbo']);

    const ctx = createFakeAudioContext({ initialTime: 1 });
    const bus = createAudioBus(ctx);
    const boostCues = [];
    const vehicle = createVehicleAudio(bus, {
      onBoostCue: (cue) => boostCues.push(cue),
    });

    // First active update builds persistent nodes once.
    vehicle.update({
      active: true,
      playing: true,
      driving: true,
      wrecked: false,
      speed: 10,
      maxSpeed: 20,
      throttle: 0.8,
      lateralSpeed: 0,
      drifting: false,
      onRoad: true,
      driftBoostTier: 0,
      driftBoostCharge: 0,
      preset: 'base',
    });
    const nodesAfterInit = ctx.tracker.nodes.length;
    const buffersAfterInit = ctx.tracker.buffersCreated.length;
    expect(nodesAfterInit).toBeGreaterThan(4);

    // Measure distinct engine pitch across all 6 presets at identical speed/throttle.
    const presetPitches = new Set();
    for (const presetId of VEHICLE_PRESET_IDS) {
      ctx.advanceTime(0.05);
      vehicle.update({
        active: true,
        playing: true,
        driving: true,
        wrecked: false,
        speed: 12,
        maxSpeed: 20,
        throttle: 0.7,
        lateralSpeed: 0,
        drifting: false,
        onRoad: true,
        driftBoostTier: 0,
        driftBoostCharge: 0,
        preset: presetId,
      });
      presetPitches.add(Math.round(vehicle.getDebugState().engineFreq * 10));
    }
    expect(presetPitches.size).toBe(6);

    // Simulate 100 driving frames with drifting, off-road surface, and 2-tier Drift Boost charge + release.
    for (let i = 0; i < 100; i++) {
      ctx.advanceTime(1 / 60);
      const drifting = i >= 10 && i < 70;
      const charge = drifting ? Math.min(1, (i - 10) / 50) : 0;
      const tier = !drifting ? 0 : i >= 55 ? 2 : i >= 25 ? 1 : 0;
      vehicle.update({
        active: true,
        playing: true,
        driving: true,
        wrecked: false,
        speed: 16,
        maxSpeed: 20,
        throttle: 1,
        lateralSpeed: drifting ? 5.5 : 0.1,
        drifting,
        onRoad: i % 2 === 0,
        driftBoostTier: tier,
        driftBoostCharge: charge,
        preset: 'turbo',
      });
    }

    // Strictly zero new audio node or buffer allocations across all updates.
    expect(ctx.tracker.nodes.length).toBe(nodesAfterInit);
    expect(ctx.tracker.buffersCreated.length).toBe(buffersAfterInit);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    // Boost tier 1, tier 2, and release cues fired in order.
    expect(boostCues).toEqual([
      { kind: 'chargeTier', tier: 1 },
      { kind: 'chargeTier', tier: 2 },
      { kind: 'release', tier: 2 },
    ]);

    // Verify Drift screech rises while drifting and drops to 0 when gripping.
    ctx.advanceTime(0.05);
    vehicle.update({
      active: true,
      playing: true,
      driving: true,
      wrecked: false,
      speed: 15,
      maxSpeed: 20,
      throttle: 1,
      lateralSpeed: 6,
      drifting: true,
      onRoad: true,
      driftBoostTier: 1,
      driftBoostCharge: 0.5,
      preset: 'drifty',
    });
    const driftSnap = vehicle.getDebugState();
    expect(driftSnap.driftGain).toBeGreaterThan(0.05);
    expect(driftSnap.driftFreq).toBeGreaterThanOrEqual(1400);
    expect(driftSnap.boostGain).toBeGreaterThan(0);
    expect(VEHICLE_PRESETS.turbo.pitchScale).toBeGreaterThan(VEHICLE_PRESETS.ram.pitchScale);
  });

  it('mutes all vehicle channels cleanly when On foot, paused, Wrecked, or hidden', () => {
    const ctx = createFakeAudioContext({ initialTime: 2 });
    const bus = createAudioBus(ctx);
    const vehicle = createVehicleAudio(bus);

    vehicle.update({
      active: true,
      playing: true,
      driving: true,
      wrecked: false,
      speed: 14,
      maxSpeed: 20,
      throttle: 1,
      lateralSpeed: 4,
      drifting: true,
      onRoad: false,
      driftBoostTier: 1,
      driftBoostCharge: 0.6,
      preset: 'fast',
    });
    expect(vehicle.getDebugState().engineGain).toBeGreaterThan(0);
    expect(vehicle.getDebugState().driftGain).toBeGreaterThan(0);
    expect(vehicle.getDebugState().surfaceGain).toBeGreaterThan(0);

    const silenceCases = [
      { playing: true, driving: false, wrecked: false, active: true },
      { playing: false, driving: true, wrecked: false, active: true },
      { playing: true, driving: true, wrecked: true, active: true },
      { playing: true, driving: true, wrecked: false, active: false },
    ];
    for (const flags of silenceCases) {
      ctx.advanceTime(0.05);
      vehicle.update({
        ...flags,
        speed: 14,
        maxSpeed: 20,
        throttle: 1,
        lateralSpeed: 4,
        drifting: true,
        onRoad: false,
        driftBoostTier: 1,
        driftBoostCharge: 0.6,
        preset: 'fast',
      });
      const snap = vehicle.getDebugState();
      expect(snap.engineGain).toBe(0);
      expect(snap.driftGain).toBe(0);
      expect(snap.surfaceGain).toBe(0);
      expect(snap.boostGain).toBe(0);
    }
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);
  });
});

function createFakeEventTarget(extra = {}) {
  const map = new Map();
  const recordedOptions = [];
  return {
    ...extra,
    recordedOptions,
    listenerCount(type) {
      return map.get(type)?.size ?? 0;
    },
    addEventListener: vi.fn((type, fn, opts) => {
      recordedOptions.push({ type, opts });
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    }),
    removeEventListener: vi.fn((type, fn) => {
      map.get(type)?.delete(fn);
    }),
    dispatch(type, event = {}) {
      for (const fn of Array.from(map.get(type) ?? [])) {
        fn(event);
      }
    },
  };
}

describe('Slice 4: SoundEngine bus seams & hardened iOS Safari audio lifecycle (ticket #127)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('unlocks on user gesture without { once: true }, preserves ambient audioSession, and exposes #128 musicBus seam', async () => {
    let resumeAttempts = 0;
    let createdCtx = null;
    class MockAudioContext {
      constructor() {
        createdCtx = createFakeAudioContext({
          target: this,
          initialState: 'suspended',
          resumeBehavior: (c) => {
            resumeAttempts++;
            // First gesture fails to transition to running (simulates iOS Safari touch quirk).
            if (resumeAttempts >= 2) c.setState('running');
          },
        });
      }
    }

    const win = createFakeEventTarget({ AudioContext: MockAudioContext });
    const doc = createFakeEventTarget({ visibilityState: 'visible' });
    const nav = { audioSession: { type: 'auto' } };

    const engine = createSoundEngine({
      win,
      doc,
      nav,
      settings: { sound: true, masterVolume: 0.85, sfxVolume: 0.9, musicVolume: 0.6 },
    });

    // Never uses { once: true } on unlock gesture listeners.
    expect(UNLOCK_GESTURE_EVENTS).toEqual(['pointerdown', 'touchend', 'click', 'keydown']);
    for (const rec of win.recordedOptions) {
      expect(rec.opts?.once).not.toBe(true);
      expect(rec.opts?.capture).toBe(true);
    }

    // Preserves 'ambient' audioSession (never hijacks background music with 'playback').
    expect(nav.audioSession.type).toBe('ambient');
    expect(engine.isUnlocked()).toBe(false);

    // First gesture attempts resume, remains suspended -> listeners STAY attached.
    win.dispatch('pointerdown');
    await Promise.resolve();
    expect(createdCtx).not.toBeNull();
    expect(engine.isUnlocked()).toBe(false);
    expect(win.listenerCount('pointerdown')).toBe(1);
    expect(win.listenerCount('touchend')).toBe(1);

    // Second gesture transitions ctx to 'running' -> listeners detach cleanly.
    win.dispatch('touchend');
    await Promise.resolve();
    expect(engine.isUnlocked()).toBe(true);
    expect(win.listenerCount('pointerdown')).toBe(0);
    expect(win.listenerCount('touchend')).toBe(0);
    expect(win.listenerCount('click')).toBe(0);
    expect(win.listenerCount('keydown')).toBe(0);

    // Downstream #128 adaptive music seams are exposed cleanly.
    expect(engine.getAudioContext()).toBe(createdCtx);
    expect(engine.getMusicBus()).not.toBeNull();
    expect(engine.getMusicBus().gain.value).toBeCloseTo(0.6, 3);
    expect(createdCtx.tracker.cancelAndHoldCalls.length).toBe(0);

    engine.dispose();
  });

  it('handles visibilitychange suspend/resume, iOS interrupted state, and 250 ms currentTime-freeze watchdog', async () => {
    let createdCtx = null;
    class MockAudioContext {
      constructor() {
        createdCtx = createFakeAudioContext({
          target: this,
          initialState: 'running',
          initialTime: 5.0,
        });
      }
    }

    const win = createFakeEventTarget({ AudioContext: MockAudioContext });
    const doc = createFakeEventTarget({ visibilityState: 'visible' });
    const nav = { audioSession: { type: 'ambient' } };

    const engine = createSoundEngine({
      win,
      doc,
      nav,
      settings: { sound: true, masterVolume: 0.8, sfxVolume: 1, musicVolume: 0.7 },
    });
    await engine.unlock();
    expect(engine.isUnlocked()).toBe(true);

    // Background tab -> ramp masterGain to 0 & suspend AudioContext.
    doc.visibilityState = 'hidden';
    doc.dispatch('visibilitychange');
    expect(engine.getBus().masterGain.gain.value).toBe(0);
    expect(createdCtx.tracker.suspendCalls).toBe(1);

    // Simulate iOS Safari moving context into 'interrupted' while backgrounded.
    createdCtx.setState('interrupted');
    expect(engine.isUnlocked()).toBe(false);

    // Return to foreground -> resumes from 'interrupted' and restores masterGain.
    doc.visibilityState = 'visible';
    doc.dispatch('visibilitychange');
    await Promise.resolve();
    expect(createdCtx.state).toBe('running');
    expect(createdCtx.tracker.resumeCalls).toBeGreaterThanOrEqual(1);
    expect(engine.getBus().masterGain.gain.value).toBeCloseTo(0.8, 3);

    // Freeze watchdog: currentTime stays frozen at 5.0 for 250 ms -> cycles suspend() -> resume() and re-arms unlock.
    const suspendsBeforeWatchdog = createdCtx.tracker.suspendCalls;
    const resumesBeforeWatchdog = createdCtx.tracker.resumeCalls;
    expect(FREEZE_WATCHDOG_MS).toBe(250);
    await vi.advanceTimersByTimeAsync(FREEZE_WATCHDOG_MS);
    expect(createdCtx.tracker.suspendCalls).toBe(suspendsBeforeWatchdog + 1);
    expect(createdCtx.tracker.resumeCalls).toBe(resumesBeforeWatchdog + 1);
    // Re-armed gesture listeners wait as fallback in case OS still requires a tap.
    expect(win.listenerCount('pointerdown')).toBe(1);

    // If currentTime DOES advance before 250 ms, watchdog does NOT unnecessarily cycle suspend.
    doc.visibilityState = 'hidden';
    doc.dispatch('visibilitychange');
    doc.visibilityState = 'visible';
    doc.dispatch('visibilitychange');
    await Promise.resolve();
    const suspendsHealthy = createdCtx.tracker.suspendCalls;
    createdCtx.advanceTime(0.12);
    await vi.advanceTimersByTimeAsync(FREEZE_WATCHDOG_MS);
    expect(createdCtx.tracker.suspendCalls).toBe(suspendsHealthy);
    expect(createdCtx.tracker.cancelAndHoldCalls.length).toBe(0);

    engine.dispose();
  });
});

describe('Slice 5: Semantic feedback wiring & vehicle telemetry adapter (ticket #127)', () => {
  it('routes semantic feedback events including Gun IDs, collisions, explosions, heart refill, and screen changes', () => {
    const calls = [];
    const fakeSfx = {
      shoot: vi.fn((id) => calls.push(['shoot', id])),
      hit: vi.fn(() => calls.push(['hit'])),
      zombiePop: vi.fn(() => calls.push(['zombiePop'])),
      explosion: vi.fn((r) => calls.push(['explosion', r])),
      smash: vi.fn(() => calls.push(['smash'])),
      collision: vi.fn((spd) => calls.push(['collision', spd])),
      wreck: vi.fn(() => calls.push(['wreck'])),
      heartLoss: vi.fn(() => calls.push(['heartLoss'])),
      heartRefill: vi.fn(() => calls.push(['heartRefill'])),
      coin: vi.fn(() => calls.push(['coin'])),
      pickup: vi.fn(() => calls.push(['pickup'])),
      delivery: vi.fn(() => calls.push(['delivery'])),
      levelUp: vi.fn(() => calls.push(['levelUp'])),
      gateOpen: vi.fn(() => calls.push(['gateOpen'])),
      jump: vi.fn(() => calls.push(['jump'])),
      land: vi.fn(() => calls.push(['land'])),
      driftBoostChime: vi.fn((t) => calls.push(['driftBoostChime', t])),
      driftBoostRelease: vi.fn((t) => calls.push(['driftBoostRelease', t])),
      dinnerRush: vi.fn(() => calls.push(['dinnerRush'])),
      shiftComplete: vi.fn(() => calls.push(['shiftComplete'])),
      muteVehicle: vi.fn(() => calls.push(['muteVehicle'])),
    };

    const sub = createAudioFeedbackSubscriber(fakeSfx, { shopState: { gunId: 'sniper' } });
    sub.onShot({ gun: { id: 'heavy' } });
    sub.onShot({}); // falls back to shopState equipped gun
    sub.onZombieHit({});
    sub.onZombieKilled({ batchIndex: 0 });
    sub.onZombieKilled({ batchIndex: 1 }); // coalesced at batchIndex 0
    sub.onExplosion({ radius: 5.5 });
    sub.onCarCollision({ speed: 12 });
    sub.onCarWreck({});
    sub.onHeartRefill({});
    sub.onDeliveryEvent({ event: 'pickup' });
    sub.onDeliveryEvent({ event: 'complete' });
    sub.onScreenChange({ prev: 'playing', next: 'paused' });

    expect(calls).toEqual([
      ['shoot', 'heavy'],
      ['shoot', 'sniper'],
      ['hit'],
      ['zombiePop'],
      ['explosion', 5.5],
      ['collision', 12],
      ['wreck'],
      ['muteVehicle'],
      ['heartRefill'],
      ['pickup'],
      ['delivery'],
      ['muteVehicle'],
    ]);
  });

  it('extracts vehicle telemetry from Run state and maps Starter Car null archetype to base preset', () => {
    const updateVehicle = vi.fn();
    const fakeSfx = { updateVehicle };
    const state = {
      menu: { screen: 'playing' },
      driving: true,
      activeCar: {
        archetype: null,
        pos: { x: 0, y: 1, z: 0 },
        vf: 12,
        vl: 3,
        drifting: true,
        wrecked: false,
        stats: { maxSpeed: 20 },
        driftBoostTier: 1,
        driftBoostCharge: 0.65,
      },
      planet: { layout: null, radius: 1500 },
    };
    updateVehicleAudioFromState(fakeSfx, state, { drive: { throttle: 0.9 } });
    expect(updateVehicle).toHaveBeenCalledTimes(1);
    expect(updateVehicle.mock.calls[0][0]).toMatchObject({
      playing: true,
      driving: true,
      wrecked: false,
      preset: 'base',
      maxSpeed: 20,
      throttle: 0.9,
      lateralSpeed: 3,
      drifting: true,
      driftBoostTier: 1,
      driftBoostCharge: 0.65,
    });
  });

  it('computes normalized boostCharge from car.driftCharge, forwards boostCancelled, and fires driftBoostRelease exactly once on release', async () => {
    const updateVehicle = vi.fn();
    const fakeSfx = { updateVehicle };
    const state = {
      menu: { screen: 'playing' },
      driving: true,
      activeCar: {
        archetype: 'turbo',
        pos: { x: 0, y: 1, z: 0 },
        vf: 16,
        vl: 4,
        drifting: true,
        wrecked: false,
        stats: { maxSpeed: 25 },
        driftCharge: 0.9,
        driftBoostTier: 1,
        lastWallImpact: { cancelledDrift: true },
      },
      planet: { layout: null, radius: 1500 },
    };
    updateVehicleAudioFromState(fakeSfx, state, { drive: { throttle: 1 } });
    const telemetry = updateVehicle.mock.calls[0][0];
    expect(telemetry.driftBoostCharge).toBeCloseTo(0.5, 3);
    expect(telemetry.boostCharge).toBeCloseTo(0.5, 3);
    expect(telemetry.boostTier).toBe(1);
    expect(telemetry.boostCancelled).toBe(true);

    // End-to-end with real createSoundEngine: releasing a Drift Boost triggers driftBoostRelease ONCE (not twice).
    class MockAudioContext {
      constructor() {
        createFakeAudioContext({ target: this, initialState: 'running' });
      }
    }
    const win = createFakeEventTarget({ AudioContext: MockAudioContext });
    const doc = createFakeEventTarget({ visibilityState: 'visible' });
    const engine = createSoundEngine({ win, doc, settings: { sound: true }, autoLifecycle: false });
    await engine.unlock();
    const sub = createAudioFeedbackSubscriber(engine, state);

    // Frame 1: drifting with Tier 1 charge
    state.activeCar.lastWallImpact = null;
    state.activeCar.drifting = true;
    state.activeCar.driftCharge = 1.0;
    state.activeCar.driftBoostTier = 1;
    updateVehicleAudioFromState(engine, state, { drive: { throttle: 1 } });
    const statsBeforeRelease = engine.getVoiceStats().granted;

    // Frame 2: Drift Boost releases (simulation emits onDriftBoost AND telemetry transitions to drifting=false, tier=0)
    state.activeCar.drifting = false;
    state.activeCar.driftCharge = 0;
    state.activeCar.driftBoostTier = 0;
    sub.onDriftBoost({ tier: 1 });
    updateVehicleAudioFromState(engine, state, { drive: { throttle: 1 } });

    const statsAfterRelease = engine.getVoiceStats().granted;
    expect(statsAfterRelease - statsBeforeRelease).toBe(1);
    engine.dispose();
  });

  it('wires Master, SFX, and Music Settings sliders to live audio bus gains and Sound mute toggle', async () => {
    let createdCtx = null;
    class MockAudioContext {
      constructor() {
        createdCtx = createFakeAudioContext({ target: this, initialState: 'running' });
      }
    }
    const win = createFakeEventTarget({ AudioContext: MockAudioContext });
    const docListeners = new Map();
    const elements = new Map();
    function makeEl(id, extra = {}) {
      const listeners = new Map();
      const attrs = new Map();
      const el = {
        id,
        value: '',
        textContent: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: {},
        classList: { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() },
        setAttribute: vi.fn((k, v) => attrs.set(k, v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        blur: vi.fn(),
        addEventListener: vi.fn((type, fn) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        }),
        dispatch(type) {
          for (const fn of listeners.get(type) ?? []) fn({ target: el });
        },
        ...extra,
      };
      elements.set(id, el);
      return el;
    }

    const soundBtn = makeEl('setting-sound');
    const masterSlider = makeEl('setting-master-volume');
    const masterVal = makeEl('setting-master-volume-value');
    const sfxSlider = makeEl('setting-sfx-volume');
    const sfxVal = makeEl('setting-sfx-volume-value');
    const musicSlider = makeEl('setting-music-volume');
    const musicVal = makeEl('setting-music-volume-value');

    const doc = {
      visibilityState: 'visible',
      body: { dataset: {} },
      getElementById: (id) => elements.get(id) ?? null,
      addEventListener: vi.fn((t, fn) => docListeners.set(t, fn)),
      removeEventListener: vi.fn(),
    };

    const settings = {
      ...createDefaultSettings(),
      sound: true,
      masterVolume: 0.85,
      sfxVolume: 0.9,
      musicVolume: 0.65,
    };
    const engine = createSoundEngine({ win, doc, settings });
    await engine.unlock();

    createModals({
      state: {
        settings,
        menu: { screen: 'settings' },
        resetConfirm: { pending: false },
        importConfirm: { pending: false },
        metaState: { stars: 0, upgrades: {} },
      },
      getActions: () => ({}),
      getActiveBackend: () => 'desktop',
      sfx: engine,
      onPwaReload: () => {},
      doc,
      win,
    });

    expect(masterSlider.value).toBe('85');
    expect(masterVal.textContent).toBe('85%');
    expect(sfxSlider.value).toBe('90');
    expect(sfxVal.textContent).toBe('90%');
    expect(musicSlider.value).toBe('65');
    expect(musicVal.textContent).toBe('65%');

    masterSlider.value = '50';
    masterSlider.dispatch('input');
    sfxSlider.value = '40';
    sfxSlider.dispatch('input');
    musicSlider.value = '30';
    musicSlider.dispatch('input');

    expect(settings.masterVolume).toBeCloseTo(0.5, 3);
    expect(settings.sfxVolume).toBeCloseTo(0.4, 3);
    expect(settings.musicVolume).toBeCloseTo(0.3, 3);
    expect(engine.getBus().masterGain.gain.value).toBeCloseTo(0.5, 3);
    expect(engine.getBus().sfxBus.gain.value).toBeCloseTo(0.4, 3);
    expect(engine.getBus().vehicleBus.gain.value).toBeCloseTo(0.4, 3);
    expect(engine.getBus().musicBus.gain.value).toBeCloseTo(0.3, 3);

    soundBtn.dispatch('click');
    expect(settings.sound).toBe(false);
    expect(engine.isMuted()).toBe(true);
    expect(engine.getBus().masterGain.gain.value).toBe(0);
    expect(createdCtx.tracker.cancelAndHoldCalls.length).toBe(0);

    engine.dispose();
  });
});
