import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FREEZE_WATCHDOG_MS, createSoundEngine } from '../src/audio/audio.js';
import { createAudioBus } from '../src/audio/audioBus.js';
import {
  createAudioFeedbackSubscriber,
  updateMusicFromState,
} from '../src/audio/audioWiring.js';
import {
  LOOKAHEAD_MS,
  MUSIC_BPM,
  MUSIC_STATES,
  MUSIC_STATE_MIX,
  QUANTIZE_STEPS_HALF_BAR,
  RESUME_LEAD_S,
  SCHEDULE_AHEAD_S,
  STEP_DURATION_S,
  STINGER_IDS,
  STINGER_MELODY_DUCK_FACTOR,
  createMusicSequencer,
  resolveMusicState,
} from '../src/audio/musicSequencer.js';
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

function createFakeAudioContext(options = {}) {
  const tracker = {
    nodes: [],
    oscillators: [],
    bufferSources: [],
    gains: [],
    filters: [],
    compressors: [],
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
      ctx.setState('running');
      return Promise.resolve();
    }),
    suspend: vi.fn(() => {
      tracker.suspendCalls++;
      ctx.setState('suspended');
      return Promise.resolve();
    }),
    createGain: vi.fn(() => {
      const node = makeNode('gain', { gain: createFakeAudioParam(1, tracker) });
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
    createWaveShaper: vi.fn(() => makeNode('waveshaper', { curve: null, oversample: 'none' })),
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
  });
  return ctx;
}

describe('Slice 1: Pure 5-state adaptive music resolver (ticket #128)', () => {
  it('resolves all 5 gameplay states across menus, driving, On foot, and high-intensity events', () => {
    expect(MUSIC_STATES).toEqual(['menu', 'cruising', 'onFoot', 'intense', 'ducked']);

    // 1. Menu: title & spendStars
    expect(resolveMusicState({ screen: 'title', driving: false })).toBe('menu');
    expect(resolveMusicState({ screen: 'spendStars', driving: false })).toBe('menu');
    expect(resolveMusicState({})).toBe('menu');

    // 2. Cruising: playing + driving without intensity flags
    expect(
      resolveMusicState({
        screen: 'playing',
        driving: true,
        isDinnerRushActive: false,
        hasActiveBoss: false,
        inOvertime: false,
      }),
    ).toBe('cruising');

    // 3. On foot / Yard Danger: playing + not driving without intensity flags
    expect(
      resolveMusicState({
        screen: 'playing',
        driving: false,
        isDinnerRushActive: false,
        hasActiveBoss: false,
        inOvertime: false,
      }),
    ).toBe('onFoot');

    // 4. Intense: Dinner Rush, active Boss, or Overtime while playing (driving OR On foot)
    expect(
      resolveMusicState({ screen: 'playing', driving: true, isDinnerRushActive: true }),
    ).toBe('intense');
    expect(
      resolveMusicState({ screen: 'playing', driving: false, hasActiveBoss: true }),
    ).toBe('intense');
    expect(
      resolveMusicState({ screen: 'playing', driving: true, inOvertime: true }),
    ).toBe('intense');

    // 5. Ducked: Pause, Level-Up, Shop, Settings, Shift Complete, Run Over (even if intense flags are true)
    for (const screen of ['paused', 'levelUp', 'shop', 'settings', 'shiftComplete', 'runOver']) {
      expect(
        resolveMusicState({
          screen,
          driving: true,
          isDinnerRushActive: true,
          hasActiveBoss: true,
          inOvertime: true,
        }),
      ).toBe('ducked');
    }
  });

  it('defines distinct vertical-remix stem presets and lowpass filter cutoffs for all 5 states', () => {
    for (const state of MUSIC_STATES) {
      const mix = MUSIC_STATE_MIX[state];
      expect(mix).toBeDefined();
      expect(mix.filterFreq).toBeGreaterThan(200);
      expect(mix.bass).toBeGreaterThanOrEqual(0);
      expect(mix.groove).toBeGreaterThanOrEqual(0);
      expect(mix.melody).toBeGreaterThanOrEqual(0);
      expect(mix.tension).toBeGreaterThanOrEqual(0);
    }

    // Ducked low-pass cutoff is sharply muffled and volume attenuated vs cruising
    expect(MUSIC_STATE_MIX.ducked.filterFreq).toBeLessThan(900);
    expect(MUSIC_STATE_MIX.ducked.groove).toBeLessThan(MUSIC_STATE_MIX.cruising.groove);
    expect(MUSIC_STATE_MIX.ducked.melody).toBeLessThan(MUSIC_STATE_MIX.cruising.melody);
    expect(MUSIC_STATE_MIX.ducked.tension).toBe(0);

    // Menu strips percussion relative to cruising
    expect(MUSIC_STATE_MIX.menu.groove).toBeLessThan(MUSIC_STATE_MIX.cruising.groove);
    expect(MUSIC_STATE_MIX.menu.tension).toBe(0);

    // On foot raises tension pulse and ducks melody vs cruising
    expect(MUSIC_STATE_MIX.onFoot.tension).toBeGreaterThan(0.5);
    expect(MUSIC_STATE_MIX.onFoot.melody).toBeLessThan(MUSIC_STATE_MIX.cruising.melody);

    // Intense maximizes energy across groove, melody, tension, and filter openness
    expect(MUSIC_STATE_MIX.intense.filterFreq).toBeGreaterThanOrEqual(MUSIC_STATE_MIX.cruising.filterFreq);
    expect(MUSIC_STATE_MIX.intense.groove).toBeGreaterThan(MUSIC_STATE_MIX.cruising.groove);
    expect(MUSIC_STATE_MIX.intense.tension).toBeGreaterThan(0.6);
  });
});

