// 0 KB procedural adaptive soundtrack lookahead sequencer across 5 gameplay states
// and key-matched arcade stingers (ADR-0009, ticket #128).
// Uses shared pre-allocated noise buffers from audioBus.js and rampParam()
// (NEVER AudioParam.cancelAndHoldAtTime).

import { rampParam } from './audioBus.js';

export const MUSIC_STATES = Object.freeze([
  'menu',
  'cruising',
  'onFoot',
  'intense',
  'ducked',
]);

export const MUSIC_BPM = 128;
export const STEPS_PER_BEAT = 4;
export const TOTAL_STEPS = 64; // 4 bars of 16th notes
export const STEP_DURATION_S = 60 / MUSIC_BPM / STEPS_PER_BEAT; // 0.1171875 s
export const LOOKAHEAD_MS = 25;
export const SCHEDULE_AHEAD_S = 0.1;
export const RESUME_LEAD_S = 0.05;
export const STALE_DRIFT_THRESHOLD_S = 0.25;
export const QUANTIZE_STEPS_BEAT = 4;
export const QUANTIZE_STEPS_HALF_BAR = 8;
export const MAX_STEPS_PER_TICK = 4;
export const STEM_CROSSFADE_TC_S = 0.11;
export const FILTER_CROSSFADE_TC_S = 0.1;
export const STINGER_MELODY_DUCK_FACTOR = 0.55; // ~ -5 dB brief duck while stinger plays

export const STINGER_IDS = Object.freeze([
  'deliveryComplete',
  'hotStreak',
  'levelUp',
  'synergy',
  'bossDefeated',
  'shiftComplete',
  'wreck',
  'runOver',
]);

