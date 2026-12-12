// Car mesh streaming, wheel/suspension visual updates, and Wreck styling
// (tickets #3, #31, #45, #50, #114). Disjoint from combatRenderer.js for #119.
import * as THREE from 'three';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats } from '../assets/carModels.js';
import { greatCircleDistance } from '../game/sphere.js';
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS, terrainSurfacePoint } from '../game/terrain.js';
import { PARKED_CAR_INPUT } from '../input/inputManager.js';
import { findCarWheels, updateCarVisuals } from './animations.js';
import { applyHeroCarClearcoat, darkenMaterial, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

export function createCarRenderer({ scene, registerAssetConsumer, particles, getState }) {
  const carModelCache = new Map(); // asset name -> { scene, scale }
  const carMeshEntries = new Map(); // car.id -> { group, tiltGroup, wheels, assetName, wreckedStyled, clearcoatApplied }
  const carsGroup = new THREE.Group();
  scene.add(carsGroup);
  let clearcoatAllowed = false;

  function setQualityProfile(profile) {
    clearcoatAllowed = Boolean(profile?.clearcoat);
    const state = getState();
    for (const c of state.cars) {
      const entry = carMeshEntries.get(c.id);
      if (!entry) continue;
      const wantClearcoat = clearcoatAllowed && c === state.activeCar && !c.wrecked;
      if (entry.clearcoatApplied !== wantClearcoat) {
        applyHeroCarClearcoat(entry.tiltGroup, wantClearcoat);
        entry.clearcoatApplied = wantClearcoat;
      }
    }
  }

  function clearCarMeshes() {
    for (const entry of carMeshEntries.values()) {
      carsGroup.remove(entry.group);
    }
    carMeshEntries.clear();
  }

  function applyWreckVisual(entry) {
    if (entry.wreckedStyled) return;
    entry.wreckedStyled = true;
    entry.tiltGroup.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      o.material = Array.isArray(o.material)
        ? o.material.map(darkenMaterial)
        : darkenMaterial(o.material);
    });
    entry.tiltGroup.rotation.z = 0.14;
  }

  function createCarMeshEntry(carState) {
    const assetName = carModelAssetForStats(carState.stats);
    const cached = carModelCache.get(assetName);
    if (!cached) return null;
    const group = new THREE.Group();
    const tiltGroup = new THREE.Group();
    const body = cached.scene.clone(true);
    tiltGroup.add(body);
    group.add(tiltGroup);
    group.scale.setScalar(cached.scale);
    carsGroup.add(group);
    const entry = {
      group,
      tiltGroup,
      wheels: findCarWheels(body),
      assetName,
      wreckedStyled: false,
      clearcoatApplied: false,
    };
    if (carState.wrecked) {
      applyWreckVisual(entry);
    } else if (clearcoatAllowed && carState === getState().activeCar) {
      applyHeroCarClearcoat(entry.tiltGroup, true);
      entry.clearcoatApplied = true;
    }
    return entry;
  }

  function syncCarMeshes(state, focusPos) {
    for (const c of state.cars) {
      const dist = greatCircleDistance(focusPos, c.pos, state.planet.radius);
      const mustKeep = c === state.activeCar;
      const existing = carMeshEntries.get(c.id);
      if (!existing && (mustKeep || dist <= CHUNK_LOAD_RADIUS)) {
        const created = createCarMeshEntry(c);
        if (created) {
          orientOnTerrain(created.group, state.planet.terrain, c.pos, c.forward, 0, true);
          carMeshEntries.set(c.id, created);
        }
      } else if (existing && !mustKeep && dist > CHUNK_DROP_RADIUS) {
        carsGroup.remove(existing.group);
        carMeshEntries.delete(c.id);
      }
    }
  }

  function updateCarVisualsFrame(state, frameCmd, elapsed) {
    for (const c of state.cars) {
      const entry = carMeshEntries.get(c.id);
      if (!entry) continue;
      orientOnTerrain(entry.group, state.planet.terrain, c.pos, c.forward, 0, true);
      if (c.wrecked) {
        applyWreckVisual(entry);
        if (Math.random() < 0.08) {
          const wpt = terrainSurfacePoint(state.planet.terrain, c.pos, 0.7);
          particles.spawnSmoke(wpt.x, wpt.y, wpt.z, c.pos);
        }
        continue;
      }
      const isHero = c === state.activeCar;
      const wantClearcoat = clearcoatAllowed && isHero;
      if (entry.clearcoatApplied !== wantClearcoat) {
        applyHeroCarClearcoat(entry.tiltGroup, wantClearcoat);
        entry.clearcoatApplied = wantClearcoat;
      }
      const isActive = state.driving && isHero;
      updateCarVisuals(
        entry.tiltGroup,
        entry.wheels,
        c,
        isActive ? frameCmd.drive : PARKED_CAR_INPUT,
        elapsed,
      );
      if (isActive && c.drifting && Math.random() < 0.45) {
        const cpt = terrainSurfacePoint(state.planet.terrain, c.pos, 0);
        particles.spawnSmoke(cpt.x, cpt.y, cpt.z, c.pos);
      }
    }
  }

  for (const name of Object.values(CAR_MODEL_BY_ARCHETYPE)) {
    registerAssetConsumer(
      name,
      (gltf, scale) => {
        const carProto = gltf.scene.clone(true);
        carProto.rotation.y = Math.PI; // kit nose ships along -z; flip to +z
        carProto.userData.assetName = name;
        repairMaterials(carProto, { category: 'car' });
        carModelCache.set(name, { scene: carProto, scale });
        const state = getState();
        syncCarMeshes(state, state.driving ? state.activeCar.pos : state.player.pos);
      },
      `failed to load ${name}:`,
    );
  }

  return {
    carsGroup,
    clearCarMeshes,
    syncCarMeshes,
    applyWreckVisual,
    updateCarVisualsFrame,
    setQualityProfile,
  };
}
