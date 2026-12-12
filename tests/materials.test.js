import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RIM_STRENGTH,
  FRESNEL_RIM_CACHE_KEY,
  TRIPLANAR_GROUND_CACHE_KEY,
  applyHeroCarClearcoat,
  attachFresnelRim,
  cloneMaterialWithHooks,
  createGroundMaterial,
  createGroundMaterials,
  createLambertPair,
  createRoadMaterials,
  darkenMaterial,
  repairMaterials,
  setFresnelRimEnabled,
  sharedRimUniforms,
} from '../src/render/materials.js';

function makeGroupWithMesh(material) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  group.add(mesh);
  return { group, mesh };
}

function createMockShader() {
  return {
    uniforms: {},
    vertexShader: ['#include <common>', '#include <worldpos_vertex>'].join('\n'),
    fragmentShader: ['#include <common>', '#include <map_fragment>', '#include <dithering_fragment>'].join('\n'),
  };
}

describe('Stylized PBR material classification (ticket #116)', () => {
  it('assigns satin roughness (0.35-0.48) and Fresnel rim to Cars, Blasters, and Pickups', () => {
    for (const category of ['car', 'blaster', 'pickup']) {
      const { group, mesh } = makeGroupWithMesh(new THREE.MeshBasicMaterial({ color: 0xff3344 }));
      repairMaterials(group, { category });

      expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(mesh.material.roughness).toBeGreaterThanOrEqual(0.35);
      expect(mesh.material.roughness).toBeLessThanOrEqual(0.48);
      expect(mesh.material.metalness).toBeGreaterThan(0);
      expect(mesh.material.userData.materialCategory).toBe(category);
      expect(mesh.material.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);
    }
  });

  it('assigns matte roughness (0.85-0.95) without Fresnel rim to Buildings and Props', () => {
    for (const category of ['building', 'prop']) {
      const { group, mesh } = makeGroupWithMesh(new THREE.MeshStandardMaterial({ color: 0x88aa66 }));
      repairMaterials(group, { category });

      expect(mesh.material.roughness).toBeGreaterThanOrEqual(0.85);
      expect(mesh.material.roughness).toBeLessThanOrEqual(0.95);
      expect(mesh.material.metalness).toBe(0);
      expect(mesh.material.userData.fresnelRim).toBe(false);
      expect(mesh.material.customProgramCacheKey()).not.toBe(FRESNEL_RIM_CACHE_KEY);
    }
  });

  it('configures Zombies with Fresnel rim and shadows disabled, and Pickups with shadows disabled', () => {
    const z = makeGroupWithMesh(new THREE.MeshStandardMaterial({ color: 0x77cc66 }));
    repairMaterials(z.group, { category: 'zombie' });
    expect(z.mesh.castShadow).toBe(false);
    expect(z.mesh.receiveShadow).toBe(false);
    expect(z.mesh.material.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);

    const p = makeGroupWithMesh(new THREE.MeshStandardMaterial({ color: 0xfacc15 }));
    repairMaterials(p.group, { category: 'pickup' });
    expect(p.mesh.castShadow).toBe(false);
  });
});

describe('Zero-pass Fresnel rim hook & clone preservation (ticket #116)', () => {
  it('injects view-space Fresnel rim shader uniforms and toggles cleanly without recompiling', () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3399ff });
    attachFresnelRim(mat);
    expect(mat.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);

    const shader = createMockShader();
    mat.onBeforeCompile(shader);
    expect(shader.uniforms.uRimStrength).toBe(sharedRimUniforms.uRimStrength);
    expect(shader.uniforms.uRimColor).toBe(sharedRimUniforms.uRimColor);
    expect(shader.fragmentShader).toContain('uniform float uRimStrength;');
    expect(shader.fragmentShader).toContain('vViewPosition');
    expect(shader.fragmentShader).toContain('#include <dithering_fragment>');

    setFresnelRimEnabled(false);
    expect(sharedRimUniforms.uRimStrength.value).toBe(0);
    setFresnelRimEnabled(true);
    expect(sharedRimUniforms.uRimStrength.value).toBe(DEFAULT_RIM_STRENGTH);
  });

  it('re-attaches Fresnel rim after cloning for Zombies and darkened Wreck Cars', () => {
    const { group, mesh } = makeGroupWithMesh(new THREE.MeshStandardMaterial({ color: 0xee4433 }));
    repairMaterials(group, { category: 'car' });
    const origMat = mesh.material;

    const cloned = cloneMaterialWithHooks(origMat);
    expect(cloned).not.toBe(origMat);
    expect(cloned.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);
    const cloneShader = createMockShader();
    cloned.onBeforeCompile(cloneShader);
    expect(cloneShader.uniforms.uRimStrength).toBe(sharedRimUniforms.uRimStrength);

    const wrecked = darkenMaterial(origMat);
    expect(wrecked).not.toBe(origMat);
    expect(wrecked.color.r).toBeLessThan(origMat.color.r);
    expect(wrecked.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);
    const wreckShader = createMockShader();
    wrecked.onBeforeCompile(wreckShader);
    expect(wreckShader.uniforms.uRimStrength).toBe(sharedRimUniforms.uRimStrength);
  });
});

