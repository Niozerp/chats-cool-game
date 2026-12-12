// Zero-allocation continuous procedural vehicle audio synth (ADR-0009, ticket #127).
// Allocates persistent oscillators, filters, and shared-noise looping sources ONCE
// on first active update, then updates exclusively via AudioParam.setTargetAtTime
// through rampParam (never calling AudioParam.cancelAndHoldAtTime).

import { rampParam } from './audioBus.js';

export const VEHICLE_PRESET_IDS = Object.freeze([
  'base',
  'fast',
  'heavy',
  'drifty',
  'ram',
  'turbo',
]);

export const VEHICLE_PRESETS = Object.freeze({
  base: Object.freeze({
    id: 'base',
    pitchScale: 1.0,
    subWeight: 0.45,
    filterQ: 2.4,
    overdrive: 0.18,
    whineGain: 0,
  }),
  fast: Object.freeze({
    id: 'fast',
    pitchScale: 1.28,
    subWeight: 0.3,
    filterQ: 3.2,
    overdrive: 0.22,
    whineGain: 0.018,
  }),
  heavy: Object.freeze({
    id: 'heavy',
    pitchScale: 0.72,
    subWeight: 0.7,
    filterQ: 2.0,
    overdrive: 0.34,
    whineGain: 0,
  }),
  drifty: Object.freeze({
    id: 'drifty',
    pitchScale: 1.12,
    subWeight: 0.5,
    filterQ: 3.6,
    overdrive: 0.26,
    whineGain: 0.012,
  }),
  ram: Object.freeze({
    id: 'ram',
    pitchScale: 0.66,
    subWeight: 0.78,
    filterQ: 1.8,
    overdrive: 0.4,
    whineGain: 0,
  }),
  turbo: Object.freeze({
    id: 'turbo',
    pitchScale: 1.42,
    subWeight: 0.34,
    filterQ: 4.0,
    overdrive: 0.28,
    whineGain: 0.05,
  }),
});

const ENGINE_TC = 0.04;
const DRIFT_TC = 0.03;
const MUTE_TC = 0.04;

// Pre-built soft-clip saturation curve shared across all vehicle synth instances (zero runtime allocs).
const SHARED_WARMTH_CURVE = (() => {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * 1.65);
  }
  return curve;
})();

export function resolveVehiclePreset(presetId) {
  if (typeof presetId === 'string' && VEHICLE_PRESETS[presetId]) {
    return VEHICLE_PRESETS[presetId];
  }
  return VEHICLE_PRESETS.base;
}

/**
 * Simulated 3-gear sawtooth RPM curve mapping normalized speed (0..1) and
 * throttle load (0..1) to a normalized RPM value (0..1).
 */
export function computeSimulatedRpm(normSpeed, throttleLoad = 0) {
  const s = Math.max(0, Math.min(1.25, normSpeed));
  const load = Math.max(0, Math.min(1, Math.abs(throttleLoad)));
  let gearRpm;
  if (s < 0.38) {
    gearRpm = s / 0.38;
  } else if (s < 0.74) {
    gearRpm = 0.36 + ((s - 0.38) / 0.36) * 0.64;
  } else {
    gearRpm = 0.48 + Math.min(1, (s - 0.74) / 0.36) * 0.52;
  }
  return Math.max(0, Math.min(1.15, gearRpm * 0.85 + load * 0.22));
}

function safeStop(node) {
  try {
    if (node && typeof node.stop === 'function') node.stop();
  } catch {
    // Ignore already-stopped nodes.
  }
}

function safeDisconnect(node) {
  try {
    if (node && typeof node.disconnect === 'function') node.disconnect();
  } catch {
    // Ignore disconnect errors on minimal mocks.
  }
}

/**
 * Create the persistent zero-allocation procedural vehicle synth connected to `bus.vehicleBus`.
 * @param {ReturnType<import('./audioBus.js').createAudioBus>} bus
 * @param {{ onBoostCue?: (cue: { kind: 'chargeTier' | 'release', tier: number }) => void }} [options]
 */