// Key-matched C Major / A Minor arcade stinger note tables
const STINGER_RECIPES = Object.freeze({
  deliveryComplete: Object.freeze({
    duckDuration: 0.44,
    notes: [
      { offset: 0.0, midi: 72, dur: 0.1, type: 'triangle', gain: 0.22 },
      { offset: 0.08, midi: 76, dur: 0.1, type: 'triangle', gain: 0.23 },
      { offset: 0.16, midi: 79, dur: 0.12, type: 'square', gain: 0.16 },
      { offset: 0.25, midi: 86, dur: 0.22, type: 'triangle', gain: 0.24 },
    ],
  }),
  hotStreak: Object.freeze({
    duckDuration: 0.42,
    scaleByStreak: true,
    notes: [
      { offset: 0.0, midi: 72, dur: 0.08, type: 'square', gain: 0.15 },
      { offset: 0.07, midi: 79, dur: 0.08, type: 'square', gain: 0.16 },
      { offset: 0.14, midi: 84, dur: 0.1, type: 'triangle', gain: 0.24 },
      { offset: 0.22, midi: 88, dur: 0.2, type: 'triangle', gain: 0.25 },
    ],
  }),
  levelUp: Object.freeze({
    duckDuration: 0.52,
    notes: [
      { offset: 0.0, midi: 77, dur: 0.11, type: 'square', gain: 0.16 },
      { offset: 0.11, midi: 79, dur: 0.11, type: 'square', gain: 0.17 },
      { offset: 0.22, midi: 84, dur: 0.28, type: 'triangle', gain: 0.26 },
      { offset: 0.22, midi: 76, dur: 0.28, type: 'triangle', gain: 0.16 },
    ],
  }),
  synergy: Object.freeze({
    duckDuration: 0.56,
    notes: [
      { offset: 0.0, midi: 72, dur: 0.12, type: 'triangle', gain: 0.2 },
      { offset: 0.07, midi: 76, dur: 0.12, type: 'triangle', gain: 0.2 },
      { offset: 0.14, midi: 79, dur: 0.14, type: 'triangle', gain: 0.21 },
      { offset: 0.21, midi: 83, dur: 0.18, type: 'sine', gain: 0.2 },
      { offset: 0.28, midi: 86, dur: 0.28, type: 'triangle', gain: 0.24 },
    ],
  }),
  bossDefeated: Object.freeze({
    duckDuration: 0.64,
    notes: [
      { offset: 0.0, midi: 67, dur: 0.1, type: 'sawtooth', gain: 0.14 },
      { offset: 0.09, midi: 72, dur: 0.11, type: 'square', gain: 0.17 },
      { offset: 0.18, midi: 76, dur: 0.11, type: 'square', gain: 0.17 },
      { offset: 0.27, midi: 79, dur: 0.13, type: 'square', gain: 0.18 },
      { offset: 0.36, midi: 84, dur: 0.3, type: 'triangle', gain: 0.28 },
    ],
  }),
  shiftComplete: Object.freeze({
    duckDuration: 0.72,
    notes: [
      { offset: 0.0, midi: 72, dur: 0.1, type: 'triangle', gain: 0.22 },
      { offset: 0.09, midi: 76, dur: 0.1, type: 'triangle', gain: 0.22 },
      { offset: 0.18, midi: 79, dur: 0.1, type: 'square', gain: 0.17 },
      { offset: 0.27, midi: 81, dur: 0.12, type: 'triangle', gain: 0.22 },
      { offset: 0.38, midi: 79, dur: 0.1, type: 'triangle', gain: 0.2 },
      { offset: 0.48, midi: 84, dur: 0.32, type: 'triangle', gain: 0.28 },
    ],
  }),
  wreck: Object.freeze({
    duckDuration: 0.46,
    notes: [
      { offset: 0.0, midi: 67, dur: 0.08, type: 'sawtooth', gain: 0.15 },
      { offset: 0.08, midi: 66, dur: 0.08, type: 'sawtooth', gain: 0.15 },
      { offset: 0.16, midi: 65, dur: 0.08, type: 'sawtooth', gain: 0.14 },
      { offset: 0.24, midi: 64, dur: 0.08, type: 'triangle', gain: 0.18 },
      { offset: 0.32, midi: 60, dur: 0.18, type: 'triangle', gain: 0.2 },
    ],
  }),
  runOver: Object.freeze({
    duckDuration: 0.66,
    notes: [
      { offset: 0.0, midi: 76, dur: 0.13, type: 'triangle', gain: 0.2 },
      { offset: 0.13, midi: 74, dur: 0.13, type: 'triangle', gain: 0.2 },
      { offset: 0.26, midi: 72, dur: 0.14, type: 'triangle', gain: 0.21 },
      { offset: 0.4, midi: 69, dur: 0.14, type: 'triangle', gain: 0.2 },
      { offset: 0.52, midi: 67, dur: 0.26, type: 'sine', gain: 0.22 },
    ],
  }),
});

const DUCKED_SCREENS = new Set([
  'paused',
  'levelUp',
  'shop',
  'settings',
  'shiftComplete',
  'runOver',
]);

/**
 * Vertical-remix stem levels and lowpass filter settings per gameplay state.
 * Stems: bass, groove (kick/snare/hat), melody (chord/arp + bright lead), tension (yard/horde ostinato).
 */
export const MUSIC_STATE_MIX = Object.freeze({
  menu: Object.freeze({
    filterFreq: 4500,
    filterQ: 0.7,
    bass: 0.58,
    groove: 0.22,
    melody: 0.46,
    tension: 0,
  }),
  cruising: Object.freeze({
    filterFreq: 8500,
    filterQ: 0.7,
    bass: 0.8,
    groove: 0.78,
    melody: 0.78,
    tension: 0,
  }),
  onFoot: Object.freeze({
    filterFreq: 5800,
    filterQ: 1.2,
    bass: 0.75,
    groove: 0.65,
    melody: 0.22,
    tension: 0.78,
  }),
  intense: Object.freeze({
    filterFreq: 10000,
    filterQ: 0.9,
    bass: 0.88,
    groove: 0.95,
    melody: 0.86,
    tension: 0.88,
  }),
  ducked: Object.freeze({
    filterFreq: 550,
    filterQ: 0.8,
    bass: 0.42,
    groove: 0.12,
    melody: 0.14,
    tension: 0,
  }),
});

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function setParamImmediate(param, value, now) {
  if (!param) return;
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, now);
  } else if ('value' in param) {
    param.value = value;
  }
}

