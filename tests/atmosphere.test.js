import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCarRenderer } from '../src/render/carRenderer.js';
import { createRoadMaterials, sharedRimUniforms } from '../src/render/materials.js';
import { createWorldRenderer } from '../src/render/worldRenderer.js';
import {
  ATMOSPHERE_CYCLE_SECONDS,
  ATMOSPHERE_PHASES,
  DUSK_GLOW_THRESHOLD,
  MIN_SUN_ELEVATION_Y,
  SKYBOX_ASSET_KEYS,
  computeDuskFactor,
  createAtmosphereController,
  sampleAtmosphereState,
} from '../src/render/atmosphere.js';

describe('5-phase atmospheric lighting cycle (ticket #117)', () => {
  it('defines 5 phases across a 10-12 minute continuous cycle mapped to Kenney Space skyboxes', () => {
    expect(ATMOSPHERE_CYCLE_SECONDS).toBeGreaterThanOrEqual(600);
    expect(ATMOSPHERE_CYCLE_SECONDS).toBeLessThanOrEqual(720);
    expect(ATMOSPHERE_PHASES).toHaveLength(5);
    expect(ATMOSPHERE_PHASES.map((p) => p.name)).toEqual([
      'Sunny Morning',
      'Golden Hour',
      'Coral Sunset',
      'Twilight Dusk',
      'Dawn',
    ]);
    expect(ATMOSPHERE_PHASES.map((p) => p.skyboxAsset)).toEqual([
      'skybox-space-day',
      'skybox-space-band',
      'skybox-space-nebula',
      'skybox-space-galaxy',
      'skybox-space-dark',
    ]);
    expect(Object.values(SKYBOX_ASSET_KEYS).sort()).toEqual([
      'skybox-space-band',
      'skybox-space-dark',
      'skybox-space-day',
      'skybox-space-galaxy',
      'skybox-space-nebula',
    ]);
  });

  it('interpolates smoothly through all 5 phases and wraps seamlessly from Dawn back to Morning', () => {
    const phaseDur = ATMOSPHERE_CYCLE_SECONDS / 5;
    const morning = sampleAtmosphereState(0);
    const golden = sampleAtmosphereState(phaseDur * 1);
    const sunset = sampleAtmosphereState(phaseDur * 2);
    const dusk = sampleAtmosphereState(phaseDur * 3);
    const dawn = sampleAtmosphereState(phaseDur * 4);
    const wrappedMorning = sampleAtmosphereState(ATMOSPHERE_CYCLE_SECONDS);

    expect(morning.phaseName).toBe('Sunny Morning');
    expect(golden.phaseName).toBe('Golden Hour');
    expect(sunset.phaseName).toBe('Coral Sunset');
    expect(dusk.phaseName).toBe('Twilight Dusk');
    expect(dawn.phaseName).toBe('Dawn');
    expect(wrappedMorning.phaseName).toBe('Sunny Morning');
    expect(wrappedMorning.sunIntensity).toBeCloseTo(morning.sunIntensity, 5);
    expect(wrappedMorning.fogColor).toBe(morning.fogColor);

    // Midpoint between Morning and Golden Hour lies strictly between their intensities.
    const mid = sampleAtmosphereState(phaseDur * 0.5);
    expect(mid.sunIntensity).toBeGreaterThan(Math.min(morning.sunIntensity, golden.sunIntensity));
    expect(mid.sunIntensity).toBeLessThan(Math.max(morning.sunIntensity, golden.sunIntensity));

    // Midpoint between Dawn (4) and Morning (0) wraps cleanly without jumping.
    const dawnToMorning = sampleAtmosphereState(phaseDur * 4.5);
    expect(dawnToMorning.sunIntensity).toBeCloseTo((dawn.sunIntensity + morning.sunIntensity) * 0.5, 4);

    // Negative elapsed times also wrap cleanly into [0, cycleSeconds).
    const neg = sampleAtmosphereState(-phaseDur);
    expect(neg.phaseName).toBe('Dawn');
  });

  it('preserves gameplay visibility and safe sun elevation across the entire cycle including Dusk', () => {
    for (let step = 0; step < 50; step++) {
      const t = (step / 50) * ATMOSPHERE_CYCLE_SECONDS;
      const sample = sampleAtmosphereState(t);
      expect(sample.sunOffset.y).toBeGreaterThanOrEqual(MIN_SUN_ELEVATION_Y);
      expect(sample.sunIntensity).toBeGreaterThanOrEqual(1.2);
      expect(sample.hemiIntensity).toBeGreaterThanOrEqual(0.7);
      expect(sample.envIntensity).toBeGreaterThanOrEqual(0.7);
    }
  });

  it('computes Dusk glow activation factor with a clean threshold curve', () => {
    expect(DUSK_GLOW_THRESHOLD).toBeCloseTo(0.2, 5);
    expect(computeDuskFactor(0)).toBe(0);
    expect(computeDuskFactor(0.15)).toBe(0);
    expect(computeDuskFactor(0.2)).toBe(0);
    expect(computeDuskFactor(0.6)).toBeCloseTo(0.5, 5);
    expect(computeDuskFactor(1.0)).toBe(1);
    expect(computeDuskFactor(1.5)).toBe(1);

    const phaseDur = ATMOSPHERE_CYCLE_SECONDS / 5;
    expect(sampleAtmosphereState(0).duskFactor).toBe(0);
    expect(sampleAtmosphereState(phaseDur * 2).duskFactor).toBeGreaterThan(0.4);
    expect(sampleAtmosphereState(phaseDur * 3).duskFactor).toBe(1);
    expect(sampleAtmosphereState(phaseDur * 4).duskFactor).toBeGreaterThan(0);
    expect(sampleAtmosphereState(phaseDur * 4).duskFactor).toBeLessThan(0.25);
  });
});