export function createVehicleAudio(bus, { onBoostCue = null } = {}) {
  let initialized = false;
  let disposed = false;
  let lastPresetId = 'base';
  let lastOnRoad = null;
  let prevBoostTier = 0;
  let prevDrifting = false;

  // Persistent graph handles (allocated once).
  let engineOsc = null;
  let subOsc = null;
  let subGain = null;
  let whineOsc = null;
  let whineGain = null;
  let engineFilter = null;
  let engineShaper = null;
  let engineGain = null;

  let driftSource = null;
  let driftFilter = null;
  let driftGain = null;

  let surfaceSource = null;
  let surfaceFilter = null;
  let surfaceGain = null;

  let boostOsc = null;
  let boostFilter = null;
  let boostGain = null;

  const debugState = {
    initialized: false,
    preset: 'base',
    engineFreq: 45,
    filterCutoff: 220,
    engineGain: 0,
    driftFreq: 1400,
    driftGain: 0,
    surfaceFreq: 180,
    surfaceGain: 0,
    boostFreq: 280,
    boostGain: 0,
    onRoad: true,
  };

  function initGraph() {
    if (initialized || disposed) return true;
    const ctx = bus?.ctx;
    if (!ctx || typeof ctx.createOscillator !== 'function') return false;
    const now = ctx.currentTime ?? 0;

    // 1. Engine chain: sawtooth fundamental + triangle sub-octave + subtle turbo whine
    //    -> resonant LP filter -> WaveShaper warmth -> engineGain -> vehicleBus.
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.setValueAtTime(45, now);

    subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(22.5, now);

    subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.45, now);

    whineOsc = ctx.createOscillator();
    whineOsc.type = 'sine';
    whineOsc.frequency.setValueAtTime(112.5, now);

    whineGain = ctx.createGain();
    whineGain.gain.setValueAtTime(0, now);

    engineGain = ctx.createGain();
    engineGain.gain.setValueAtTime(0, now);

    let engineHead = engineGain;
    if (typeof ctx.createWaveShaper === 'function') {
      engineShaper = ctx.createWaveShaper();
      engineShaper.curve = SHARED_WARMTH_CURVE;
      engineShaper.oversample = 'none';
      engineShaper.connect(engineGain);
      engineHead = engineShaper;
    }
    if (typeof ctx.createBiquadFilter === 'function') {
      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.setValueAtTime(220, now);
      engineFilter.Q.setValueAtTime(2.4, now);
      engineFilter.connect(engineHead);
      engineHead = engineFilter;
    }
    engineOsc.connect(engineHead);
    subOsc.connect(subGain);
    subGain.connect(engineHead);
    whineOsc.connect(whineGain);
    whineGain.connect(engineHead);
    engineGain.connect(bus.vehicleBus);

    engineOsc.start(now);
    subOsc.start(now);
    whineOsc.start(now);

    // 2. Drift tire screech: looping shared white noise -> BP filter (Q=8, 1400..2400 Hz) -> driftGain.
    if (bus.noiseBuffers?.white && typeof ctx.createBufferSource === 'function') {
      driftSource = ctx.createBufferSource();
      driftSource.buffer = bus.noiseBuffers.white;
      driftSource.loop = true;
      driftGain = ctx.createGain();
      driftGain.gain.setValueAtTime(0, now);
      if (typeof ctx.createBiquadFilter === 'function') {
        driftFilter = ctx.createBiquadFilter();
        driftFilter.type = 'bandpass';
        driftFilter.frequency.setValueAtTime(1400, now);
        driftFilter.Q.setValueAtTime(8, now);
        driftSource.connect(driftFilter);
        driftFilter.connect(driftGain);
      } else {
        driftSource.connect(driftGain);
      }
      driftGain.connect(bus.vehicleBus);
      driftSource.start(now);
    }

    // 3. Surface hum: looping shared pink noise -> Road LP (180 Hz) / Off-road BP (420 Hz) -> surfaceGain.
    if (bus.noiseBuffers?.pink && typeof ctx.createBufferSource === 'function') {
      surfaceSource = ctx.createBufferSource();
      surfaceSource.buffer = bus.noiseBuffers.pink;
      surfaceSource.loop = true;
      surfaceGain = ctx.createGain();
      surfaceGain.gain.setValueAtTime(0, now);
      if (typeof ctx.createBiquadFilter === 'function') {
        surfaceFilter = ctx.createBiquadFilter();
        surfaceFilter.type = 'lowpass';
        surfaceFilter.frequency.setValueAtTime(180, now);
        surfaceFilter.Q.setValueAtTime(1.1, now);
        surfaceSource.connect(surfaceFilter);
        surfaceFilter.connect(surfaceGain);
      } else {
        surfaceSource.connect(surfaceGain);
      }
      surfaceGain.connect(bus.vehicleBus);
      surfaceSource.start(now);
    }

    // 4. Drift Boost charge harmonic hum: triangle osc -> BP filter -> boostGain.
    boostOsc = ctx.createOscillator();
    boostOsc.type = 'triangle';
    boostOsc.frequency.setValueAtTime(280, now);
    boostGain = ctx.createGain();
    boostGain.gain.setValueAtTime(0, now);
    if (typeof ctx.createBiquadFilter === 'function') {
      boostFilter = ctx.createBiquadFilter();
      boostFilter.type = 'bandpass';
      boostFilter.frequency.setValueAtTime(600, now);
      boostFilter.Q.setValueAtTime(3.0, now);
      boostOsc.connect(boostFilter);
      boostFilter.connect(boostGain);
    } else {
      boostOsc.connect(boostGain);
    }
    boostGain.connect(bus.vehicleBus);
    boostOsc.start(now);

    initialized = true;
    debugState.initialized = true;
    return true;
  }

  function silenceAll(now) {
    debugState.engineGain = 0;
    debugState.driftGain = 0;
    debugState.surfaceGain = 0;
    debugState.boostGain = 0;
    prevBoostTier = 0;
    prevDrifting = false;
    if (!initialized) return;
    rampParam(engineGain?.gain, 0, now, MUTE_TC);
    rampParam(whineGain?.gain, 0, now, MUTE_TC);
    rampParam(driftGain?.gain, 0, now, DRIFT_TC);
    rampParam(surfaceGain?.gain, 0, now, MUTE_TC);
    rampParam(boostGain?.gain, 0, now, DRIFT_TC);
  }

  /**
   * Update continuous vehicle audio from current frame telemetry (zero allocations).
   */
  function update(telemetry = {}) {
    if (disposed || !bus?.ctx) return;
    const now = bus.ctx.currentTime ?? 0;
    const shouldSound =
      telemetry.active !== false &&
      Boolean(telemetry.playing) &&
      Boolean(telemetry.driving) &&
      !telemetry.wrecked;

    if (!shouldSound) {
      silenceAll(now);
      return;
    }
    if (!initGraph()) return;

    const preset = resolveVehiclePreset(telemetry.preset);
    lastPresetId = preset.id;
    debugState.preset = preset.id;

    const speed = Math.abs(Number(telemetry.speed) || 0);
    const maxSpeed = Math.max(1, Number(telemetry.maxSpeed) || 20);
    const normSpeed = Math.min(1.25, speed / maxSpeed);
    const throttle = Math.max(0, Math.min(1, Math.abs(Number(telemetry.throttle) || 0)));
    const lateralSpeed = Math.abs(Number(telemetry.lateralSpeed) || 0);
    const drifting = Boolean(telemetry.drifting);
    const onRoad = telemetry.onRoad !== false;
    const boostTier = Math.max(0, Math.min(2, Math.floor(Number(telemetry.driftBoostTier) || 0)));
    const boostCharge = Math.max(0, Math.min(1, Number(telemetry.driftBoostCharge) || 0));

    // Detect 2-tier Drift Boost charge & release transitions for SFX chimes.
    if (typeof onBoostCue === 'function') {
      if (boostTier > prevBoostTier) {
        onBoostCue({ kind: 'chargeTier', tier: boostTier });
      } else if (prevBoostTier > 0 && boostTier === 0 && prevDrifting && !drifting && !telemetry.boostCancelled) {
        onBoostCue({ kind: 'release', tier: prevBoostTier });
      }
    }
    prevBoostTier = boostTier;
    prevDrifting = drifting;

    // Engine RPM, sub-octave, turbo whine, and filter sweep.
    const rpm = computeSimulatedRpm(normSpeed, throttle);
    const engineFreq = (45 + rpm * 120) * preset.pitchScale;
    const filterCutoff = (220 + rpm * 1180) * (0.85 + preset.overdrive * 0.6);
    const targetEngineGain = 0.045 + Math.min(1, normSpeed) * 0.055 + throttle * 0.03;
    const targetWhineGain = preset.whineGain * (0.25 + rpm * 0.75);

    rampParam(engineOsc.frequency, engineFreq, now, ENGINE_TC);
    rampParam(subOsc.frequency, Math.max(20, engineFreq * 0.5), now, ENGINE_TC);
    rampParam(subGain.gain, preset.subWeight, now, ENGINE_TC);
    rampParam(whineOsc.frequency, engineFreq * 2.5, now, ENGINE_TC);
    rampParam(whineGain.gain, targetWhineGain, now, ENGINE_TC);
    if (engineFilter) {
      rampParam(engineFilter.frequency, filterCutoff, now, ENGINE_TC);
      rampParam(engineFilter.Q, preset.filterQ, now, ENGINE_TC);
    }
    rampParam(engineGain.gain, targetEngineGain, now, ENGINE_TC);

    debugState.engineFreq = engineFreq;
    debugState.filterCutoff = filterCutoff;
    debugState.engineGain = targetEngineGain;

    // Drift tire screech: 0 gripping -> 0.06..0.16 drifting, BP 1400..2400 Hz.
    const slipNorm = Math.max(0, Math.min(1, lateralSpeed / 7));
    const targetDriftGain = drifting ? 0.06 + slipNorm * 0.1 : 0;
    const targetDriftFreq = 1400 + slipNorm * 1000;
    if (driftFilter) {
      rampParam(driftFilter.frequency, targetDriftFreq, now, DRIFT_TC);
    }
    if (driftGain) {
      rampParam(driftGain.gain, targetDriftGain, now, DRIFT_TC);
    }
    debugState.driftFreq = targetDriftFreq;
    debugState.driftGain = targetDriftGain;

    // Surface hum: Road smooth 180 Hz LP vs Off-road gravelly 420 Hz BP scaled by speed.
    const targetSurfaceFreq = onRoad ? 180 + normSpeed * 90 : 380 + normSpeed * 260;
    const targetSurfaceGain =
      normSpeed > 0.03 ? (onRoad ? 0.02 + normSpeed * 0.035 : 0.035 + normSpeed * 0.06) : 0;
    if (surfaceFilter) {
      if (lastOnRoad !== onRoad) {
        surfaceFilter.type = onRoad ? 'lowpass' : 'bandpass';
        lastOnRoad = onRoad;
      }
      rampParam(surfaceFilter.frequency, targetSurfaceFreq, now, ENGINE_TC);
      rampParam(surfaceFilter.Q, onRoad ? 1.0 : 2.6, now, ENGINE_TC);
    }
    if (surfaceGain) {
      rampParam(surfaceGain.gain, targetSurfaceGain, now, ENGINE_TC);
    }
    debugState.surfaceFreq = targetSurfaceFreq;
    debugState.surfaceGain = targetSurfaceGain;
    debugState.onRoad = onRoad;

    // Drift Boost rising charge hum.
    const chargeIntensity = drifting ? Math.max(boostCharge, boostTier * 0.45) : 0;
    const targetBoostFreq = 280 + chargeIntensity * 480 + boostTier * 95;
    const targetBoostGain = chargeIntensity > 0.05 ? 0.02 + chargeIntensity * 0.065 : 0;
    rampParam(boostOsc.frequency, targetBoostFreq, now, DRIFT_TC);
    if (boostFilter) {
      rampParam(boostFilter.frequency, targetBoostFreq * 1.6, now, DRIFT_TC);
    }
    rampParam(boostGain.gain, targetBoostGain, now, DRIFT_TC);
    debugState.boostFreq = targetBoostFreq;
    debugState.boostGain = targetBoostGain;
  }

  function mute(now = bus?.ctx?.currentTime ?? 0) {
    silenceAll(now);
  }

  function dispose() {
    disposed = true;
    if (!initialized) return;
    safeStop(engineOsc);
    safeStop(subOsc);
    safeStop(whineOsc);
    safeStop(driftSource);
    safeStop(surfaceSource);
    safeStop(boostOsc);
    for (const node of [
      engineOsc,
      subOsc,
      subGain,
      whineOsc,
      whineGain,
      engineFilter,
      engineShaper,
      engineGain,
      driftSource,
      driftFilter,
      driftGain,
      surfaceSource,
      surfaceFilter,
      surfaceGain,
      boostOsc,
      boostFilter,
      boostGain,
    ]) {
      safeDisconnect(node);
    }
    initialized = false;
    debugState.initialized = false;
  }

  return {
    update,
    mute,
    dispose,
    isInitialized: () => initialized,
    getPresetId: () => lastPresetId,
    getDebugState: () => ({ ...debugState }),
  };
}
