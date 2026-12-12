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
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS, terrainSurfacePoint } from '../game/terrain.js';
import { ZOMBIE_ASSET, ZOMBIE_CAP } from '../game/zombies.js';
import { createCharacterAnimator } from './animations.js';
import { cloneMaterialWithHooks, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

const MUZZLE_TIME = 0.075;
const RECOIL_SPRING_K = 260;
const RECOIL_SPRING_C = 28;
const ON_FOOT_MAX_KICK = 0.14;
const CAR_GUN_MAX_KICK = 0.22;
const HIT_FLASH_TINT_SENTINEL = -2;
/** HDR linear RGB multiplier for crisp white Zombie hit-flash over textured GLBs. */
export const ZOMBIE_HIT_FLASH_RGB = 2.4;

/**
 * Scale muzzle flash and backward kick recoil by Gun punch.
 * @param {{ damage?: number, projectiles?: number, splashRadius?: number, cooldown?: number } | null | undefined} gun
 */
export function computeGunRecoilPunch(gun) {
  if (!gun) return 1;
  const damage = Number.isFinite(gun.damage) ? gun.damage : 1;
  const projectiles = Number.isFinite(gun.projectiles) ? gun.projectiles : 1;
  const splash = (gun.splashRadius ?? 0) > 0 ? 0.45 : 0;
  const rapidDamp = (gun.cooldown ?? 0.25) < 0.1 ? 0.72 : 1;
  const raw = (0.75 + damage * 0.22 + (projectiles - 1) * 0.12 + splash) * rapidDamp;
  return Math.max(0.55, Math.min(1.85, raw));
}

/**
 * Compute On-foot character mesh visibility during Heart-loss grace blink.
 * Disabled (steady visible) under Reduced Motion; always hidden while driving.
 * @param {{ hitGraceTimer?: number } | null | undefined} player
 * @param {{ driving?: boolean, reducedMotion?: boolean }} [opts]
 */
export function computeOnFootBlinkVisible(player, { driving = false, reducedMotion = false } = {}) {
  if (driving) return false;
  const grace = player?.hitGraceTimer ?? 0;
  if (grace <= 0 || reducedMotion) return true;
  return Math.floor(grace * 14) % 2 === 0;
}

/**
 * Compute directional toy-piece kill pop parameters scaled for Brutes, Bosses,
 * multi-kills (>= 3), and ram kills (ticket #120).
 * @param {{ zombie?: { type?: string } | null, batchSize?: number, cause?: string }} [opts]
 */
export function computeKillPopConfig({ zombie = null, batchSize = 1, cause = 'gun' } = {}) {
  const type = zombie?.type ?? 'walker';
  const isBoss = type === 'boss';
  const isBrute = type === 'brute';
  const isMulti = (batchSize ?? 1) >= 3;
  const ramBoost = cause === 'ram' ? 2.0 : 0;
  if (isBoss) {
    return { count: 24, scale: 1.45, impulseSpeed: 9.5 + ramBoost, sparkCount: 12 };
  }
  if (isBrute) {
    return { count: 16, scale: 1.3, impulseSpeed: 8.5 + ramBoost, sparkCount: 8 };
  }
  if (isMulti) {
    return { count: 11, scale: 1.12, impulseSpeed: 8.0 + ramBoost, sparkCount: 5 };
  }
  return { count: 8, scale: 1.0, impulseSpeed: 6.5 + ramBoost, sparkCount: 0 };
}

/**
 * Emit directional chunky toy-piece kill pop (and HDR sparks on marquee kills)
 * using the zero-allocation pooled particle system.
 */
export function emitZombieKillPop(particles, terrain, { zombie, pos, dir = null, batchSize = 1, cause = 'gun' }) {
  if (!particles || !terrain || !pos || !zombie) return;
  const cfg = computeKillPopConfig({ zombie, batchSize, cause });
  const zpt = terrainSurfacePoint(terrain, pos, zombie.type === 'brute' ? 1.15 : 0.9);
  particles.spawnPop(zpt.x, zpt.y, zpt.z, pos, zombie.tint, cfg.count, {
    dir,
    impulseSpeed: cfg.impulseSpeed,
    scale: cfg.scale,
  });
  if (cfg.sparkCount > 0) {
    particles.spawnSparks(zpt.x, zpt.y, zpt.z, pos, {
      color: zombie.type === 'brute' || zombie.type === 'boss' ? 0xc084fc : 0xfbbf24,
      count: cfg.sparkCount,
      speed: cfg.impulseSpeed,
      dir,
      critical: true,
    });
  }
}

/**
 * Emit warm mint Car pulse ring + rising mint sparkles when a Heart refills
 * inside the active Car (ticket #120).
 */
export function emitHeartRefillPulse(particles, terrain, pos, { reducedMotion = false } = {}) {
  if (!particles || !terrain || !pos) return;
  const rpt = terrainSurfacePoint(terrain, pos, 0.9);
  particles.spawnSparkle(rpt.x, rpt.y, rpt.z, pos, 0x38e07b, 10, {
    gravity: -2.2,
    life: 0.55,
    critical: true,
  });
  particles.spawnDecalRing(rpt.x, rpt.y, rpt.z, pos, {
    color: 0x38e07b,
    startRadius: 1.4,
    endRadius: 4.4,
    life: 0.48,
    hdrScale: reducedMotion ? 1.0 : 1.7,
    critical: true,
  });
}

function createRecoilRig(maxKick) {
  return {
    flashTimer: 0,
    flashScale: 1,
    recoilOffset: 0,
    recoilVel: 0,
    maxKick,
  };
}

function kickRecoilRig(rig, gun) {
  const punch = computeGunRecoilPunch(gun);
  rig.flashTimer = MUZZLE_TIME;
  rig.flashScale = 0.85 + punch * 0.35;
  rig.recoilOffset = Math.min(rig.maxKick, rig.recoilOffset + rig.maxKick * 0.34 * punch);
  rig.recoilVel = Math.min(rig.maxKick * 18, rig.recoilVel + rig.maxKick * 11 * punch);
}

function stepRecoilRig(rig, dt) {
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.05, dt) : 0;
  if (rig.flashTimer > 0) {
    rig.flashTimer = Math.max(0, rig.flashTimer - safeDt);
  }
  let rem = safeDt;
  while (rem > 0) {
    const step = Math.min(1 / 60, rem);
    rem -= step;
    if (rig.recoilOffset === 0 && rig.recoilVel === 0) break;
    const acc = -RECOIL_SPRING_K * rig.recoilOffset - RECOIL_SPRING_C * rig.recoilVel;
    rig.recoilVel += acc * step;
    rig.recoilOffset += rig.recoilVel * step;
    if (rig.recoilOffset > rig.maxKick) {
      rig.recoilOffset = rig.maxKick;
      if (rig.recoilVel > 0) rig.recoilVel = 0;
    } else if (rig.recoilOffset < -rig.maxKick * 0.12) {
      rig.recoilOffset = -rig.maxKick * 0.12;
      if (rig.recoilVel < 0) rig.recoilVel = 0;
    }
    if (Math.abs(rig.recoilOffset) < 1e-4 && Math.abs(rig.recoilVel) < 1e-3) {
      rig.recoilOffset = 0;
      rig.recoilVel = 0;
    }
  }
}