describe('Slice 2: Audio sub-graph, 0 KB procedural synthesis & 25ms/100ms lookahead (ticket #128)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('routes stem gains through lowpass musicFilter to musicBus, and stingerGain directly to musicBus', () => {
    const ctx = createFakeAudioContext({ initialTime: 1.0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const buffersBefore = ctx.tracker.buffersCreated.length;

    const seq = createMusicSequencer(bus, { initialState: 'cruising' });
    const nodes = seq.getNodes();

    expect(nodes.musicFilter.type).toBe('lowpass');
    expect(nodes.musicFilter.connectedTo).toContain(bus.musicBus);
    expect(nodes.bassGain.connectedTo).toContain(nodes.musicFilter);
    expect(nodes.grooveGain.connectedTo).toContain(nodes.musicFilter);
    expect(nodes.melodyGain.connectedTo).toContain(nodes.musicFilter);
    expect(nodes.tensionGain.connectedTo).toContain(nodes.musicFilter);

    // Stinger bus bypasses musicFilter so stingers stay crisp when music is lowpass-ducked
    expect(nodes.stingerGain.connectedTo).toContain(bus.musicBus);
    expect(nodes.stingerGain.connectedTo).not.toContain(nodes.musicFilter);

    // Zero new AudioBuffers allocated (reuses bus.noiseBuffers)
    expect(ctx.tracker.buffersCreated.length).toBe(buffersBefore);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    seq.dispose();
  });

  it('runs a 25 ms timer with 100 ms lookahead over ctx.currentTime with 0 KB external assets', () => {
    expect(LOOKAHEAD_MS).toBe(25);
    expect(SCHEDULE_AHEAD_S).toBeCloseTo(0.1, 4);
    expect(RESUME_LEAD_S).toBeCloseTo(0.05, 4);
    expect(MUSIC_BPM).toBe(128);
    expect(STEP_DURATION_S).toBeCloseTo(60 / 128 / 4, 6);

    const ctx = createFakeAudioContext({ initialTime: 2.0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const buffersAfterBus = ctx.tracker.buffersCreated.length;

    const intervalCalls = [];
    const seq = createMusicSequencer(bus, {
      initialState: 'cruising',
      setIntervalFn: (fn, ms) => {
        intervalCalls.push(ms);
        return setInterval(fn, ms);
      },
    });

    seq.start();
    expect(seq.isRunning()).toBe(true);
    expect(intervalCalls).toEqual([25]);

    // Advance 1 full bar (~1.875 s = 75 ticks of 25 ms) advancing audio clock in lockstep
    for (let i = 0; i < 75; i++) {
      ctx.advanceTime(0.025);
      vi.advanceTimersByTime(25);
    }

    // Every scheduled oscillator & noise source must start >= initialTime and within lookahead
    expect(ctx.tracker.oscillators.length).toBeGreaterThan(20);
    expect(ctx.tracker.bufferSources.length).toBeGreaterThan(4);
    for (const osc of ctx.tracker.oscillators) {
      expect(osc.startedAt).toBeGreaterThanOrEqual(2.0);
      expect(osc.stoppedAt).toBeGreaterThan(osc.startedAt);
    }
    for (const src of ctx.tracker.bufferSources) {
      // Noise hits reuse the pre-allocated shared noise buffers
      expect([bus.noiseBuffers.white, bus.noiseBuffers.pink]).toContain(src.buffer);
      expect(src.startedAt).toBeGreaterThanOrEqual(2.0);
      expect(src.stoppedAt).toBeGreaterThan(src.startedAt);
    }

    // Still 0 extra AudioBuffers allocated during a full bar of playback
    expect(ctx.tracker.buffersCreated.length).toBe(buffersAfterBus);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    seq.dispose();
    expect(seq.isRunning()).toBe(false);
  });
});

describe('Slice 3: Beat/half-bar quantized stem crossfades & 5-state vertical remixing (ticket #128)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('quantizes state transitions to beat boundaries (step % 4 === 0) without flipping mid-beat', () => {
    const ctx = createFakeAudioContext({ initialTime: 0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const seq = createMusicSequencer(bus, { initialState: 'cruising' });
    const nodes = seq.getNodes();

    seq.start();
    // Step 0 scheduled on first tick (nextNoteTime = 0.05 < 0.10)
    seq.tick();
    expect(seq.getState().currentStep).toBe(1);

    // Request transition to 'intense' mid-beat (at step 1)
    seq.setState('intense');
    expect(seq.getState().activeState).toBe('cruising');
    expect(seq.getState().pendingState).toBe('intense');
    // Stem gain must NOT have flipped mid-beat
    expect(nodes.tensionGain.gain.value).toBeCloseTo(MUSIC_STATE_MIX.cruising.tension, 3);

    // Advance through steps 1, 2, 3 (still mid-beat -> stays cruising)
    for (let s = 1; s < 4; s++) {
      ctx.advanceTime(STEP_DURATION_S);
      seq.tick();
      expect(seq.getState().activeState).toBe('cruising');
      expect(seq.getState().pendingState).toBe('intense');
    }

    // Next step is step 4 (beat boundary) -> commits smoothly via rampParam
    ctx.advanceTime(STEP_DURATION_S);
    seq.tick();
    expect(seq.getState().activeState).toBe('intense');
    expect(seq.getState().pendingState).toBeNull();
    expect(nodes.tensionGain.gain.value).toBeCloseTo(MUSIC_STATE_MIX.intense.tension, 3);
    expect(nodes.grooveGain.gain.value).toBeCloseTo(MUSIC_STATE_MIX.intense.groove, 3);
    expect(nodes.musicFilter.frequency.value).toBeCloseTo(MUSIC_STATE_MIX.intense.filterFreq, 1);

    // Verify rampParam used cancelScheduledValues + setValueAtTime + setTargetAtTime (no cancelAndHoldAtTime)
    const tensionOps = nodes.tensionGain.gain.calls.map((c) => c.op);
    expect(tensionOps).toContain('cancelScheduledValues');
    expect(tensionOps).toContain('setTargetAtTime');
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    seq.dispose();
  });

  it('supports half-bar quantization (step % 8 === 0) and lowpass-ducks modals smoothly', () => {
    const ctx = createFakeAudioContext({ initialTime: 0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const seq = createMusicSequencer(bus, {
      initialState: 'cruising',
      quantizeSteps: QUANTIZE_STEPS_HALF_BAR,
    });
    const nodes = seq.getNodes();

    seq.start();
    seq.tick(); // schedules step 0 -> currentStep=1
    seq.setState('ducked');

    // Advance through steps 1..7 -> must NOT flip before step 8
    for (let s = 1; s < 8; s++) {
      ctx.advanceTime(STEP_DURATION_S);
      seq.tick();
      expect(seq.getState().activeState).toBe('cruising');
    }

    // Step 8 (half-bar boundary) commits ducked lowpass filter & stem attenuation
    ctx.advanceTime(STEP_DURATION_S);
    seq.tick();
    expect(seq.getState().activeState).toBe('ducked');
    expect(nodes.musicFilter.frequency.value).toBeCloseTo(MUSIC_STATE_MIX.ducked.filterFreq, 1);
    expect(nodes.musicFilter.frequency.value).toBeLessThan(900);
    expect(nodes.grooveGain.gain.value).toBeCloseTo(MUSIC_STATE_MIX.ducked.groove, 3);
    expect(nodes.melodyGain.gain.value).toBeCloseTo(MUSIC_STATE_MIX.ducked.melody, 3);
    expect(nodes.tensionGain.gain.value).toBe(0);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    seq.dispose();
  });

  it('produces double-time intense hats & tension pulse vs stripped menu percussion', () => {
    function countNotesInBar(state) {
      const ctx = createFakeAudioContext({ initialTime: 0 });
      const bus = createAudioBus(ctx, { musicVolume: 0.7 });
      const seq = createMusicSequencer(bus, { initialState: state });
      seq.start();
      for (let s = 0; s < 16; s++) {
        seq.tick();
        ctx.advanceTime(STEP_DURATION_S);
      }
      const counts = {
        oscs: ctx.tracker.oscillators.length,
        noiseHits: ctx.tracker.bufferSources.length,
      };
      seq.dispose();
      return counts;
    }

    const menuCounts = countNotesInBar('menu');
    const cruisingCounts = countNotesInBar('cruising');
    const onFootCounts = countNotesInBar('onFoot');
    const intenseCounts = countNotesInBar('intense');

    // Menu strips percussion compared to cruising; intense has double-time 16th hats + snare
    expect(menuCounts.noiseHits).toBeLessThan(cruisingCounts.noiseHits);
    expect(intenseCounts.noiseHits).toBeGreaterThan(cruisingCounts.noiseHits);
    // Intense adds energetic arp + tension layers on top of cruising
    expect(intenseCounts.oscs).toBeGreaterThan(cruisingCounts.oscs);
    // On-foot yard tension drives active tension oscillators + tight percussion
    expect(onFootCounts.noiseHits).toBeGreaterThan(menuCounts.noiseHits);
    expect(onFootCounts.oscs).toBeGreaterThan(menuCounts.oscs);
  });
});

describe('Slice 4: Key-matched musical stingers bypassing lowpass filter & ducking melody (ticket #128)', () => {
  it('plays all marquee stingers through stingerGain -> musicBus (bypassing musicFilter) while ducking melodyGain', () => {
    expect(STINGER_IDS).toEqual([
      'deliveryComplete',
      'hotStreak',
      'levelUp',
      'synergy',
      'bossDefeated',
      'shiftComplete',
      'wreck',
      'runOver',
    ]);
    expect(STINGER_MELODY_DUCK_FACTOR).toBeGreaterThan(0);
    expect(STINGER_MELODY_DUCK_FACTOR).toBeLessThan(0.75);

    const ctx = createFakeAudioContext({ initialTime: 3.0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const seq = createMusicSequencer(bus, { initialState: 'ducked' });
    const nodes = seq.getNodes();

    // Even when the music bed is heavily lowpass-ducked (550 Hz), stingers route directly to musicBus
    expect(nodes.musicFilter.frequency.value).toBeLessThan(900);
    expect(nodes.stingerGain.connectedTo).toContain(bus.musicBus);
    expect(nodes.stingerGain.connectedTo).not.toContain(nodes.musicFilter);

    const signatures = new Set();
    for (const id of STINGER_IDS) {
      const oscStart = ctx.tracker.oscillators.length;
      const played = seq.playStinger(id, { streak: 3 });
      expect(played).toBe(true);

      const addedOscs = ctx.tracker.oscillators.slice(oscStart);
      expect(addedOscs.length).toBeGreaterThanOrEqual(3);
      // Every stinger oscillator feeds an envelope connected to stingerGain (bypassing musicFilter)
      for (const osc of addedOscs) {
        const env = osc.connectedTo[0];
        expect(env.connectedTo).toContain(nodes.stingerGain);
        expect(osc.startedAt).toBeGreaterThanOrEqual(ctx.currentTime);
        expect(osc.stoppedAt).toBeGreaterThan(osc.startedAt);
      }

      const pitchSig = addedOscs
        .map((o) => Math.round(o.frequency.calls[0]?.val ?? o.frequency.value))
        .join(',');
      signatures.add(pitchSig);
      ctx.advanceTime(1.0);
    }

    // Every stinger has a distinct musical contour
    expect(signatures.size).toBe(STINGER_IDS.length);

    // Unknown stinger returns false cleanly
    expect(seq.playStinger('nonexistent')).toBe(false);

    // Verify melody ducking + scheduled restore during cruising playback
    seq.setState('cruising', { immediate: true });
    const melodyBefore = nodes.melodyGain.gain.calls.length;
    const triggerTime = ctx.currentTime;
    seq.playStinger('deliveryComplete');
    const melodyDuckCalls = nodes.melodyGain.gain.calls.slice(melodyBefore);
    const targetCalls = melodyDuckCalls.filter((c) => c.op === 'setTargetAtTime');
    expect(targetCalls.length).toBeGreaterThanOrEqual(2);
    // First ramp ducks melody below cruising level; later ramp restores it after stinger duration
    expect(targetCalls[0].val).toBeCloseTo(
      MUSIC_STATE_MIX.cruising.melody * STINGER_MELODY_DUCK_FACTOR,
      3,
    );
    expect(targetCalls[targetCalls.length - 1].val).toBeCloseTo(MUSIC_STATE_MIX.cruising.melody, 3);
    expect(targetCalls[targetCalls.length - 1].time).toBeGreaterThan(triggerTime + 0.25);

    // Hot Streak scales pitch up with higher streak counts
    const s2Start = ctx.tracker.oscillators.length;
    seq.playStinger('hotStreak', { streak: 2 });
    const s2Freq = ctx.tracker.oscillators[s2Start].frequency.calls[0].val;
    ctx.advanceTime(0.8);
    const s5Start = ctx.tracker.oscillators.length;
    seq.playStinger('hotStreak', { streak: 5 });
    const s5Freq = ctx.tracker.oscillators[s5Start].frequency.calls[0].val;
    expect(s5Freq).toBeGreaterThan(s2Freq);

    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);
    seq.dispose();
  });
});

function createFakeEventTarget(extra = {}) {
  const map = new Map();
  return {
    ...extra,
    addEventListener: vi.fn((type, fn) => {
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

describe('Slice 5: Suspend/resume, 60 s jump no-burst guard & SoundEngine lifecycle (ticket #128)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resets nextNoteTime = ctx.currentTime + 0.05 after a 60 s suspend/resume OR stall with zero burst-scheduling', () => {
    const ctx = createFakeAudioContext({ initialTime: 10.0 });
    const bus = createAudioBus(ctx, { musicVolume: 0.7 });
    const seq = createMusicSequencer(bus, { initialState: 'cruising' });

    seq.start();
    seq.tick();
    const stepsBeforeSuspend = seq.getState().stepsScheduled;
    expect(stepsBeforeSuspend).toBe(1);

    // Suspend for 60 full seconds (simulating backgrounded tab / iOS interruption)
    seq.suspend();
    expect(seq.isRunning()).toBe(false);
    ctx.advanceTime(60.0); // now = 70.0
    vi.advanceTimersByTime(60000);
    // Zero steps scheduled while suspended!
    expect(seq.getState().stepsScheduled).toBe(stepsBeforeSuspend);

    // Resume: nextNoteTime must reset to ctx.currentTime + 0.05 (70.05), scheduling only 1 step on next tick
    const oscBeforeResume = ctx.tracker.oscillators.length;
    seq.resume();
    expect(seq.isRunning()).toBe(true);
    expect(seq.getState().nextNoteTime).toBeCloseTo(70.05, 4);
    const scheduledOnResume = seq.tick();
    expect(scheduledOnResume).toBe(1);
    const resumedOscs = ctx.tracker.oscillators.slice(oscBeforeResume);
    expect(resumedOscs.length).toBeGreaterThan(0);
    for (const osc of resumedOscs) {
      expect(osc.startedAt).toBeGreaterThanOrEqual(70.0);
      expect(osc.startedAt).toBeLessThanOrEqual(70.11);
    }

    // Even an unannounced 60 s main-thread stall inside tick() clamps nextNoteTime instead of bursting ~512 steps
    ctx.advanceTime(60.0); // now = 130.0
    const stepsBeforeStallTick = seq.getState().stepsScheduled;
    const scheduledAfterStall = seq.tick();
    expect(scheduledAfterStall).toBe(1);
    expect(seq.getState().stepsScheduled).toBe(stepsBeforeStallTick + 1);
    expect(ctx.tracker.cancelAndHoldCalls.length).toBe(0);

    seq.dispose();
  });

  it('stops lookahead timer on tab hide, iOS interrupted, mute, musicVolume=0, and masterVolume=0 inside createSoundEngine', async () => {
    let createdCtx = null;
    class MockAudioContext {
      constructor() {
        createdCtx = createFakeAudioContext({ target: this, initialState: 'running', initialTime: 4.0 });
      }
    }
    const win = createFakeEventTarget({ AudioContext: MockAudioContext });
    const doc = createFakeEventTarget({ visibilityState: 'visible' });
    const nav = { audioSession: { type: 'ambient' } };

    const engine = createSoundEngine({
      win,
      doc,
      nav,
      settings: { sound: true, masterVolume: 0.9, sfxVolume: 1, musicVolume: 0.7 },
    });

    await engine.unlock();
    const seq = engine.getMusicSequencer();
    expect(seq).not.toBeNull();
    expect(seq.isRunning()).toBe(true);

    // Advance 25 ms so a note schedules
    createdCtx.advanceTime(0.025);
    vi.advanceTimersByTime(25);
    expect(seq.getState().stepsScheduled).toBeGreaterThanOrEqual(1);

    // 1. musicVolume === 0 halts lookahead timer & silences stingers
    engine.setMusicVolume(0);
    expect(seq.isRunning()).toBe(false);
    const stepsAtZeroVol = seq.getState().stepsScheduled;
    createdCtx.advanceTime(1.0);
    vi.advanceTimersByTime(1000);
    expect(seq.getState().stepsScheduled).toBe(stepsAtZeroVol);
    expect(engine.playStinger('deliveryComplete')).toBe(false);

    // Raising musicVolume > 0 resumes lookahead timer cleanly with reset nextNoteTime
    engine.setMusicVolume(0.6);
    expect(seq.isRunning()).toBe(true);
    expect(seq.getState().nextNoteTime).toBeCloseTo(createdCtx.currentTime + 0.05, 4);

    // 2. Mute halts lookahead timer; unmute resumes
    engine.setMuted(true);
    expect(seq.isRunning()).toBe(false);
    expect(engine.playStinger('synergy')).toBe(false);
    engine.setMuted(false);
    expect(seq.isRunning()).toBe(true);

    // 3. masterVolume === 0 halts lookahead timer; raising restores
    engine.setMasterVolume(0);
    expect(seq.isRunning()).toBe(false);
    engine.setMasterVolume(0.8);
    expect(seq.isRunning()).toBe(true);

    // 4. Tab hide suspends lookahead timer; 60 s pass; tab visible + resume schedules NO burst
    doc.visibilityState = 'hidden';
    doc.dispatch('visibilitychange');
    expect(seq.isRunning()).toBe(false);
    const stepsHidden = seq.getState().stepsScheduled;
    createdCtx.advanceTime(60.0);
    vi.advanceTimersByTime(60000);
    expect(seq.getState().stepsScheduled).toBe(stepsHidden);

    // Simulate iOS 'interrupted' while hidden -> stays stopped
    createdCtx.setState('interrupted');
    expect(seq.isRunning()).toBe(false);

    // Return to foreground -> AudioContext resumes and music resumes cleanly with no backlog burst
    doc.visibilityState = 'visible';
    doc.dispatch('visibilitychange');
    await Promise.resolve();
    expect(createdCtx.state).toBe('running');
    expect(seq.isRunning()).toBe(true);
    expect(seq.getState().nextNoteTime).toBeCloseTo(createdCtx.currentTime + 0.05, 4);
    createdCtx.advanceTime(0.025);
    vi.advanceTimersByTime(25);
    expect(seq.getState().stepsScheduled - stepsHidden).toBeLessThanOrEqual(2);

    // 5. Freeze watchdog cycle suspends & cleanly recovers without burst
    await vi.advanceTimersByTimeAsync(FREEZE_WATCHDOG_MS);
    expect(createdCtx.tracker.cancelAndHoldCalls.length).toBe(0);

    engine.dispose();
    expect(seq.isRunning()).toBe(false);
  });
});

describe('Slice 6: audioWiring music state & marquee stinger integration (ticket #128)', () => {
  it('derives all 5 music states from Run state via getMusicIntensitySignals and forwards to sfx.setMusicState', () => {
    const setMusicState = vi.fn();
    const fakeSfx = { setMusicState };

    // Menu
    updateMusicFromState(fakeSfx, { menu: { screen: 'title' }, driving: false });
    // Cruising
    updateMusicFromState(fakeSfx, {
      menu: { screen: 'playing' },
      driving: true,
      runEvents: { dinnerRush: { active: false }, overtime: { active: false } },
      zombieSwarm: { zombies: [] },
    });
    // On foot
    updateMusicFromState(fakeSfx, {
      menu: { screen: 'playing' },
      driving: false,
      runEvents: { dinnerRush: { active: false }, overtime: { active: false } },
      zombieSwarm: { zombies: [] },
    });
    // Intense via active Boss Zombie
    updateMusicFromState(fakeSfx, {
      menu: { screen: 'playing' },
      driving: true,
      runEvents: { dinnerRush: { active: false }, overtime: { active: false } },
      zombieSwarm: { zombies: [{ type: 'boss', health: 300 }] },
    });
    // Intense via Dinner Rush
    updateMusicFromState(fakeSfx, {
      menu: { screen: 'playing' },
      driving: false,
      runEvents: { dinnerRush: { active: true }, overtime: { active: false } },
      zombieSwarm: { zombies: [] },
    });
    // Ducked in Shop / Shift Complete
    updateMusicFromState(fakeSfx, {
      menu: { screen: 'shop' },
      driving: true,
      runEvents: { dinnerRush: { active: true }, overtime: { active: false } },
      zombieSwarm: { zombies: [] },
    });

    expect(setMusicState.mock.calls.map((c) => c[0])).toEqual([
      'menu',
      'cruising',
      'onFoot',
      'intense',
      'intense',
      'ducked',
    ]);
  });

  it('triggers key-matched stingers and music state sync from semantic feedback events', () => {
    const stingers = [];
    const musicStates = [];
    const fakeSfx = {
      shoot: vi.fn(),
      hit: vi.fn(),
      zombiePop: vi.fn(),
      explosion: vi.fn(),
      smash: vi.fn(),
      collision: vi.fn(),
      wreck: vi.fn(),
      heartLoss: vi.fn(),
      heartRefill: vi.fn(),
      coin: vi.fn(),
      pickup: vi.fn(),
      delivery: vi.fn(),
      levelUp: vi.fn(),
      levelComplete: vi.fn(),
      gateOpen: vi.fn(),
      jump: vi.fn(),
      land: vi.fn(),
      driftBoostChime: vi.fn(),
      driftBoostRelease: vi.fn(),
      dinnerRush: vi.fn(),
      shiftComplete: vi.fn(),
      muteVehicle: vi.fn(),
      setMusicState: vi.fn((s) => musicStates.push(s)),
      playStinger: vi.fn((id, opts) => stingers.push([id, opts])),
    };
    const runState = {
      menu: { screen: 'playing' },
      driving: true,
      shopState: { gunId: 'dart' },
      runEvents: { dinnerRush: { active: false }, overtime: { active: false } },
      zombieSwarm: { zombies: [] },
    };

    const sub = createAudioFeedbackSubscriber(fakeSfx, runState);
    sub.onDeliveryEvent({ event: 'pickup' });
    sub.onDeliveryEvent({ event: 'completed', hotStreak: 1 });
    sub.onDeliveryEvent({ event: 'completed', hotStreak: 4 });
    sub.onLevelUp({});
    sub.onSynergyActivated({});
    sub.onBossDefeated({});
    sub.onShiftComplete({});
    sub.onCarWreck({});
    runState.menu.screen = 'runOver';
    sub.onScreenChange({ prev: 'playing', next: 'runOver' });
    // Returning from spendStars back to runOver must not replay the runOver stinger
    sub.onScreenChange({ prev: 'spendStars', next: 'runOver' });

    expect(stingers).toEqual([
      ['deliveryComplete', undefined],
      ['hotStreak', { streak: 4 }],
      ['levelUp', undefined],
      ['synergy', undefined],
      ['bossDefeated', undefined],
      ['shiftComplete', undefined],
      ['wreck', undefined],
      ['runOver', undefined],
    ]);
    expect(musicStates).toContain('ducked');
  });
});
