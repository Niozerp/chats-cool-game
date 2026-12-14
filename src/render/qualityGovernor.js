// Pure 4-tier Graphics Quality presets, cold-start device capability heuristic,
// rolling p90 frame-time auto step-down governor, clutter parity helper, and
// Performance HUD gate (ADR-0008, ticket #116). Zero Three.js or DOM imports.

export const QUALITY_TIERS = Object.freeze(['low', 'medium', 'high', 'ultra']);
export const VALID_QUALITY_SETTINGS = Object.freeze(['auto', ...QUALITY_TIERS]);

export const SOFTWARE_RENDERER_RE = /SwiftShader|llvmpipe|Software|Basic Render/i;

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    tier: 'low',
    label: 'Low',
    dprCap: 1.0,
    shadows: false,
    shadowSize: 0,
    shadowBox: 42,
    shadowRadius: 0,
    contactBlobs: true,
    composer: false,
    bloom: false,
    gtao: false,
    lambertStatic: true,
    rimEnabled: false,
    clearcoat: false,
    particleScale: 0.4,
    clutterDensity: 0.5,
    sfxVoices: 12,
    drawCallCeiling: 100,
  }),
  medium: Object.freeze({
    tier: 'medium',
    label: 'Medium',
    dprCap: 1.5,
    shadows: true,
    shadowSize: 1024,
    shadowBox: 42,
    shadowRadius: 1.0,
    contactBlobs: false,
    composer: false,
    bloom: false,
    gtao: false,
    lambertStatic: false,
    rimEnabled: true,
    clearcoat: false,
    particleScale: 0.75,
    clutterDensity: 0.75,
    sfxVoices: 12,
    drawCallCeiling: 160,
  }),
  high: Object.freeze({
    tier: 'high',
    label: 'High',
    dprCap: 2.0,
    shadows: true,
    shadowSize: 2048,
    shadowBox: 55,
    shadowRadius: 2.0,
    contactBlobs: false,
    composer: true,
    bloom: true,
    gtao: false,
    lambertStatic: false,
    rimEnabled: true,
    clearcoat: false,
    particleScale: 1.0,
    clutterDensity: 1.0,
    sfxVoices: 16,
    drawCallCeiling: 300,
  }),
  ultra: Object.freeze({
    tier: 'ultra',
    label: 'Ultra',
    dprCap: 2.0,
    shadows: true,
    shadowSize: 2048,
    shadowBox: 65,
    shadowRadius: 2.0,
    contactBlobs: false,
    composer: true,
    bloom: true,
    gtao: true,
    lambertStatic: false,
    rimEnabled: true,
    clearcoat: true,
    particleScale: 1.25,
    clutterDensity: 1.0,
    sfxVoices: 16,
    drawCallCeiling: 450,
  }),
});

const TIER_SET = new Set(QUALITY_TIERS);
const SETTING_SET = new Set(VALID_QUALITY_SETTINGS);

export function getQualityProfile(tier) {
  return QUALITY_PRESETS[tier] ?? QUALITY_PRESETS.medium;
}

export function nextLowerTier(tier) {
  const idx = QUALITY_TIERS.indexOf(tier);
  if (idx <= 0) return 'low';
  return QUALITY_TIERS[idx - 1];
}

/**
 * Cold-start initial tier detection from device and WebGL capability signals.
 * Never auto-starts on 'ultra' (Ultra is explicit manual override per ADR-0008).
 * @param {{
 *   rendererHint?: string,
 *   isWebGL2?: boolean,
 *   maxTextureSize?: number,
 *   hasHalfFloatColorBuffer?: boolean,
 *   maxSamples?: number,
 *   isMobile?: boolean,
 *   pointerCoarse?: boolean,
 *   touchPoints?: number,
 *   viewportWidth?: number,
 *   dpr?: number,
 *   deviceMemory?: number,
 *   hardwareConcurrency?: number,
 * }} [signals]
 * @returns {'low' | 'medium' | 'high'}
 */