describe('Atmosphere controller: spherical skyDome, Kenney WebP skybox & lazy PMREM (ticket #117)', () => {
  function createHarness({ pmremEnabled = true, loadResult = 'ok' } = {}) {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x87ceeb, 40, 150);
    const camera = new THREE.PerspectiveCamera(70, 1.6, 0.1, 1500);
    camera.position.set(0, 1508, 0);
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    const hemiLight = new THREE.HemisphereLight(0xbfe5ff, 0x7ca262, 1.0);
    const rimColor = sharedRimUniforms.uRimColor.value;

    const pmremTargets = [];
    const pmremFactory = vi.fn(() => ({
      fromEquirectangular: vi.fn((tex) => {
        const rt = {
          sourceTex: tex,
          texture: new THREE.Texture(),
          dispose: vi.fn(),
        };
        pmremTargets.push(rt);
        return rt;
      }),
      dispose: vi.fn(),
    }));

    const loadedUrls = [];
    const loadTexture = vi.fn((url, onLoad, _onProgress, onError) => {
      loadedUrls.push(url);
      if (loadResult === 'error') {
        onError?.(new Error('network fail'));
        return;
      }
      if (loadResult === 'ok') {
        const tex = new THREE.Texture();
        tex.dispose = vi.fn();
        onLoad?.(tex);
      }
      // 'pending' leaves skybox loading so procedural skyDome fallback remains visible.
    });

    const assetIndex = {
      has: (name) => Object.values(SKYBOX_ASSET_KEYS).includes(name),
      resolve: (name) => ({ path: `assets/skyboxes-space/${name}.12345678.webp`, scale: 1 }),
    };

    const controller = createAtmosphereController({
      scene,
      sun,
      hemiLight,
      camera,
      rimColorTarget: rimColor,
      createPmremGenerator: pmremFactory,
      loadTexture,
      doc: null,
    });
    controller.setPmremEnabled(pmremEnabled);
    controller.setAssetIndex(assetIndex, '/chats-cool-game/');

    return { scene, camera, sun, hemiLight, rimColor, pmremTargets, pmremFactory, loadTexture, loadedUrls, controller };
  }

  it('keeps procedural skyDome visible and oriented to local spherical frame.up while skybox loads or fails', () => {
    const h = createHarness({ pmremEnabled: false, loadResult: 'error' });
    // Equator point on +X axis: local up is (+1, 0, 0), not flat world +Y.
    const frame = {
      up: { x: 1, y: 0, z: 0 },
      forward: { x: 0, y: 0, z: 1 },
      right: { x: 0, y: 1, z: 0 },
    };
    h.camera.position.set(1508, 0, 0);
    h.controller.update(0, frame);

    expect(h.controller.skyDome.visible).toBe(true);
    expect(h.controller.skyDome.position.x).toBe(1508);
    const domeUp = new THREE.Vector3(0, 1, 0).applyQuaternion(h.controller.skyDome.quaternion);
    expect(domeUp.x).toBeCloseTo(1, 4);
    expect(domeUp.y).toBeCloseTo(0, 4);
    expect(domeUp.z).toBeCloseTo(0, 4);
  });

  it('never allocates PMREM on Low tier, and lazily bakes + disposes PMREM targets on Medium/High/Ultra', () => {
    const h = createHarness({ pmremEnabled: false, loadResult: 'ok' });
    const frame = {
      up: { x: 0, y: 1, z: 0 },
      forward: { x: 0, y: 0, z: 1 },
      right: { x: -1, y: 0, z: 0 },
    };

    h.controller.update(0, frame);
    expect(h.pmremFactory).not.toHaveBeenCalled();
    expect(h.scene.environment).toBeNull();
    expect(h.scene.background).toBeTruthy();
    expect(h.controller.skyDome.visible).toBe(false);
    expect(h.loadedUrls[0]).toBe('/chats-cool-game/assets/skyboxes-space/skybox-space-day.12345678.webp');

    // Enabling Medium+ tier lazily constructs PMREM once and bakes active skybox.
    h.controller.setPmremEnabled(true);
    h.controller.update(0, frame);
    expect(h.pmremFactory).toHaveBeenCalledTimes(1);
    expect(h.pmremTargets).toHaveLength(1);
    expect(h.scene.environment).toBe(h.pmremTargets[0].texture);

    // Advancing to Twilight Dusk loads galaxy skybox, bakes new PMREM, and disposes the previous target.
    h.controller.setPhase('dusk');
    h.controller.update(0, frame);
    expect(h.pmremTargets).toHaveLength(2);
    expect(h.pmremTargets[0].dispose).toHaveBeenCalledTimes(1);
    expect(h.scene.environment).toBe(h.pmremTargets[1].texture);
    expect(h.controller.getDuskFactor()).toBe(1);

    // Stepping back down to Low clears scene.environment and disposes the active PMREM target.
    h.controller.setPmremEnabled(false);
    expect(h.pmremTargets[1].dispose).toHaveBeenCalledTimes(1);
    expect(h.scene.environment).toBeNull();
  });
});