// 4-bar Saturday-morning arcade progression in C Major / A Minor (64 sixteenth steps)
// Bar 0: C major | Bar 1: G major | Bar 2: A minor | Bar 3: F major -> G major
const BASS_PATTERN = [
  // Bar 0 (C)
  48, 0, 48, 0, 52, 0, 55, 0, 48, 0, 60, 0, 55, 0, 52, 0,
  // Bar 1 (G)
  43, 0, 43, 0, 47, 0, 50, 0, 43, 0, 55, 0, 50, 0, 47, 0,
  // Bar 2 (Am)
  45, 0, 45, 0, 48, 0, 52, 0, 45, 0, 57, 0, 52, 0, 48, 0,
  // Bar 3 (F -> G)
  41, 0, 41, 0, 45, 0, 48, 0, 43, 0, 47, 0, 50, 0, 55, 0,
];

const ON_FOOT_BASS_PATTERN = [
  // Tighter syncopated root-fifth pulse for Yard Danger
  45, 0, 45, 52, 45, 0, 52, 0, 45, 0, 48, 0, 45, 52, 43, 0,
  43, 0, 43, 50, 43, 0, 50, 0, 43, 0, 47, 0, 43, 50, 45, 0,
  45, 0, 45, 52, 45, 0, 52, 0, 45, 0, 55, 0, 52, 0, 48, 0,
  41, 0, 41, 48, 41, 0, 48, 0, 43, 0, 47, 0, 50, 0, 43, 0,
];

const MELODY_PATTERN = [
  // Bar 0 (C): cheerful bouncy arcade hook
  72, 0, 76, 0, 79, 0, 76, 79, 84, 0, 79, 0, 76, 0, 74, 0,
  // Bar 1 (G)
  71, 0, 74, 0, 79, 0, 74, 0, 79, 0, 83, 0, 79, 0, 74, 0,
  // Bar 2 (Am)
  72, 0, 76, 0, 81, 0, 79, 76, 72, 0, 76, 0, 79, 0, 76, 0,
  // Bar 3 (F -> G turnaround)
  77, 0, 76, 0, 72, 0, 69, 0, 74, 0, 79, 0, 83, 0, 79, 0,
];

const INTENSE_ARP_PATTERN = [
  // Energetic upper-octave 16th arp accents for Dinner Rush / Boss / Overtime
  84, 79, 88, 79, 84, 79, 88, 84, 91, 88, 84, 79, 88, 84, 79, 76,
  79, 83, 86, 83, 79, 83, 86, 91, 86, 83, 79, 83, 86, 83, 79, 74,
  81, 84, 88, 84, 81, 84, 88, 93, 88, 84, 81, 76, 84, 81, 79, 76,
  77, 81, 84, 81, 77, 81, 84, 88, 79, 83, 86, 91, 86, 83, 86, 91,
];

const CHORD_PAD_VOICINGS = [
  [60, 64, 67], // C major
  [55, 59, 62], // G major
  [57, 60, 64], // A minor
  [53, 57, 60], // F major (steps 48-55)
  [55, 59, 62], // G major (steps 56-63)
];

const TENSION_OSTINATO = [
  57, 60, 64, 60, 57, 60, 64, 67, 57, 60, 64, 60, 57, 64, 60, 55,
];

/**
 * Pure 5-state adaptive music resolver.
 * @param {{
 *   screen?: string,
 *   driving?: boolean,
 *   isDinnerRushActive?: boolean,
 *   hasActiveBoss?: boolean,
 *   inOvertime?: boolean,
 *   dinnerRush?: boolean,
 *   bossInRange?: boolean,
 *   overtime?: boolean,
 * }} [signals]
 * @returns {'menu'|'cruising'|'onFoot'|'intense'|'ducked'}
 */