function makeMuzzleFlashMesh(radius) {
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffee88).multiplyScalar(1.8),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 6, 6), mat);
  mesh.visible = false;
  return mesh;
}

export function createCombatRenderer({ scene, registerAssetConsumer, getState }) {
  let playerObj = null;
  let playerAnimator = null;
  let blasterPivot = null;
  let muzzleFlash = null;
  let blasterBaseZ = 0;
  let carGunGroup = null;
  let carGunRecoilPivot = null;
  let carMuzzleFlash = null;
  const onFootRig = createRecoilRig(ON_FOOT_MAX_KICK);
  const carRig = createRecoilRig(CAR_GUN_MAX_KICK);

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

  function triggerMuzzleFlash({ driving = false, gun = null } = {}) {
    kickRecoilRig(driving ? carRig : onFootRig, gun);
  }

  function triggerOnFootMuzzleFlash(gun = null) {
    triggerMuzzleFlash({ driving: false, gun });
  }

  function resetCombatVisuals() {
    for (const rig of [onFootRig, carRig]) {
      rig.flashTimer = 0;
      rig.flashScale = 1;
      rig.recoilOffset = 0;
      rig.recoilVel = 0;
    }
    if (muzzleFlash) muzzleFlash.visible = false;
    if (carMuzzleFlash) carMuzzleFlash.visible = false;
    if (blasterPivot) blasterPivot.position.z = blasterBaseZ;
    if (carGunRecoilPivot) carGunRecoilPivot.position.z = 0;
  }

  function getMuzzleState() {
    return {
      onFoot: {
        flashTimer: onFootRig.flashTimer,
        recoilOffset: onFootRig.recoilOffset,
        flashVisible: Boolean(muzzleFlash?.visible),
        flashToneMapped: muzzleFlash ? muzzleFlash.material.toneMapped : null,
      },
      car: {
        flashTimer: carRig.flashTimer,
        recoilOffset: carRig.recoilOffset,
        flashVisible: Boolean(carMuzzleFlash?.visible),
        flashToneMapped: carMuzzleFlash ? carMuzzleFlash.material.toneMapped : null,
      },
    };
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
    if (carGunRecoilPivot) {
      for (let i = carGunRecoilPivot.children.length - 1; i >= 0; i--) {
        const child = carGunRecoilPivot.children[i];
        if (child !== carMuzzleFlash) carGunRecoilPivot.remove(child);
      }
      const carClone = proto.scene.clone(true);
      carClone.scale.setScalar(proto.scale * 1.6);
      repairMaterials(carClone, { category: 'blaster' });
      carGunRecoilPivot.add(carClone);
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
      const isFlashing = (z.hitFlashTimer ?? 0) > 0;
      const desiredKey = isFlashing ? HIT_FLASH_TINT_SENTINEL : z.tint;
      if (_zLastTints[i] !== desiredKey) {
        if (isFlashing) {
          zombieMesh.setColorAt(i, _zColor.setRGB(ZOMBIE_HIT_FLASH_RGB, ZOMBIE_HIT_FLASH_RGB, ZOMBIE_HIT_FLASH_RGB));
        } else {
          zombieMesh.setColorAt(i, _zColor.setHex(z.tint));
        }
        _zLastTints[i] = desiredKey;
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
    const reducedMotion = Boolean(state.settings?.reducedMotion);
    if (playerObj) {
      playerObj.visible = computeOnFootBlinkVisible(state.player, {
        driving: state.driving,
        reducedMotion,
      });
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
      } else if (onFootRig.flashTimer > 0) {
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
    stepRecoilRig(onFootRig, elapsed);
    stepRecoilRig(carRig, elapsed);
    if (muzzleFlash) {
      muzzleFlash.visible = !state.driving && onFootRig.flashTimer > 0;
      const ratio = onFootRig.flashTimer / MUZZLE_TIME;
      muzzleFlash.scale.setScalar((0.55 + ratio * 0.75) * onFootRig.flashScale);
    }
    if (blasterPivot) blasterPivot.position.z = blasterBaseZ - onFootRig.recoilOffset;
    if (carMuzzleFlash) {
      carMuzzleFlash.visible = state.driving && carRig.flashTimer > 0;
      const ratio = carRig.flashTimer / MUZZLE_TIME;
      carMuzzleFlash.scale.setScalar((0.6 + ratio * 0.85) * carRig.flashScale);
    }
    if (carGunRecoilPivot) carGunRecoilPivot.position.z = -carRig.recoilOffset;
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
      muzzleFlash = makeMuzzleFlashMesh(0.15);
      muzzleFlash.position.set(0, 0, 0.45);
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
      carGunRecoilPivot = new THREE.Group();
      const mountedBlaster = gltf.scene.clone(true);
      mountedBlaster.scale.setScalar(scale * 1.6);
      repairMaterials(mountedBlaster, { category: 'blaster' });
      carGunRecoilPivot.add(mountedBlaster);
      carMuzzleFlash = makeMuzzleFlashMesh(0.22);
      carMuzzleFlash.position.set(0, 0.04, 0.62);
      carGunRecoilPivot.add(carMuzzleFlash);
      carGunGroup.add(carGunRecoilPivot);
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
    triggerMuzzleFlash,
    triggerOnFootMuzzleFlash,
    resetCombatVisuals,
    getMuzzleState,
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