export function detectInitialQualityTier(signals = {}) {
  const rendererHint = typeof signals.rendererHint === 'string' ? signals.rendererHint : '';
  if (SOFTWARE_RENDERER_RE.test(rendererHint)) return 'low';
  if (signals.isWebGL2 === false) return 'low';
  if (Number.isFinite(signals.maxTextureSize) && signals.maxTextureSize < 4096) return 'low';

  const isTouchMobile =
    Boolean(signals.isMobile) ||
    Boolean(signals.pointerCoarse) ||
    (Number(signals.touchPoints) > 0 &&
      Number.isFinite(signals.viewportWidth) &&
      signals.viewportWidth <= 1024);

  const deviceMemory = Number(signals.deviceMemory);
  const hardwareConcurrency = Number(signals.hardwareConcurrency);

  if (isTouchMobile) {
    const lowMem = Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 3;
    const lowCores =
      Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0 && hardwareConcurrency <= 4;
    return lowMem || lowCores ? 'low' : 'medium';
  }

  const hasHalfFloat = signals.hasHalfFloatColorBuffer !== false;
  const hasMsaa =
    !Number.isFinite(signals.maxSamples) || Number(signals.maxSamples) >= 4;
  const veryLowCpu =
    Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0 && hardwareConcurrency <= 2;

  if (hasHalfFloat && hasMsaa && !veryLowCpu) return 'high';
  return 'medium';
}

/**
 * Deterministic non-colliding clutter visibility filter (gameplay-parity invariant:
 * solid obstacles and breakables are never filtered).
 */
export function shouldKeepClutterItem(index, clutterDensity = 1) {
  if (clutterDensity >= 1) return true;
  if (clutterDensity <= 0) return false;
  if (clutterDensity <= 0.5) return index % 2 === 0;
  if (clutterDensity <= 0.75) return index % 4 !== 3;
  return (index % 10) / 10 < clutterDensity;
}

export function filterClutterItems(items, clutterDensity = 1) {
  if (!Array.isArray(items) || clutterDensity >= 1) return items ?? [];
  if (clutterDensity <= 0) return [];
  const kept = [];
  for (let i = 0; i < items.length; i++) {
    if (shouldKeepClutterItem(i, clutterDensity)) kept.push(items[i]);
  }
  return kept;
}

/**
 * Compute FPS, average, p50, and p90 frame times from millisecond frame deltas.
 * @param {number[]} samples
 */
export function computeFramePercentiles(samples) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) {
    return { fps: 0, avgMs: 0, p50Ms: 0, p90Ms: 0 };
  }
  const sorted = samples.slice().sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const avgMs = sum / n;
  const p50Idx = Math.min(n - 1, Math.max(0, Math.ceil(n * 0.5) - 1));
  const p90Idx = Math.min(n - 1, Math.max(0, Math.ceil(n * 0.9) - 1));
  return {
    fps: avgMs > 0 ? 1000 / avgMs : 0,
    avgMs,
    p50Ms: sorted[p50Idx],
    p90Ms: sorted[p90Idx],
  };
}

/**
 * Check whether the local Performance HUD should be visible (?debug=1 or Settings).
 */
export function isPerfHudEnabled(perfHudSetting, searchString = '') {
  if (perfHudSetting) return true;
  if (typeof searchString !== 'string' || !searchString) return false;
  try {
    return new URLSearchParams(searchString).get('debug') === '1';
  } catch {
    return false;
  }
}

/**
 * Create the rolling p90 frame-time hysteresis governor.
 * Steps down one tier when p90 > 22 ms across 3 consecutive 120-frame playing windows,
 * enforces a 20 s cooldown, ignores pause and > 100 ms spikes, and NEVER steps up mid-Run.
 */