describe('Ultra hero Car clearcoat & Low-tier Lambert pairs (ticket #116)', () => {
  it('swaps hero Car body meshes to MeshPhysicalMaterial clearcoat on Ultra and restores standard otherwise', () => {
    const { group, mesh } = makeGroupWithMesh(new THREE.MeshStandardMaterial({ color: 0xff5522 }));
    repairMaterials(group, { category: 'car' });
    const stdMat = mesh.material;
    expect(stdMat).toBeInstanceOf(THREE.MeshStandardMaterial);

    applyHeroCarClearcoat(group, true);
    expect(mesh.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mesh.material.clearcoat).toBeGreaterThan(0.3);
    expect(mesh.material.customProgramCacheKey()).toBe(FRESNEL_RIM_CACHE_KEY);

    applyHeroCarClearcoat(group, false);
    expect(mesh.material).toBe(stdMat);

    // Wrecked/darkened car materials must never be overwritten by clearcoat.
    const wrecked = darkenMaterial(stdMat);
    mesh.material = wrecked;
    applyHeroCarClearcoat(group, true);
    expect(mesh.material).toBe(wrecked);
  });

  it('provides matching triplanar PBR and Lambert ground materials plus matte road Lambert pairs', () => {
    const { groundMatPbr, groundMatLambert } = createGroundMaterials('#e8e8e8');
    expect(groundMatPbr).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(groundMatPbr.roughness).toBeGreaterThanOrEqual(0.85);
    expect(groundMatPbr.roughness).toBeLessThanOrEqual(0.95);
    expect(groundMatLambert).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(groundMatPbr.customProgramCacheKey()).toBe(TRIPLANAR_GROUND_CACHE_KEY);
    expect(groundMatLambert.customProgramCacheKey()).toBe(TRIPLANAR_GROUND_CACHE_KEY);

    for (const mat of [groundMatPbr, groundMatLambert]) {
      const shader = createMockShader();
      mat.onBeforeCompile(shader);
      expect(shader.vertexShader).toContain('varying highp vec3 vPlanetWorldPos;');
      expect(shader.fragmentShader).toContain('varying highp vec3 vPlanetWorldPos;');
      expect(shader.fragmentShader).toContain('uTileScale');
    }

    // createGroundMaterial stays backward-compatible and links its Lambert twin.
    const compatGround = createGroundMaterial('#e8e8e8');
    expect(compatGround.userData.lambertMat).toBeInstanceOf(THREE.MeshLambertMaterial);

    const { roadMat, townPadMat, roadMatLambert, townPadMatLambert } = createRoadMaterials();
    expect(roadMat.roughness).toBeGreaterThanOrEqual(0.85);
    expect(roadMat.roughness).toBeLessThanOrEqual(0.95);
    expect(roadMatLambert).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(townPadMatLambert).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(roadMat.userData.lambertMat).toBe(roadMatLambert);
    expect(townPadMat.userData.lambertMat).toBe(townPadMatLambert);

    const propMat = new THREE.MeshStandardMaterial({ color: 0x336699, roughness: 0.9 });
    const lambertA = createLambertPair(propMat);
    const lambertB = createLambertPair(propMat);
    expect(lambertA).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(lambertA).toBe(lambertB);
    expect(lambertA.color.getHex()).toBe(0x336699);
  });
});