export function resolveMusicState(signals = {}) {
  const screen = signals?.screen ?? 'title';
  if (DUCKED_SCREENS.has(screen)) return 'ducked';
  if (screen !== 'playing') return 'menu';
  const isIntense = Boolean(
    signals.isDinnerRushActive ||
      signals.hasActiveBoss ||
      signals.inOvertime ||
      signals.dinnerRush ||
      signals.bossInRange ||
      signals.overtime,
  );
  if (isIntense) return 'intense';
  return signals.driving ? 'cruising' : 'onFoot';
}

function normalizeState(state) {
  return MUSIC_STATES.includes(state) ? state : 'menu';
}

/**
 * Create the 0 KB procedural Web Audio adaptive music sequencer.
 * Sub-graph:
 *   [bassGain, grooveGain, melodyGain, tensionGain] -> musicFilter (lowpass) -> bus.musicBus
 *   stingerGain -> bus.musicBus (bypasses lowpass filter)
 * @param {ReturnType<import('./audioBus.js').createAudioBus>} bus
 * @param {{
 *   initialState?: 'menu'|'cruising'|'onFoot'|'intense'|'ducked',
 *   bpm?: number,
 *   lookaheadMs?: number,
 *   scheduleAheadS?: number,
 *   quantizeSteps?: number,
 *   setIntervalFn?: typeof setInterval,
 *   clearIntervalFn?: typeof clearInterval,
 * }} [options]
 */