describe('Dusk emissive glow (zero PointLights) on Cars and World landmarks (ticket #117)', () => {
  it('drives Car headlights + additive cones and Town streetlights/awnings/porch/drop-off glow by duskFactor without PointLights', () => {
    const scene = new THREE.Scene();
    const { roadMat, townPadMat } = createRoadMaterials();
    const worldRenderer = createWorldRenderer({
      scene,
      roadMat,
      townPadMat,
      registerAssetConsumer: () => {},
    });
    const carRenderer = createCarRenderer({
      scene,
      registerAssetConsumer: () => {},
      particles: { spawnSmoke: () => {}, emitSkidSegment: () => {} },
      getState: () => ({ cars: [], activeCar: null }),
    });

    const worldMats = worldRenderer.getDuskGlowMaterials();
    const carMats = carRenderer.getDuskGlowMaterials();

    // All emissive Dusk lights use toneMapped: false for HDR bloom and zero real PointLights.
    expect(worldMats.streetlightBulbMat.toneMapped).toBe(false);
    expect(worldMats.awningMat.toneMapped).toBe(false);
    expect(worldMats.porchBulbMat.toneMapped).toBe(false);
    expect(worldMats.activeDropOffMat.toneMapped).toBe(false);
    expect(carMats.headlightLensMat.toneMapped).toBe(false);
    expect(carMats.headlightConeMat.blending).toBe(THREE.AdditiveBlending);

    // Morning (duskFactor = 0): streetlights, porch lights, and headlights are off; awning holds subtle baseline.
    worldRenderer.applyDuskGlow(0);
    carRenderer.applyDuskGlow(0);
    expect(worldMats.streetlightBulbMat.emissiveIntensity).toBe(0);
    expect(worldMats.streetlightPoolMat.opacity).toBe(0);
    expect(worldMats.porchBulbMat.emissiveIntensity).toBe(0);
    expect(worldMats.porchPoolMat.opacity).toBe(0);
    expect(worldMats.awningMat.emissiveIntensity).toBeCloseTo(0.25, 4);
    expect(carMats.headlightLensMat.emissiveIntensity).toBe(0);
    expect(carMats.headlightConeMat.opacity).toBe(0);

    // Twilight Dusk (duskFactor = 1): all emissives and additive light pools illuminate cleanly.
    worldRenderer.applyDuskGlow(1);
    carRenderer.applyDuskGlow(1);
    expect(worldMats.streetlightBulbMat.emissiveIntensity).toBeGreaterThan(2.5);
    expect(worldMats.streetlightPoolMat.opacity).toBeGreaterThan(0.15);
    expect(worldMats.awningMat.emissiveIntensity).toBeGreaterThan(2.0);
    expect(worldMats.porchBulbMat.emissiveIntensity).toBeGreaterThan(2.5);
    expect(worldMats.porchPoolMat.opacity).toBeGreaterThan(0.15);
    expect(carMats.headlightLensMat.emissiveIntensity).toBeGreaterThan(3.0);
    expect(carMats.headlightConeMat.opacity).toBeGreaterThan(0.1);

    // Zero real PointLights added to the scene.
    let pointLightCount = 0;
    scene.traverse((obj) => {
      if (obj.isPointLight) pointLightCount++;
    });
    expect(pointLightCount).toBe(0);
  });
});
