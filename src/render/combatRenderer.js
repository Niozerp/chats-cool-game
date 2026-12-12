// Character, held/Car-mounted blasters, Found Gun pedestals, blaster bolts,
// instanced Zombie swarm, and instanced coins (tickets #4, #18, #32, #49, #51, #83, #114).
// Disjoint from carRenderer.js so #119 and #120 never conflict.
import * as THREE from 'three';
import { CAR_GUN_ASSET, CAR_GUN_HEIGHT, CAR_GUN_NOSE_OFFSET } from '../assets/carModels.js';
import { extractMergedTemplate } from '../assets/modelLoader.js';
import { FOUND_GUN_PEDESTAL_ASSET } from '../game/foundGuns.js';
import { COIN_ASSET, COIN_MAX_COUNT } from '../game/progression.js';
import { MUZZLE_HEIGHT } from '../game/runState.js';
import { GUN_CATALOG, getEquippedGun, getGunById, resolveGunId } from '../game/shop.js';
import {
  greatCircleDistance,
  localFrame,
  moveOnSphere,
  rotateInTangentPlane,
} from '../game/sphere.js';
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS } from '../game/terrain.js';
import { ZOMBIE_ASSET, ZOMBIE_CAP } from '../game/zombies.js';
import { createCharacterAnimator } from './animations.js';
import { cloneMaterialWithHooks, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

const MUZZLE_TIME = 0.08;
const RECOIL_TIME = 0.12;

export function createCombatRenderer({ scene, registerAssetConsumer, getState }) {
  let playerObj = null;
  let playerAnimator = null;
  let blasterPivot = null;
  let muzzleFlash = null;
  let muzzleTimer = 0;
  let recoilT = 0;
  let blasterBaseZ = 0;
  let carGunGroup = null;

  const shotMeshes = new Map();
  const boltGeo = new THREE.CapsuleGeometry(0.055, 0.3, 4, 8);
  boltGeo.rotateX(Math.PI / 2);
  const boltMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x7dff5a).multiplyScalar(1.6),
    toneMapped: false,
  });

  const blasterPrototypes = new Map();
  let foundGunPedestalProto = null;
  const foundGunMeshes = new Map();
  const foundGunHaloGeo = new THREE.RingGeometry(1.05, 1.55, 24);
  foundGunHaloGeo.rotateX(-Math.PI / 2);
  const foundGunHaloMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const foundGunGlowGeo = new THREE.CircleGeometry(1.05, 24);
  foundGunGlowGeo.rotateX(-Math.PI / 2);
  const foundGunGlowMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Single InstancedMesh for the entire Zombie swarm (no shadows, per-instance tint).
  let zombieMesh = null;
  let zombieBaseScale = 1;
  const _zDummy = new THREE.Object3D();
  const _zShambleQ = new THREE.Quaternion();
  const _zShambleEuler = new THREE.Euler();
  const _zColor = new THREE.Color();
  const _zLastTints = new Int32Array(ZOMBIE_CAP).fill(-1);

  // Single InstancedMesh for dropped coins.
  let coinMesh = null;
  let coinBaseScale = 1;
  const _coinDummy = new THREE.Object3D();
  const _coinSpinQ = new THREE.Quaternion();
  const _coinSpinAxis = new THREE.Vector3(0, 1, 0);

  function triggerOnFootMuzzleFlash() {
    muzzleTimer = MUZZLE_TIME;
    recoilT = 1;
  }

  function clearShotMeshes() {
    for (const mesh of shotMeshes.values()) scene.remove(mesh);
    shotMeshes.clear();
  }

  function clearFoundGunMeshes() {
    for (const entry of foundGunMeshes.values()) scene.remove(entry.group);
    foundGunMeshes.clear();
  }

  function refreshFoundGunVisual(entry, spot) {
    if (!entry || !spot) return;
    if (foundGunPedestalProto && !entry.hasPedestal) {
      while (entry.pedestalHolder.children.length > 0) {
        entry.pedestalHolder.remove(entry.pedestalHolder.children[0]);
      }
      const crateClone = foundGunPedestalProto.scene.clone(true);
      crateClone.scale.setScalar(foundGunPedestalProto.scale * 1.35);
      repairMaterials(crateClone, { category: 'prop' });
      entry.pedestalHolder.add(crateClone);
      entry.hasPedestal = true;
    }
    const gunDef = getGunById(resolveGunId(spot.gunId));
    const proto = gunDef ? blasterPrototypes.get(gunDef.asset) : null;
    if (proto && (entry.gunId !== spot.gunId || entry.blasterHolder.children.length === 0)) {
      while (entry.blasterHolder.children.length > 0) {
        entry.blasterHolder.remove(entry.blasterHolder.children[0]);
      }
      const blasterClone = proto.scene.clone(true);
      blasterClone.scale.setScalar(proto.scale * 1.8);
      repairMaterials(blasterClone, { category: 'blaster' });
      entry.blasterHolder.add(blasterClone);
      entry.gunId = spot.gunId;
    }
  }

  function refreshFoundGunVisualById(spotId, spot) {
    const entry = foundGunMeshes.get(spotId);
    if (entry) refreshFoundGunVisual(entry, spot);
  }

  function createFoundGunEntry(terrain, spot) {
    const group = new THREE.Group();
    const haloRing = new THREE.Mesh(foundGunHaloGeo, foundGunHaloMat);
    haloRing.position.y = 0.14;
    group.add(haloRing);
    const glowDisc = new THREE.Mesh(foundGunGlowGeo, foundGunGlowMat);
    glowDisc.position.y = 0.12;
    group.add(glowDisc);

    const pedestalHolder = new THREE.Group();
    group.add(pedestalHolder);
    const blasterHolder = new THREE.Group();
    blasterHolder.position.y = 1.55;
    group.add(blasterHolder);

    orientOnTerrain(group, terrain, spot.pos, spot.forward, 0, false);
    scene.add(group);
    const entry = {
      group,
      pedestalHolder,
      blasterHolder,
      haloRing,
      gunId: null,
      hasPedestal: false,
    };
    refreshFoundGunVisual(entry, spot);
    return entry;
  }

  function syncFoundGunMeshes(state, focusPos, timeSec = 0) {
    if (!Array.isArray(state.foundGunsState) || state.foundGunsState.length === 0) return;
    for (let i = 0; i < state.foundGunsState.length; i++) {
      const spot = state.foundGunsState[i];
      const dist = greatCircleDistance(focusPos, spot.pos, state.planet.radius);
      let entry = foundGunMeshes.get(spot.id);
      if (!entry && dist <= CHUNK_LOAD_RADIUS) {
        entry = createFoundGunEntry(state.planet.terrain, spot);
        foundGunMeshes.set(spot.id, entry);
      } else if (entry && dist > CHUNK_DROP_RADIUS) {
        scene.remove(entry.group);
        foundGunMeshes.delete(spot.id);
        continue;
      }
      if (entry) {
        if (
          !entry.hasPedestal ||
          entry.gunId !== spot.gunId ||
          entry.blasterHolder.children.length === 0
        ) {
          refreshFoundGunVisual(entry, spot);
        }
        const phase = timeSec * 2.2 + i * 0.9;
        entry.blasterHolder.rotation.y = phase;
        entry.blasterHolder.position.y = 1.55 + Math.sin(timeSec * 3.0 + i) * 0.14;
        const pulse = 1 + Math.sin(timeSec * 3.5 + i) * 0.08;
        entry.haloRing.scale.set(pulse, 1, pulse);
      }
    }
  }

  function syncEquippedBlasterModel(shopState) {
    const gunDef = getEquippedGun(shopState);
    const proto = blasterPrototypes.get(gunDef.asset);
    if (!proto) return;
    if (blasterPivot) {
      for (let i = blasterPivot.children.length - 1; i >= 0; i--) {
        const child = blasterPivot.children[i];
        if (child !== muzzleFlash) blasterPivot.remove(child);
      }
      const heldClone = proto.scene.clone(true);
      repairMaterials(heldClone, { category: 'blaster' });
      blasterPivot.add(heldClone);
      blasterPivot.scale.setScalar(proto.scale);
    }
    if (carGunGroup) {
      while (carGunGroup.children.length > 0) carGunGroup.remove(carGunGroup.children[0]);
      const carClone = proto.scene.clone(true);
      carClone.scale.setScalar(proto.scale * 1.6);
      repairMaterials(carClone, { category: 'blaster' });
      carGunGroup.add(carClone);
    }
  }

  function updateZombieMesh(state) {
    if (!zombieMesh) return;
    const list = state.zombieSwarm.zombies;
    const count = Math.min(list.length, ZOMBIE_CAP);
    let colorDirty = false;
    for (let i = 0; i < count; i++) {
      const z = list[i];
      const bob = Math.abs(Math.sin(z.shamblePhase)) * 0.14 * z.scale;
      orientOnTerrain(_zDummy, state.planet.terrain, z.pos, z.forward, bob, false);
      _zShambleEuler.set(0.12, 0, Math.sin(z.shamblePhase) * 0.14);
      _zShambleQ.setFromEuler(_zShambleEuler);
      _zDummy.quaternion.multiply(_zShambleQ);
      _zDummy.scale.setScalar(z.scale * zombieBaseScale);
      _zDummy.updateMatrix();
      zombieMesh.setMatrixAt(i, _zDummy.matrix);
      if (_zLastTints[i] !== z.tint) {
        zombieMesh.setColorAt(i, _zColor.setHex(z.tint));
        _zLastTints[i] = z.tint;
        colorDirty = true;
      }
    }
    zombieMesh.count = count;
    zombieMesh.instanceMatrix.needsUpdate = true;
    if (colorDirty && zombieMesh.instanceColor) zombieMesh.instanceColor.needsUpdate = true;
  }

  function updateCoinMesh(state, timeSec = 0) {
    if (!coinMesh || !state.progression) return;
    const list = state.progression.coins;
    const count = Math.min(list.length, COIN_MAX_COUNT);
    for (let i = 0; i < count; i++) {
      const c = list[i];
      const bob = 0.55 + Math.sin(timeSec * 4 + c.id) * 0.12;
      const frame = localFrame(c.pos);
      orientOnTerrain(_coinDummy, state.planet.terrain, c.pos, frame.forward, bob, false);
      _coinSpinQ.setFromAxisAngle(_coinSpinAxis, timeSec * 2.8 + c.id);
      _coinDummy.quaternion.multiply(_coinSpinQ);
      _coinDummy.scale.setScalar(coinBaseScale * 1.35);
      _coinDummy.updateMatrix();
      coinMesh.setMatrixAt(i, _coinDummy.matrix);
    }
    coinMesh.count = count;
    coinMesh.instanceMatrix.needsUpdate = true;
  }

  function updatePlayerAndGunVisuals(state, frameCmd, elapsed) {
    if (playerObj) {
      playerObj.visible = !state.driving;
      orientOnTerrain(
        playerObj,
        state.planet.terrain,
        state.player.pos,
        state.player.forward,
        state.player.y ?? 0,
        false,
      );
    }
    if (playerAnimator) {
      const moveMag = Math.hypot(frameCmd.walk.moveX, frameCmd.walk.moveZ);
      if (state.driving) {
        playerAnimator.play('drive');
      } else if (muzzleTimer > 0) {
        playerAnimator.play('holding-right-shoot', { speed: 1.3 });
      } else if (moveMag > 0.75) {
        playerAnimator.play('sprint', { speed: 1.1 });
      } else if (moveMag > 0.1) {
        playerAnimator.play('walk', { speed: 1.0 });
      } else {
        playerAnimator.play('idle');
      }
      playerAnimator.update(elapsed);
    }
    if (muzzleTimer > 0) muzzleTimer = Math.max(0, muzzleTimer - elapsed);
    if (recoilT > 0) recoilT = Math.max(0, recoilT - elapsed / RECOIL_TIME);
    if (muzzleFlash) {
      muzzleFlash.visible = muzzleTimer > 0;
      muzzleFlash.scale.setScalar(0.5 + (muzzleTimer / MUZZLE_TIME) * 0.8);
    }
    if (blasterPivot) blasterPivot.position.z = blasterBaseZ - recoilT * 0.08;
    if (carGunGroup) {
      carGunGroup.visible = state.driving;
      if (state.driving) {
        const nosePos = moveOnSphere(
          state.activeCar.pos,
          {
            x: state.activeCar.forward.x * CAR_GUN_NOSE_OFFSET,
            y: state.activeCar.forward.y * CAR_GUN_NOSE_OFFSET,
            z: state.activeCar.forward.z * CAR_GUN_NOSE_OFFSET,
          },
          state.planet.radius,
        );
        const gunDir = rotateInTangentPlane(
          state.activeCar.forward,
          state.activeCar.pos,
          state.carGunYawOffset,
        );
        orientOnTerrain(
          carGunGroup,
          state.planet.terrain,
          nosePos,
          localFrame(nosePos, gunDir).forward,
          CAR_GUN_HEIGHT,
          true,
        );
      }
    }
  }

  function updateShotMeshes(state) {
    for (const [shot, mesh] of shotMeshes) {
      if (!state.shots.includes(shot)) {
        scene.remove(mesh);
        shotMeshes.delete(shot);
      }
    }
    for (const shot of state.shots) {
      let mesh = shotMeshes.get(shot);
      if (!mesh) {
        mesh = new THREE.Mesh(boltGeo, boltMat);
        scene.add(mesh);
        shotMeshes.set(shot, mesh);
      }
      orientOnTerrain(mesh, state.planet.terrain, shot.pos, shot.dir, MUZZLE_HEIGHT, false);
    }
  }

  // Register GLB asset consumers (keep literal asset keys intact for asset pruning).
  registerAssetConsumer('character-a', (gltf, scale) => {
    playerObj = gltf.scene;
    playerObj.scale.setScalar(scale);
    repairMaterials(playerObj, { category: 'character' });
    playerAnimator = createCharacterAnimator(gltf);
    scene.add(playerObj);
    if (blasterPivot) playerObj.add(blasterPivot);
  });

  registerAssetConsumer(
    'blaster-a',
    (gltf, scale) => {
      blasterPivot = new THREE.Group();
      blasterPivot.add(gltf.scene.clone(true));
      blasterPivot.scale.setScalar(scale);
      repairMaterials(blasterPivot, { category: 'blaster' });
      blasterPivot.position.set(0.22, 0.9, 0.28);
      blasterBaseZ = blasterPivot.position.z;
      muzzleFlash = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xffee88, transparent: true, opacity: 0.9, toneMapped: false }),
      );
      muzzleFlash.position.set(0, 0, 0.45);
      muzzleFlash.visible = false;
      blasterPivot.add(muzzleFlash);
      if (playerObj) playerObj.add(blasterPivot);
      syncEquippedBlasterModel(getState().shopState);
    },
    'failed to load blaster-a:',
  );

  registerAssetConsumer(
    CAR_GUN_ASSET,
    (gltf, scale) => {
      carGunGroup = new THREE.Group();
      const mountedBlaster = gltf.scene.clone(true);
      mountedBlaster.scale.setScalar(scale * 1.6);
      repairMaterials(mountedBlaster, { category: 'blaster' });
      carGunGroup.add(mountedBlaster);
      carGunGroup.visible = false;
      scene.add(carGunGroup);
      syncEquippedBlasterModel(getState().shopState);
    },
    'failed to load blaster-l:',
  );

  for (const gunDef of GUN_CATALOG) {
    registerAssetConsumer(
      gunDef.asset,
      (gltf, scale) => {
        blasterPrototypes.set(gunDef.asset, { scene: gltf.scene.clone(true), scale });
        const state = getState();
        if (getEquippedGun(state.shopState).asset === gunDef.asset) {
          syncEquippedBlasterModel(state.shopState);
        }
        for (const spot of state.foundGunsState) {
          if (spot.gunId === gunDef.id) {
            const entry = foundGunMeshes.get(spot.id);
            if (entry) refreshFoundGunVisual(entry, spot);
          }
        }
      },
      `failed to load ${gunDef.asset}:`,
    );
  }

  registerAssetConsumer(
    FOUND_GUN_PEDESTAL_ASSET,
    (gltf, scale) => {
      foundGunPedestalProto = { scene: gltf.scene.clone(true), scale };
      const state = getState();
      for (const spot of state.foundGunsState) {
        const entry = foundGunMeshes.get(spot.id);
        if (entry) refreshFoundGunVisual(entry, spot);
      }
    },
    `failed to load ${FOUND_GUN_PEDESTAL_ASSET}:`,
  );

  registerAssetConsumer(
    ZOMBIE_ASSET,
    (gltf, scale) => {
      const cloned = gltf.scene.clone(true);
      repairMaterials(cloned, { category: 'zombie' });
      const tpl = extractMergedTemplate(cloned, scale);
      if (!tpl) return;
      zombieBaseScale = tpl.scale;
      const mat = cloneMaterialWithHooks(tpl.material);
      mat.color.setHex(0xffffff);
      const imesh = new THREE.InstancedMesh(tpl.geometry, mat, ZOMBIE_CAP);
      imesh.castShadow = false;
      imesh.receiveShadow = false;
      imesh.frustumCulled = false;
      for (let i = 0; i < ZOMBIE_CAP; i++) {
        imesh.setColorAt(i, _zColor.setHex(0xffffff));
      }
      imesh.count = 0;
      imesh.instanceMatrix.needsUpdate = true;
      if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
      scene.add(imesh);
      zombieMesh = imesh;
      updateZombieMesh(getState());
    },
    `failed to load ${ZOMBIE_ASSET}:`,
  );

  registerAssetConsumer(
    COIN_ASSET,
    (gltf, scale) => {
      const cloned = gltf.scene.clone(true);
      repairMaterials(cloned, { category: 'pickup' });
      const tpl = extractMergedTemplate(cloned, scale);
      if (!tpl) return;
      coinBaseScale = tpl.scale;
      const imesh = new THREE.InstancedMesh(tpl.geometry, tpl.material, COIN_MAX_COUNT);
      imesh.castShadow = false;
      imesh.receiveShadow = false;
      imesh.frustumCulled = false;
      imesh.count = 0;
      imesh.instanceMatrix.needsUpdate = true;
      scene.add(imesh);
      coinMesh = imesh;
      updateCoinMesh(getState());
    },
    `failed to load ${COIN_ASSET}:`,
  );

  return {
    triggerOnFootMuzzleFlash,
    clearShotMeshes,
    clearFoundGunMeshes,
    refreshFoundGunVisualById,
    syncFoundGunMeshes,
    syncEquippedBlasterModel,
    updateZombieMesh,
    updateCoinMesh,
    updatePlayerAndGunVisuals,
    updateShotMeshes,
    getZombieMeshCount() {
      return zombieMesh ? zombieMesh.count : 0;
    },
  };
}