export function createMusicSequencer(bus, options = {}) {
  const ctx = bus.ctx;
  const bpm = Number.isFinite(options.bpm) && options.bpm > 0 ? options.bpm : MUSIC_BPM;
  const stepDurationS = 60 / bpm / STEPS_PER_BEAT;
  const lookaheadMs =
    Number.isFinite(options.lookaheadMs) && options.lookaheadMs > 0
      ? options.lookaheadMs
      : LOOKAHEAD_MS;
  const scheduleAheadS =
    Number.isFinite(options.scheduleAheadS) && options.scheduleAheadS > 0
      ? options.scheduleAheadS
      : SCHEDULE_AHEAD_S;
  const quantizeSteps =
    Number.isFinite(options.quantizeSteps) && options.quantizeSteps >= 1
      ? Math.trunc(options.quantizeSteps)
      : QUANTIZE_STEPS_BEAT;
  const setIntervalFn = options.setIntervalFn ?? globalThis.setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? globalThis.clearInterval;

  let activeState = normalizeState(options.initialState ?? 'menu');
  let pendingState = null;
  let currentStep = 0;
  let nextNoteTime = (ctx.currentTime ?? 0) + RESUME_LEAD_S;
  let timerId = null;
  let running = false;
  let disposed = false;
  let stepsScheduled = 0;
  let melodyDuckUntil = 0;

  // Internal stem sub-graph
  const musicFilter = ctx.createBiquadFilter();
  musicFilter.type = 'lowpass';
  const bassGain = ctx.createGain();
  const grooveGain = ctx.createGain();
  const melodyGain = ctx.createGain();
  const tensionGain = ctx.createGain();
  const stingerGain = ctx.createGain();

  bassGain.connect(musicFilter);
  grooveGain.connect(musicFilter);
  melodyGain.connect(musicFilter);
  tensionGain.connect(musicFilter);
  musicFilter.connect(bus.musicBus);
  // Stingers route directly to musicBus, bypassing musicFilter
  stingerGain.connect(bus.musicBus);

  const initNow = ctx.currentTime ?? 0;
  const initMix = MUSIC_STATE_MIX[activeState];
  setParamImmediate(musicFilter.frequency, initMix.filterFreq, initNow);
  setParamImmediate(musicFilter.Q, initMix.filterQ, initNow);
  setParamImmediate(bassGain.gain, initMix.bass, initNow);
  setParamImmediate(grooveGain.gain, initMix.groove, initNow);
  setParamImmediate(melodyGain.gain, initMix.melody, initNow);
  setParamImmediate(tensionGain.gain, initMix.tension, initNow);
  setParamImmediate(stingerGain.gain, 1.0, initNow);

  function applyMix(mix, time) {
    rampParam(musicFilter.frequency, mix.filterFreq, time, FILTER_CROSSFADE_TC_S);
    rampParam(musicFilter.Q, mix.filterQ, time, FILTER_CROSSFADE_TC_S);
    rampParam(bassGain.gain, mix.bass, time, STEM_CROSSFADE_TC_S);
    rampParam(grooveGain.gain, mix.groove, time, STEM_CROSSFADE_TC_S);
    if (time < melodyDuckUntil) {
      rampParam(melodyGain.gain, mix.melody * STINGER_MELODY_DUCK_FACTOR, time, 0.04);
      if (typeof melodyGain.gain.setTargetAtTime === 'function') {
        melodyGain.gain.setTargetAtTime(mix.melody, melodyDuckUntil, 0.08);
      }
    } else {
      rampParam(melodyGain.gain, mix.melody, time, STEM_CROSSFADE_TC_S);
    }
    rampParam(tensionGain.gain, mix.tension, time, STEM_CROSSFADE_TC_S);
  }

  function playStinger(stingerId, opts = {}) {
    if (disposed) return false;
    const recipe = STINGER_RECIPES[stingerId];
    if (!recipe) return false;
    const now = ctx.currentTime ?? 0;
    const streakBonus = recipe.scaleByStreak
      ? Math.min(7, Math.max(0, Math.trunc(Number(opts.streak) || 1) - 1))
      : 0;
    for (let i = 0; i < recipe.notes.length; i++) {
      const note = recipe.notes[i];
      scheduleTone({
        type: note.type,
        freq: midiToHz(note.midi + streakBonus),
        startTime: now + note.offset,
        duration: note.dur,
        peakGain: note.gain,
        dest: stingerGain,
      });
    }
    // Briefly duck melody stem without touching stingerGain (which bypasses musicFilter)
    const baseMelody = MUSIC_STATE_MIX[activeState].melody;
    melodyDuckUntil = Math.max(melodyDuckUntil, now + recipe.duckDuration);
    rampParam(melodyGain.gain, baseMelody * STINGER_MELODY_DUCK_FACTOR, now, 0.025);
    if (typeof melodyGain.gain.setTargetAtTime === 'function') {
      melodyGain.gain.setTargetAtTime(baseMelody, melodyDuckUntil, 0.08);
    }
    return true;
  }

  function scheduleTone({ type, freq, endFreq, startTime, duration, peakGain, dest, detune = 0 }) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    setParamImmediate(osc.frequency, freq, startTime);
    if (endFreq && endFreq !== freq && typeof osc.frequency.exponentialRampToValueAtTime === 'function') {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    if (detune && osc.detune) {
      setParamImmediate(osc.detune, detune, startTime);
    }
    setParamImmediate(env.gain, 0.0001, startTime);
    if (typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    } else {
      setParamImmediate(env.gain, peakGain, startTime);
    }
    if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    }
    osc.connect(env);
    env.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  function scheduleNoiseHit({ buffer, filterType, filterFreq, filterQ, startTime, duration, peakGain, dest }) {
    if (!buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    setParamImmediate(filter.frequency, filterFreq, startTime);
    setParamImmediate(filter.Q, filterQ, startTime);
    const env = ctx.createGain();
    setParamImmediate(env.gain, peakGain, startTime);
    if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    }
    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(startTime);
    src.stop(startTime + duration + 0.015);
  }

  function scheduleGroove(step, time) {
    const mix = MUSIC_STATE_MIX[activeState];
    if (mix.groove <= 0.001) return;
    const stepInBar = step % 16;
    const isMenu = activeState === 'menu';
    const isIntense = activeState === 'intense';
    const isOnFoot = activeState === 'onFoot';

    // Kick drum: four-on-the-floor / syncopated arcade groove; stripped in menu
    const triggerKick = isMenu
      ? stepInBar === 0 || stepInBar === 8
      : stepInBar === 0 || stepInBar === 8 || (!isOnFoot && stepInBar === 10) || (isIntense && stepInBar === 14);
    if (triggerKick) {
      scheduleTone({
        type: 'sine',
        freq: isIntense ? 148 : 132,
        endFreq: 42,
        startTime: time,
        duration: 0.095,
        peakGain: isMenu ? 0.24 : 0.34,
        dest: grooveGain,
      });
    }

    // Snare on 2 & 4 (steps 4 & 12), skipped in chill menu
    if (!isMenu && (stepInBar === 4 || stepInBar === 12)) {
      scheduleNoiseHit({
        buffer: bus.noiseBuffers?.white,
        filterType: 'bandpass',
        filterFreq: 1850,
        filterQ: 1.1,
        startTime: time,
        duration: 0.095,
        peakGain: 0.2,
        dest: grooveGain,
      });
      scheduleTone({
        type: 'triangle',
        freq: 205,
        endFreq: 110,
        startTime: time,
        duration: 0.055,
        peakGain: 0.14,
        dest: grooveGain,
      });
    }

    // Hi-hats: double-time 16ths in intense/onFoot, 8ths in cruising, gentle off-beat in menu
    let triggerHat = false;
    let openHat = false;
    if (isIntense) {
      triggerHat = true;
      openHat = stepInBar === 6 || stepInBar === 14;
    } else if (isOnFoot) {
      triggerHat = stepInBar % 2 === 0 || stepInBar % 4 === 3;
    } else if (isMenu) {
      triggerHat = stepInBar === 2 || stepInBar === 10;
    } else {
      triggerHat = stepInBar % 2 === 0;
      openHat = stepInBar === 14;
    }
    if (triggerHat) {
      scheduleNoiseHit({
        buffer: bus.noiseBuffers?.white,
        filterType: 'highpass',
        filterFreq: openHat ? 6400 : 7600,
        filterQ: 0.8,
        startTime: time,
        duration: openHat ? 0.095 : 0.032,
        peakGain: isMenu ? 0.05 : openHat ? 0.12 : 0.085,
        dest: grooveGain,
      });
    }
  }

  function scheduleBass(step, time) {
    const mix = MUSIC_STATE_MIX[activeState];
    if (mix.bass <= 0.001) return;
    const pattern = activeState === 'onFoot' ? ON_FOOT_BASS_PATTERN : BASS_PATTERN;
    const midi = pattern[step % pattern.length];
    if (!midi) return;
    const freq = midiToHz(midi);
    scheduleTone({
      type: 'triangle',
      freq,
      startTime: time,
      duration: activeState === 'onFoot' ? stepDurationS * 0.8 : stepDurationS * 1.45,
      peakGain: 0.24,
      dest: bassGain,
    });
    if (activeState === 'cruising' || activeState === 'intense') {
      scheduleTone({
        type: 'sawtooth',
        freq: freq * 2,
        startTime: time,
        duration: stepDurationS * 0.7,
        peakGain: 0.055,
        dest: bassGain,
      });
    }
  }

  function scheduleMelodyAndPad(step, time) {
    const mix = MUSIC_STATE_MIX[activeState];
    if (mix.melody <= 0.001) return;
    // Soft chord pad hit at the start of each bar (and half-bar in bar 3 turnaround)
    const stepInBar = step % 16;
    if (stepInBar === 0 || (step === 56)) {
      const chordIdx = step < 16 ? 0 : step < 32 ? 1 : step < 48 ? 2 : step < 56 ? 3 : 4;
      const chord = CHORD_PAD_VOICINGS[chordIdx];
      for (let i = 0; i < chord.length; i++) {
        scheduleTone({
          type: 'triangle',
          freq: midiToHz(chord[i]),
          startTime: time,
          duration: stepDurationS * 6.5,
          peakGain: 0.048,
          dest: melodyGain,
        });
      }
    }

    const leadMidi = MELODY_PATTERN[step % MELODY_PATTERN.length];
    if (leadMidi) {
      scheduleTone({
        type: activeState === 'menu' ? 'triangle' : 'square',
        freq: midiToHz(leadMidi),
        startTime: time,
        duration: stepDurationS * 1.35,
        peakGain: activeState === 'menu' ? 0.095 : 0.085,
        dest: melodyGain,
      });
    }

    // Intense energetic lead/arp layer
    if (activeState === 'intense') {
      const arpMidi = INTENSE_ARP_PATTERN[step % INTENSE_ARP_PATTERN.length];
      if (arpMidi) {
        scheduleTone({
          type: 'triangle',
          freq: midiToHz(arpMidi),
          startTime: time,
          duration: stepDurationS * 0.75,
          peakGain: 0.068,
          dest: melodyGain,
        });
      }
    }
  }

  function scheduleTension(step, time) {
    const mix = MUSIC_STATE_MIX[activeState];
    if (mix.tension <= 0.001) return;
    if (activeState === 'onFoot' && step % 2 !== 0) return;
    const midi = TENSION_OSTINATO[step % TENSION_OSTINATO.length];
    scheduleTone({
      type: 'sawtooth',
      freq: midiToHz(midi),
      startTime: time,
      duration: stepDurationS * 0.65,
      peakGain: activeState === 'intense' ? 0.07 : 0.06,
      dest: tensionGain,
    });
  }

  function scheduleStep(step, time) {
    if (pendingState !== null && step % quantizeSteps === 0) {
      activeState = pendingState;
      pendingState = null;
      applyMix(MUSIC_STATE_MIX[activeState], time);
    }
    scheduleGroove(step, time);
    scheduleBass(step, time);
    scheduleMelodyAndPad(step, time);
    scheduleTension(step, time);
    stepsScheduled += 1;
  }

  function tick() {
    if (!running || disposed) return 0;
    if (ctx.state && ctx.state !== 'running') {
      suspend();
      return 0;
    }
    const now = ctx.currentTime ?? 0;
    if (nextNoteTime < now - STALE_DRIFT_THRESHOLD_S) {
      nextNoteTime = now + RESUME_LEAD_S;
    }
    let scheduled = 0;
    while (nextNoteTime < now + scheduleAheadS && scheduled < MAX_STEPS_PER_TICK) {
      scheduleStep(currentStep, nextNoteTime);
      currentStep = (currentStep + 1) % TOTAL_STEPS;
      nextNoteTime += stepDurationS;
      scheduled += 1;
    }
    return scheduled;
  }

  function start() {
    if (disposed || running) return false;
    if (ctx.state && ctx.state !== 'running') return false;
    const now = ctx.currentTime ?? 0;
    nextNoteTime = now + RESUME_LEAD_S;
    running = true;
    applyMix(MUSIC_STATE_MIX[activeState], now);
    timerId = setIntervalFn(tick, lookaheadMs);
    return true;
  }

  function suspend() {
    if (timerId !== null) {
      clearIntervalFn(timerId);
      timerId = null;
    }
    running = false;
  }

  function resume() {
    // Snap to a beat boundary on resume so playback re-enters cleanly on a downbeat.
    currentStep = currentStep - (currentStep % STEPS_PER_BEAT);
    return start();
  }

  function setState(nextState, { immediate = false } = {}) {
    const normalized = normalizeState(nextState);
    if (!immediate && normalized === activeState && pendingState === null) {
      return activeState;
    }
    if (immediate || !running) {
      const changed = normalized !== activeState;
      activeState = normalized;
      pendingState = null;
      if (immediate || changed) {
        applyMix(MUSIC_STATE_MIX[activeState], ctx.currentTime ?? 0);
      }
      return activeState;
    }
    if (normalized === activeState) {
      pendingState = null;
      return activeState;
    }
    pendingState = normalized;
    return activeState;
  }

  function dispose() {
    disposed = true;
    suspend();
    bassGain.disconnect?.();
    grooveGain.disconnect?.();
    melodyGain.disconnect?.();
    tensionGain.disconnect?.();
    stingerGain.disconnect?.();
    musicFilter.disconnect?.();
  }

  return {
    start,
    resume,
    suspend,
    tick,
    setState,
    playStinger,
    dispose,
    isRunning: () => running,
    getState: () => ({
      activeState,
      pendingState,
      currentStep,
      nextNoteTime,
      running,
      stepsScheduled,
    }),
    getNodes: () => ({
      musicFilter,
      bassGain,
      grooveGain,
      melodyGain,
      tensionGain,
      stingerGain,
    }),
  };
}
