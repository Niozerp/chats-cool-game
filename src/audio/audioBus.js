// Web Audio master bus graph, DynamicsCompressorNode limiter, shared noise buffers,
// and cross-browser AudioParam ramping (ADR-0009, ticket #127).
// NEVER calls AudioParam.cancelAndHoldAtTime (unsupported in Firefox).

export const LIMITER_DEFAULTS = Object.freeze({
  threshold: -12,
  knee: 6,
  ratio: 12,
  attack: 0.003,
  release: 0.15,
});

export const NOISE_BUFFER_SECONDS = 1.5;
export const DEFAULT_RAMP_TC = 0.025;
export const BACKGROUND_FADE_SECONDS = 0.035;

export function clampUnit(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

export function safeDisconnect(node) {
  try {
    if (node && typeof node.disconnect === 'function') node.disconnect();
  } catch {
    // Ignore disconnect errors on minimal mocks.
  }
}

export function setParamImmediate(param, value, now) {
  if (!param) return;
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, now);
  } else if ('value' in param) {
    param.value = value;
  }
}

/**
 * Cross-browser clickless AudioParam ramp.
 * Uses cancelScheduledValues + setValueAtTime + setTargetAtTime / linearRamp / exponentialRamp
 * and NEVER invokes AudioParam.cancelAndHoldAtTime.
 * @param {AudioParam | null | undefined} param
 * @param {number} target
 * @param {number} now
 * @param {number} [timeConstant]
 * @param {{ mode?: 'target' | 'linear' | 'exponential', duration?: number }} [options]
 */
export function rampParam(param, target, now, timeConstant = DEFAULT_RAMP_TC, options = {}) {
  if (!param) return;
  const safeNow = Number.isFinite(now) ? Math.max(0, now) : 0;
  const safeTarget = Number.isFinite(target) ? target : 0;
  const currentVal = Number.isFinite(param.value) ? param.value : safeTarget;

  if (typeof param.cancelScheduledValues === 'function') {
    param.cancelScheduledValues(safeNow);
  }
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(currentVal, safeNow);
  }

  const mode = options.mode ?? 'target';
  if (mode === 'linear' && typeof param.linearRampToValueAtTime === 'function') {
    const dur = Math.max(0.001, Number(options.duration ?? timeConstant));
    param.linearRampToValueAtTime(safeTarget, safeNow + dur);
    return;
  }
  if (mode === 'exponential' && typeof param.exponentialRampToValueAtTime === 'function') {
    const dur = Math.max(0.001, Number(options.duration ?? timeConstant));
    param.exponentialRampToValueAtTime(Math.max(0.0001, safeTarget), safeNow + dur);
    return;
  }
  if (typeof param.setTargetAtTime === 'function') {
    const tc = Math.max(0.001, Number(timeConstant));
    param.setTargetAtTime(safeTarget, safeNow, tc);
    return;
  }
  setParamImmediate(param, safeTarget, safeNow);
}

/**
 * Pre-allocate shared mono white-noise and pink-noise AudioBuffers once per AudioContext
 * so neither one-shot SFX nor vehicle audio allocates AudioBuffers during gameplay.
 * @param {AudioContext} ctx
 * @param {number} [durationSec]
 * @param {() => number} [rng]
 * @returns {{ white: AudioBuffer | null, pink: AudioBuffer | null }}
 */
export function createSharedNoiseBuffers(
  ctx,
  durationSec = NOISE_BUFFER_SECONDS,
  rng = Math.random,
) {
  if (!ctx || typeof ctx.createBuffer !== 'function') {
    return { white: null, pink: null };
  }
  const sampleRate = Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
  const frameCount = Math.max(1, Math.round(sampleRate * durationSec));

  const white = ctx.createBuffer(1, frameCount, sampleRate);
  const whiteData = white.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    whiteData[i] = rng() * 2 - 1;
  }

  // Paul Kellet 7-pole pinking filter normalized to [-1, 1].
  const pink = ctx.createBuffer(1, frameCount, sampleRate);
  const pinkData = pink.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < frameCount; i++) {
    const w = rng() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    pinkData[i] = Math.max(-1, Math.min(1, sample));
  }

  return { white, pink };
}

/**
 * Construct the Web Audio bus graph:
 *   [sfxBus, vehicleBus, musicBus] -> masterGain -> DynamicsCompressorNode -> destination
 * @param {AudioContext} ctx
 * @param {{
 *   masterVolume?: number,
 *   sfxVolume?: number,
 *   musicVolume?: number,
 *   muted?: boolean,
 *   rng?: () => number,
 * }} [initial]
 */
