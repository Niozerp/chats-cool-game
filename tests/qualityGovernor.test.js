import { describe, expect, it } from 'vitest';
import {
  QUALITY_PRESETS,
  QUALITY_TIERS,
  computeFramePercentiles,
  createQualityGovernor,
  detectInitialQualityTier,
  filterClutterItems,
  getQualityProfile,
  isPerfHudEnabled,
} from '../src/render/qualityGovernor.js';
import { formatPerfHudText } from '../src/ui/perfHud.js';

describe('Quality tier presets (ADR-0008, ticket #116)', () => {
  it('defines all four tiers with expected render path, shadow, shader, post-fx, and clutter budgets', () => {
    expect(QUALITY_TIERS).toEqual(['low', 'medium', 'high', 'ultra']);

    expect(QUALITY_PRESETS.low).toMatchObject({
      tier: 'low',
      dprCap: 1.0,
      shadows: false,
      shadowSize: 0,
      contactBlobs: true,
      composer: false,
      bloom: false,
      gtao: false,
      lambertStatic: true,
      rimEnabled: false,
      clearcoat: false,
      particleScale: 0.4,
      clutterDensity: 0.5,
      drawCallCeiling: 100,
    });

    expect(QUALITY_PRESETS.medium).toMatchObject({
      tier: 'medium',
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
      drawCallCeiling: 160,
    });

    expect(QUALITY_PRESETS.high).toMatchObject({
      tier: 'high',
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
      drawCallCeiling: 300,
    });

    expect(QUALITY_PRESETS.ultra).toMatchObject({
      tier: 'ultra',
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
      drawCallCeiling: 450,
    });
  });

  it('falls back to medium profile for unknown tier keys', () => {
    expect(getQualityProfile('unknown').tier).toBe('medium');
    expect(getQualityProfile('ultra').tier).toBe('ultra');
  });
});

describe('Cold-start Auto tier detection (ticket #116)', () => {
  it('selects low for software renderers and low-capability WebGL contexts', () => {
    expect(
      detectInitialQualityTier({
        rendererHint: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader)',
        isWebGL2: true,
        maxTextureSize: 8192,
        hasHalfFloatColorBuffer: true,
        maxSamples: 4,
        hardwareConcurrency: 8,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        rendererHint: 'llvmpipe (LLVM 15.0.7, 256 bits)',
        isWebGL2: true,
        maxTextureSize: 8192,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        rendererHint: 'Microsoft Basic Render Driver',
        isWebGL2: true,
        maxTextureSize: 8192,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        isWebGL2: false,
        maxTextureSize: 8192,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 2048,
      }),
    ).toBe('low');
  });

  it('selects low for constrained mobile and medium for mid-range mobile', () => {
    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 4096,
        pointerCoarse: true,
        deviceMemory: 2,
        hardwareConcurrency: 8,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 4096,
        touchPoints: 5,
        viewportWidth: 390,
        deviceMemory: 6,
        hardwareConcurrency: 4,
      }),
    ).toBe('low');

    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 8192,
        pointerCoarse: true,
        deviceMemory: 6,
        hardwareConcurrency: 8,
        hasHalfFloatColorBuffer: true,
        maxSamples: 4,
      }),
    ).toBe('medium');
  });

  it('selects high for capable WebGL2 desktop and medium when half-float or MSAA is missing', () => {
    expect(
      detectInitialQualityTier({
        rendererHint: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070)',
        isWebGL2: true,
        maxTextureSize: 16384,
        hasHalfFloatColorBuffer: true,
        maxSamples: 8,
        hardwareConcurrency: 12,
        deviceMemory: 8,
      }),
    ).toBe('high');

    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 8192,
        hasHalfFloatColorBuffer: false,
        maxSamples: 4,
        hardwareConcurrency: 8,
      }),
    ).toBe('medium');

    expect(
      detectInitialQualityTier({
        isWebGL2: true,
        maxTextureSize: 8192,
        hasHalfFloatColorBuffer: true,
        maxSamples: 2,
        hardwareConcurrency: 8,
      }),
    ).toBe('medium');
  });
});