export function createQualityGovernor({
  setting = 'auto',
  initialAutoTier = 'high',
  windowFrames = 120,
  p90ThresholdMs = 22,
  consecutiveWindows = 3,
  cooldownMs = 20000,
  maxValidDtMs = 100,
} = {}) {
  const autoBaselineTier = TIER_SET.has(initialAutoTier) ? initialAutoTier : 'medium';
  let currentSetting = SETTING_SET.has(setting) ? setting : 'auto';
  let activeTier = currentSetting === 'auto' ? autoBaselineTier : currentSetting;

  const governorWindow = [];
  const displaySamples = new Float64Array(windowFrames);
  let displayCursor = 0;
  let displayCount = 0;
  let displayDirty = false;
  let slowWindowStreak = 0;
  let cooldownRemainingMs = 0;
  let stepDownCount = 0;
  let latestStats = { fps: 0, avgMs: 0, p50Ms: 0, p90Ms: 0 };

  function recordFrame(dtMs, { playing = true } = {}) {
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > maxValidDtMs) {
      return { changed: false, prevTier: activeTier, nextTier: activeTier, profile: getQualityProfile(activeTier) };
    }

    displaySamples[displayCursor] = dtMs;
    displayCursor = (displayCursor + 1) % windowFrames;
    if (displayCount < windowFrames) displayCount++;
    displayDirty = true;

    if (!playing || currentSetting !== 'auto') {
      return { changed: false, prevTier: activeTier, nextTier: activeTier, profile: getQualityProfile(activeTier) };
    }

    if (cooldownRemainingMs > 0) {
      cooldownRemainingMs = Math.max(0, cooldownRemainingMs - dtMs);
      governorWindow.length = 0;
      slowWindowStreak = 0;
      return { changed: false, prevTier: activeTier, nextTier: activeTier, profile: getQualityProfile(activeTier) };
    }

    governorWindow.push(dtMs);
    if (governorWindow.length < windowFrames) {
      return { changed: false, prevTier: activeTier, nextTier: activeTier, profile: getQualityProfile(activeTier) };
    }

    const windowStats = computeFramePercentiles(governorWindow);
    governorWindow.length = 0;

    if (windowStats.p90Ms > p90ThresholdMs) {
      slowWindowStreak++;
      if (slowWindowStreak >= consecutiveWindows) {
        slowWindowStreak = 0;
        const lower = nextLowerTier(activeTier);
        if (lower !== activeTier) {
          const prevTier = activeTier;
          activeTier = lower;
          cooldownRemainingMs = cooldownMs;
          stepDownCount++;
          return {
            changed: true,
            prevTier,
            nextTier: activeTier,
            profile: getQualityProfile(activeTier),
          };
        }
      }
    } else {
      slowWindowStreak = 0;
    }

    return { changed: false, prevTier: activeTier, nextTier: activeTier, profile: getQualityProfile(activeTier) };
  }

  function setSetting(nextSetting) {
    const normalized = SETTING_SET.has(nextSetting) ? nextSetting : 'auto';
    const prevTier = activeTier;
    currentSetting = normalized;
    governorWindow.length = 0;
    slowWindowStreak = 0;
    cooldownRemainingMs = 0;
    activeTier = currentSetting === 'auto' ? autoBaselineTier : currentSetting;
    return {
      changed: activeTier !== prevTier,
      prevTier,
      nextTier: activeTier,
      profile: getQualityProfile(activeTier),
    };
  }

  function resetForNewRun() {
    governorWindow.length = 0;
    slowWindowStreak = 0;
    cooldownRemainingMs = 0;
    const prevTier = activeTier;
    if (currentSetting === 'auto') {
      activeTier = autoBaselineTier;
    }
    return {
      changed: activeTier !== prevTier,
      prevTier,
      nextTier: activeTier,
      profile: getQualityProfile(activeTier),
    };
  }

  return {
    recordFrame,
    setSetting,
    resetForNewRun,
    getActiveTier: () => activeTier,
    getSetting: () => currentSetting,
    getAutoBaselineTier: () => autoBaselineTier,
    getProfile: () => getQualityProfile(activeTier),
    getStats: () => {
      if (displayDirty) {
        latestStats = computeFramePercentiles(
          displayCount < windowFrames ? displaySamples.subarray(0, displayCount) : displaySamples,
        );
        displayDirty = false;
      }
      return { ...latestStats };
    },
    getStepDownCount: () => stepDownCount,
  };
}