export function createAudioBus(ctx, initial = {}) {
  let masterVolume = clampUnit(initial.masterVolume, 1);
  let sfxVolume = clampUnit(initial.sfxVolume, 1);
  let musicVolume = clampUnit(initial.musicVolume, 0.7);
  let muted = Boolean(initial.muted);
  let backgroundHidden = false;

  const sfxBus = ctx.createGain();
  const vehicleBus = ctx.createGain();
  const musicBus = ctx.createGain();
  const masterGain = ctx.createGain();

  let limiter = null;
  if (typeof ctx.createDynamicsCompressor === 'function') {
    limiter = ctx.createDynamicsCompressor();
    const now = ctx.currentTime ?? 0;
    setParamImmediate(limiter.threshold, LIMITER_DEFAULTS.threshold, now);
    setParamImmediate(limiter.knee, LIMITER_DEFAULTS.knee, now);
    setParamImmediate(limiter.ratio, LIMITER_DEFAULTS.ratio, now);
    setParamImmediate(limiter.attack, LIMITER_DEFAULTS.attack, now);
    setParamImmediate(limiter.release, LIMITER_DEFAULTS.release, now);
  }

  sfxBus.connect(masterGain);
  vehicleBus.connect(masterGain);
  musicBus.connect(masterGain);
  if (limiter) {
    masterGain.connect(limiter);
    limiter.connect(ctx.destination);
  } else {
    masterGain.connect(ctx.destination);
  }

  const noiseBuffers = createSharedNoiseBuffers(ctx, NOISE_BUFFER_SECONDS, initial.rng);

  function effectiveMaster() {
    return muted || backgroundHidden ? 0 : masterVolume;
  }

  const initNow = ctx.currentTime ?? 0;
  setParamImmediate(sfxBus.gain, sfxVolume, initNow);
  setParamImmediate(vehicleBus.gain, sfxVolume, initNow);
  setParamImmediate(musicBus.gain, musicVolume, initNow);
  setParamImmediate(masterGain.gain, effectiveMaster(), initNow);

  function updateMasterGain(timeConstant = DEFAULT_RAMP_TC, options = {}) {
    rampParam(masterGain.gain, effectiveMaster(), ctx.currentTime ?? 0, timeConstant, options);
  }

  function setMasterVolume(value) {
    masterVolume = clampUnit(value, masterVolume);
    updateMasterGain();
    return masterVolume;
  }

  function setSfxVolume(value) {
    sfxVolume = clampUnit(value, sfxVolume);
    const now = ctx.currentTime ?? 0;
    rampParam(sfxBus.gain, sfxVolume, now);
    rampParam(vehicleBus.gain, sfxVolume, now);
    return sfxVolume;
  }

  function setMusicVolume(value) {
    musicVolume = clampUnit(value, musicVolume);
    rampParam(musicBus.gain, musicVolume, ctx.currentTime ?? 0);
    return musicVolume;
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    updateMasterGain();
    return muted;
  }

  function setBackgroundHidden(hidden) {
    backgroundHidden = Boolean(hidden);
    updateMasterGain(BACKGROUND_FADE_SECONDS, {
      mode: 'linear',
      duration: BACKGROUND_FADE_SECONDS,
    });
    return backgroundHidden;
  }

  function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    if (typeof settings.sound === 'boolean') muted = !settings.sound;
    if (typeof settings.muted === 'boolean') muted = settings.muted;
    if (settings.masterVolume !== undefined) {
      masterVolume = clampUnit(settings.masterVolume, masterVolume);
    }
    if (settings.sfxVolume !== undefined) {
      sfxVolume = clampUnit(settings.sfxVolume, sfxVolume);
    }
    if (settings.musicVolume !== undefined) {
      musicVolume = clampUnit(settings.musicVolume, musicVolume);
    }
    const now = ctx.currentTime ?? 0;
    rampParam(sfxBus.gain, sfxVolume, now);
    rampParam(vehicleBus.gain, sfxVolume, now);
    rampParam(musicBus.gain, musicVolume, now);
    rampParam(masterGain.gain, effectiveMaster(), now);
  }

  return {
    ctx,
    sfxBus,
    vehicleBus,
    musicBus,
    masterGain,
    limiter,
    noiseBuffers,
    setMasterVolume,
    setSfxVolume,
    setMusicVolume,
    setMuted,
    setBackgroundHidden,
    applySettings,
    isMuted: () => muted,
    isBackgroundHidden: () => backgroundHidden,
    getVolumes: () => ({
      masterVolume,
      sfxVolume,
      musicVolume,
      muted,
    }),
  };
}