describe('Rolling p90 frame-time hysteresis governor (ticket #116)', () => {
  function feedFrames(gov, count, dtMs, opts = { playing: true }) {
    let lastChange = null;
    for (let i = 0; i < count; i++) {
      const res = gov.recordFrame(dtMs, opts);
      if (res.changed) lastChange = res;
    }
    return lastChange;
  }

  it('computes p50, p90, and FPS accurately from frame samples', () => {
    const samples = [];
    for (let i = 1; i <= 100; i++) samples.push(i);
    const stats = computeFramePercentiles(samples);
    expect(stats.p50Ms).toBe(50);
    expect(stats.p90Ms).toBe(90);
    expect(stats.fps).toBeCloseTo(1000 / 50.5, 1);
  });

  it('steps down one tier after 3 consecutive slow 120-frame windows (> 22 ms p90)', () => {
    const gov = createQualityGovernor({
      setting: 'auto',
      initialAutoTier: 'high',
    });
    expect(gov.getActiveTier()).toBe('high');

    // Two slow windows should not yet trigger step-down.
    expect(feedFrames(gov, 240, 26)).toBeNull();
    expect(gov.getActiveTier()).toBe('high');

    // Third consecutive slow window steps down high -> medium.
    const change = feedFrames(gov, 120, 26);
    expect(change).not.toBeNull();
    expect(change.prevTier).toBe('high');
    expect(change.nextTier).toBe('medium');
    expect(gov.getActiveTier()).toBe('medium');
  });

  it('resets consecutive slow-window streak when a healthy window intervenes', () => {
    const gov = createQualityGovernor({ setting: 'auto', initialAutoTier: 'high' });
    feedFrames(gov, 240, 26); // 2 slow windows
    feedFrames(gov, 120, 16); // 1 healthy window resets streak
    expect(feedFrames(gov, 240, 26)).toBeNull(); // 2 slow windows again, still not 3
    expect(gov.getActiveTier()).toBe('high');
  });

  it('enforces 20 s cooldown after stepping down before another step-down can occur', () => {
    const gov = createQualityGovernor({ setting: 'auto', initialAutoTier: 'high' });
    // Step down high -> medium (360 frames * 25 ms = 9 s)
    expect(feedFrames(gov, 360, 25)?.nextTier).toBe('medium');

    // Next 360 slow frames (9 s) are still inside 20 s cooldown -> no step-down yet
    expect(feedFrames(gov, 360, 25)).toBeNull();
    expect(gov.getActiveTier()).toBe('medium');

    // Advance past remaining cooldown (12 s more = 480 frames at 25 ms) + 3 fresh slow windows
    feedFrames(gov, 480, 25);
    expect(gov.getActiveTier()).toBe('medium');
    const secondDrop = feedFrames(gov, 360, 25);
    expect(secondDrop?.nextTier).toBe('low');
    expect(gov.getActiveTier()).toBe('low');
  });

  it('ignores pause frames and > 100 ms tab-unhide spikes', () => {
    const gov = createQualityGovernor({ setting: 'auto', initialAutoTier: 'high' });
    // Paused slow frames must not count toward step-down.
    expect(feedFrames(gov, 400, 30, { playing: false })).toBeNull();
    // Huge tab-unhide spikes (> 100 ms) must be ignored.
    expect(feedFrames(gov, 400, 180, { playing: true })).toBeNull();
    expect(gov.getActiveTier()).toBe('high');
  });

  it('NEVER steps up mid-Run even after sustained fast frames, and only restores baseline on fresh Run', () => {
    const gov = createQualityGovernor({ setting: 'auto', initialAutoTier: 'high' });
    feedFrames(gov, 360, 28);
    expect(gov.getActiveTier()).toBe('medium');

    // 2000 frames at 8 ms (125 FPS) mid-Run must never step back up.
    expect(feedFrames(gov, 2000, 8)).toBeNull();
    expect(gov.getActiveTier()).toBe('medium');

    // Starting a fresh Run restores the Auto baseline.
    const reset = gov.resetForNewRun();
    expect(reset.changed).toBe(true);
    expect(reset.nextTier).toBe('high');
    expect(gov.getActiveTier()).toBe('high');
  });

  it('locks active tier under manual Settings override and disables auto step-down', () => {
    const gov = createQualityGovernor({ setting: 'auto', initialAutoTier: 'high' });
    const setUltra = gov.setSetting('ultra');
    expect(setUltra.changed).toBe(true);
    expect(gov.getActiveTier()).toBe('ultra');

    // Even sustained slow frames never step down when manually overridden.
    expect(feedFrames(gov, 600, 35)).toBeNull();
    expect(gov.getActiveTier()).toBe('ultra');

    // Resetting for a new Run keeps the manual override.
    expect(gov.resetForNewRun().changed).toBe(false);
    expect(gov.getActiveTier()).toBe('ultra');

    // Returning to Auto restores the detected baseline.
    const backToAuto = gov.setSetting('auto');
    expect(backToAuto.changed).toBe(true);
    expect(gov.getActiveTier()).toBe('high');
  });
});

describe('Clutter density parity & Performance HUD gate (ticket #116)', () => {
  it('deterministically scales non-colliding clutter (Low 50%, Medium 75%, High/Ultra 100%)', () => {
    const clutter = Array.from({ length: 20 }, (_, i) => ({ id: i }));
    expect(filterClutterItems(clutter, QUALITY_PRESETS.low.clutterDensity)).toHaveLength(10);
    expect(filterClutterItems(clutter, QUALITY_PRESETS.medium.clutterDensity)).toHaveLength(15);
    expect(filterClutterItems(clutter, QUALITY_PRESETS.high.clutterDensity)).toHaveLength(20);
    expect(filterClutterItems(clutter, QUALITY_PRESETS.ultra.clutterDensity)).toHaveLength(20);
  });

  it('enables Performance HUD via Settings toggle or ?debug=1 query parameter', () => {
    expect(isPerfHudEnabled(false, '')).toBe(false);
    expect(isPerfHudEnabled(true, '')).toBe(true);
    expect(isPerfHudEnabled(false, '?debug=1')).toBe(true);
    expect(isPerfHudEnabled(false, '?foo=bar&debug=1')).toBe(true);
    expect(isPerfHudEnabled(false, '?debug=0')).toBe(false);
  });

  it('formats Performance HUD readout with FPS, p50/p90 ms, tier, draw calls, triangles, Zombies, and particles', () => {
    const text = formatPerfHudText({
      fps: 59.8,
      p50Ms: 16.4,
      p90Ms: 18.2,
      tier: 'high',
      setting: 'auto',
      drawCalls: 142,
      triangles: 48200,
      zombies: 85,
      particles: 34,
    });
    expect(text).toContain('60 FPS');
    expect(text).toContain('p50 16.4ms');
    expect(text).toContain('p90 18.2ms');
    expect(text).toContain('High (Auto)');
    expect(text).toContain('142 draws');
    expect(text).toContain('48.2k tris');
    expect(text).toContain('85 zombies');
    expect(text).toContain('34 fx');
  });
});
