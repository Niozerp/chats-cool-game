// Car mesh streaming, wheel/suspension visual updates, Dusk headlights + light
// cones (zero PointLights), drift tire skids, and Wreck styling
// (tickets #3, #31, #45, #50, #114, #117). Disjoint from combatRenderer.js.
import * as THREE from 'three';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats } from '../assets/carModels.js';
import { greatCircleDistance, localFrame, moveOnSphere } from '../game/sphere.js';
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS, terrainSurfacePoint } from '../game/terrain.js';
import { PARKED_CAR_INPUT } from '../input/inputManager.js';
import { findCarWheels, updateCarVisuals } from './animations.js';
import { applyHeroCarClearcoat, darkenMaterial, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

const HEADLIGHT_MAX_EMISSIVE = 3.6;
const HEADLIGHT_MAX_CONE_OPACITY = 0.16;

function computeHeadlightAnchors(root) {
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    return { x: 0.14, y: 0.12, z: 0.42 };
  }
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    x: Math.max(0.08, size.x * 0.3),
    y: box.min.y + size.y * 0.34,
    z: box.max.z * 0.96,
  };
}

export function createCarRenderer({
  scene,
  registerAssetConsumer,
  particles,
  getState,
  getDuskFactor = () => 0,
}) {
  const carModelCache = new Map(); // asset name -> { scene, scale, headlightAnchor }
  const carMeshEntries = new Map(); // car.id -> entry
  const carsGroup = new THREE.Group();
  scene.add(carsGroup);
  let clearcoatAllowed = false;
  let skidTimer = 0;

  // Shared Dusk headlight lens & additive light-cone geometry/materials (zero real PointLights).
  const headlightLensGeo = new THREE.BoxGeometry(0.28, 0.16, 0.12);
  const headlightLensMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xfff1c4),
    emissiveIntensity: 0,
    roughness: 0.25,
    toneMapped: false,
  });
  const headlightConeGeo = new THREE.ConeGeometry(1.45, 7.0, 14, 1, true);
  headlightConeGeo.rotateX(-Math.PI / 2);
  const headlightConeMat = new THREE.MeshBasicMaterial({
    color: 0xffe8a3,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  function createHeadlightsRig(anchor, scale) {
    const invScale = scale > 0 ? 1 / scale : 1;
    const rig = new THREE.Group();
    rig.visible = false;
    for (const side of [-anchor.x, anchor.x]) {
      const lens = new THREE.Mesh(headlightLensGeo, headlightLensMat);
      lens.position.set(side, anchor.y, anchor.z);
      lens.scale.setScalar(invScale);
      lens.userData.isHeadlight = true;
      rig.add(lens);

      const cone = new THREE.Mesh(headlightConeGeo, headlightConeMat);
      cone.position.set(side * 1.05, anchor.y - 0.04 * invScale, anchor.z + 3.5 * invScale);
      cone.scale.setScalar(invScale);
      cone.userData.isHeadlight = true;
      cone.renderOrder = 2;
      rig.add(cone);
    }
    return rig;
  }

  function applyDuskGlow(duskFactor) {
    const f = Math.max(0, Math.min(1, Number(duskFactor) || 0));
    headlightLensMat.emissiveIntensity = f * HEADLIGHT_MAX_EMISSIVE;
    headlightConeMat.opacity = f * HEADLIGHT_MAX_CONE_OPACITY;
    return f;
  }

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
    if (entry.headlightsGroup) entry.headlightsGroup.visible = false;
    entry.tiltGroup.traverse((o) => {
      if (!o.isMesh || !o.material || o.userData?.isHeadlight) return;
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
    const headlightsGroup = createHeadlightsRig(cached.headlightAnchor, cached.scale);
    tiltGroup.add(body);
    tiltGroup.add(headlightsGroup);
    group.add(tiltGroup);
    group.scale.setScalar(cached.scale);
    carsGroup.add(group);
    const entry = {
      group,
      tiltGroup,
      headlightsGroup,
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

  function emitRearTireSkids(state, car) {
    if (typeof particles.emitSkidSegment !== 'function') return;
    const frame = localFrame(car.pos, car.forward);
    const r = state.planet.radius;
    for (const side of [-0.82, 0.82]) {
      const disp = {
        x: frame.right.x * side - frame.forward.x * 1.15,
        y: frame.right.y * side - frame.forward.y * 1.15,
        z: frame.right.z * side - frame.forward.z * 1.15,
      };
      const wPos = moveOnSphere(car.pos, disp, r);
      const pt = terrainSurfacePoint(state.planet.terrain, wPos, 0.04);
      particles.emitSkidSegment(pt.x, pt.y, pt.z, wPos, car.forward, {
        width: 0.32,
        length: 0.9,
      });
    }
  }

  function updateCarVisualsFrame(state, frameCmd, elapsed) {
    const duskFactor = applyDuskGlow(getDuskFactor());
    skidTimer = Math.max(0, skidTimer - elapsed);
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
      if (entry.headlightsGroup) {
        entry.headlightsGroup.visible = isHero && duskFactor > 0.01;
      }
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
      if (isActive && c.drifting) {
        if (Math.random() < 0.45) {
          const cpt = terrainSurfacePoint(state.planet.terrain, c.pos, 0);
          particles.spawnSmoke(cpt.x, cpt.y, cpt.z, c.pos);
        }
        if (skidTimer <= 0) {
          emitRearTireSkids(state, c);
          skidTimer = 0.045;
        }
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
        carModelCache.set(name, {
          scene: carProto,
          scale,
          headlightAnchor: computeHeadlightAnchors(carProto),
        });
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
    applyDuskGlow,
    updateCarVisualsFrame,
    setQualityProfile,
    getDuskGlowMaterials() {
      return { headlightLensMat, headlightConeMat };
    },
  };
}
