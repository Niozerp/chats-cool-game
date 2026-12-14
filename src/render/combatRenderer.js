// Character, held/Car-mounted blasters, Found Gun pedestals, blaster bolts,
// instanced Zombie swarm, and instanced coins (tickets #4, #18, #32, #49, #51, #83, #114).
// Disjoint from carRenderer.js so #119 and #120 never conflict.
import * as THREE from 'three';
import { CAR_GUN_ASSET, CAR_GUN_HEIGHT, CAR_GUN_NOSE_OFFSET } from '../assets/carModels.js';
import { extractMergedTemplate } from '../assets/modelLoader.js';
import { isBreakableBroken } from '../game/breakables.js';
import { FOUND_GUN_PEDESTAL_ASSET } from '../game/foundGuns.js';
import { CASH_CRATE_ASSETS, EXPLOSIVE_BARREL_ASSET } from '../game/hazards.js';
import { COIN_ASSET, COIN_MAX_COUNT } from '../game/progression.js';
import { MUZZLE_HEIGHT } from '../game/runState.js';
import { GUN_CATALOG, getEquippedGun, getGunById, resolveGunId } from '../game/shop.js';
import {
  greatCircleDistance,
  localFrame,
  moveOnSphere,
  rotateInTangentPlane,
  withinChordDistance,
} from '../game/sphere.js';
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS, terrainSurfacePoint } from '../game/terrain.js';
import {
  ZOMBIE_ASSET,
  ZOMBIE_CAP,
  getActiveBomberFuses,
  getActiveBossTelegraphs,
  getActiveSpitterTelegraphs,
} from '../game/zombies.js';
import { createCharacterAnimator } from './animations.js';
import { cloneMaterialWithHooks, repairMaterials } from './materials.js';
import { orientOnTerrain } from './surfaceMath.js';

const MUZZLE_TIME = 0.075;
const RECOIL_SPRING_K = 260;
const RECOIL_SPRING_C = 28;
const ON_FOOT_MAX_KICK = 0.14;
const CAR_GUN_MAX_KICK = 0.22;
const HIT_FLASH_TINT_SENTINEL = -2;
const BOMBER_FUSE_AMBER_SENTINEL = -3;
const BOMBER_FUSE_CORAL_SENTINEL = -4;
const MAX_EXPLOSIVE_BARRELS = 96;
const MAX_CASH_CRATES_PER_ASSET = 96;
const MAX_SPITTER_TELEGRAPHS = 32;
const MAX_GOO_BLOBS = 32;
const MAX_BOMBER_FUSES = 16;
const MAX_BOSS_TELEGRAPHS = 4;
/** HDR linear RGB multiplier for crisp white Zombie hit-flash over textured GLBs. */
export const ZOMBIE_HIT_FLASH_RGB = 2.4;

function createExplosiveBarrelMaterial() {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext?.('2d');
    if (ctx) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#fbbf24';
      for (let y = -64; y < 128; y += 20) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(64, y + 24);
        ctx.lineTo(64, y + 34);
        ctx.lineTo(0, y + 10);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(0, 0, 64, 8);
      ctx.fillRect(0, 56, 64, 8);
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.42,
        metalness: 0.1,
        emissive: new THREE.Color(0x661a00),
        emissiveIntensity: 0.35,
      });
    }
  }
  return new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    roughness: 0.42,
    metalness: 0.1,
  });
}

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
      color: zombie.type === 'boss' ? 0xfbbf24 : zombie.type === 'brute' ? 0xc084fc : 0xfbbf24,
      count: cfg.sparkCount,
      speed: cfg.impulseSpeed,
      dir,
      critical: true,
    });
  }
  if (zombie.type === 'boss') {
    // Celebratory Boss defeat confetti/gold explosion fanfare.
    particles.spawnSparkle(zpt.x, zpt.y, zpt.z, pos, 0xfbbf24, 14, { gravity: -1.8, life: 0.75, critical: true });
    particles.spawnDecalRing(zpt.x, zpt.y, zpt.z, pos, {
      color: 0xfbbf24,
      startRadius: 1.5,
      endRadius: 8.5,
      life: 0.55,
      hdrScale: 1.8,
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

  // InstancedMesh parts for the entire Zombie swarm (no shadows, per-instance tint).
  let zombieMeshes = [];
  let zombieBaseScale = 1;
  const _zDummy = new THREE.Object3D();
  const _zShambleQ = new THREE.Quaternion();
  const _zShambleEuler = new THREE.Euler();
  const _zColor = new THREE.Color();
  const _zLastTints = new Int32Array(ZOMBIE_CAP).fill(-1);

  // InstancedMesh parts for dropped coins.
  let coinMeshes = [];
  let coinBaseScale = 1;
  const _coinDummy = new THREE.Object3D();
  const _coinSpinQ = new THREE.Quaternion();
  const _coinSpinAxis = new THREE.Vector3(0, 1, 0);

  // Explosive hazard barrels (bright red/amber striped), Cash crates, and telegraphs.
  const hazardVisualsGroup = new THREE.Group();
  scene.add(hazardVisualsGroup);
  let hazardBarrelMeshes = [];
  let hazardBarrelBaseScale = 1;
  const hazardBarrelMat = createExplosiveBarrelMaterial();
  const cashCrateMeshes = new Map();
  const _hazDummy = new THREE.Object3D();

  // Spitter goo arcs + visible 2.2 m ground landing rings and Bomber pulsing fuse rings.
  const gooBlobGeo = new THREE.SphereGeometry(0.34, 10, 8);
  const gooBlobMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xa3e635).multiplyScalar(1.65),
    toneMapped: false,
  });
  const gooBlobMesh = new THREE.InstancedMesh(gooBlobGeo, gooBlobMat, MAX_GOO_BLOBS);
  gooBlobMesh.castShadow = false;
  gooBlobMesh.receiveShadow = false;
  gooBlobMesh.frustumCulled = false;
  gooBlobMesh.count = 0;
  hazardVisualsGroup.add(gooBlobMesh);

  const unitRingGeo = new THREE.RingGeometry(0.82, 1.0, 28);
  unitRingGeo.rotateX(-Math.PI / 2);
  unitRingGeo.translate(0, 0.02, 0);
  const unitFillGeo = new THREE.CircleGeometry(1.0, 28);
  unitFillGeo.rotateX(-Math.PI / 2);

  const spitterRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xa3e635).multiplyScalar(1.5),
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const spitterFillMat = new THREE.MeshBasicMaterial({
    color: 0xa3e635,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const spitterRingMesh = new THREE.InstancedMesh(unitRingGeo, spitterRingMat, MAX_SPITTER_TELEGRAPHS);
  const spitterFillMesh = new THREE.InstancedMesh(unitFillGeo, spitterFillMat, MAX_SPITTER_TELEGRAPHS);

  const bomberRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xff5757).multiplyScalar(1.55),
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const bomberFillMat = new THREE.MeshBasicMaterial({
    color: 0xfb923c,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const bomberFuseRingMesh = new THREE.InstancedMesh(unitRingGeo, bomberRingMat, MAX_BOMBER_FUSES);
  const bomberFuseFillMesh = new THREE.InstancedMesh(unitFillGeo, bomberFillMat, MAX_BOMBER_FUSES);

  const bossRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xfbbf24).multiplyScalar(1.65),
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const bossFillMat = new THREE.MeshBasicMaterial({
    color: 0xff5757,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const bossTelegraphRingMesh = new THREE.InstancedMesh(unitRingGeo, bossRingMat, MAX_BOSS_TELEGRAPHS);
  const bossTelegraphFillMesh = new THREE.InstancedMesh(unitFillGeo, bossFillMat, MAX_BOSS_TELEGRAPHS);

  for (const m of [
    spitterRingMesh,
    spitterFillMesh,
    bomberFuseRingMesh,
    bomberFuseFillMesh,
    bossTelegraphRingMesh,
    bossTelegraphFillMesh,
  ]) {
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    m.count = 0;
    hazardVisualsGroup.add(m);
  }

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

  function repairClonedMaterials(root, opts) {
    const before = new Set();
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      if (Array.isArray(o.material)) {
        for (const m of o.material) before.add(m);
      } else {
        before.add(o.material);
      }
    });
    repairMaterials(root, opts);
    const owned = [];
    const seen = new Set();
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && !before.has(m) && !seen.has(m)) {
          seen.add(m);
          owned.push(m);
        }
      }
    });
    root.userData.ownedMaterials = owned;
  }

  function disposeOwnedMaterials(root) {
    if (!root) return;
    root.traverse((o) => {
      const owned = o.userData?.ownedMaterials;
      if (Array.isArray(owned)) {
        for (const m of owned) m.dispose?.();
        o.userData.ownedMaterials = null;
      }
    });
  }

  function clearFoundGunMeshes() {
    for (const entry of foundGunMeshes.values()) {
      disposeOwnedMaterials(entry.group);
      scene.remove(entry.group);
    }
    foundGunMeshes.clear();
  }

  function refreshFoundGunVisual(entry, spot) {
    if (!entry || !spot) return;
    if (foundGunPedestalProto && !entry.hasPedestal) {
      while (entry.pedestalHolder.children.length > 0) {
        const child = entry.pedestalHolder.children[0];
        disposeOwnedMaterials(child);
        entry.pedestalHolder.remove(child);
      }
      const crateClone = foundGunPedestalProto.scene.clone(true);
      crateClone.scale.setScalar(foundGunPedestalProto.scale * 1.35);
      repairClonedMaterials(crateClone, { category: 'prop' });
      entry.pedestalHolder.add(crateClone);
      entry.hasPedestal = true;
    }
    const gunDef = getGunById(resolveGunId(spot.gunId));
    const proto = gunDef ? blasterPrototypes.get(gunDef.asset) : null;
    if (proto && (entry.gunId !== spot.gunId || entry.blasterHolder.children.length === 0)) {
      while (entry.blasterHolder.children.length > 0) {
        const child = entry.blasterHolder.children[0];
        disposeOwnedMaterials(child);
        entry.blasterHolder.remove(child);
      }
      const blasterClone = proto.scene.clone(true);
      blasterClone.scale.setScalar(proto.scale * 1.8);
      repairClonedMaterials(blasterClone, { category: 'blaster' });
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
        disposeOwnedMaterials(entry.group);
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
        if (child !== muzzleFlash) {
          disposeOwnedMaterials(child);
          blasterPivot.remove(child);
        }
      }
      const heldClone = proto.scene.clone(true);
      repairClonedMaterials(heldClone, { category: 'blaster' });
      blasterPivot.add(heldClone);
      blasterPivot.scale.setScalar(proto.scale);
    }
    if (carGunRecoilPivot) {
      for (let i = carGunRecoilPivot.children.length - 1; i >= 0; i--) {
        const child = carGunRecoilPivot.children[i];
        if (child !== carMuzzleFlash) {
          disposeOwnedMaterials(child);
          carGunRecoilPivot.remove(child);
        }
      }
      const carClone = proto.scene.clone(true);
      carClone.scale.setScalar(proto.scale * 1.6);
      repairClonedMaterials(carClone, { category: 'blaster' });
      carGunRecoilPivot.add(carClone);
    }
  }

  function updateZombieMesh(state, timeSec = 0) {
    if (zombieMeshes.length === 0) return;
    const list = state.zombieSwarm.zombies;
    const count = Math.min(list.length, ZOMBIE_CAP);
    let colorDirty = false;
    const fusePulseHigh = Math.floor(timeSec * 16) % 2 === 0;
    for (let i = 0; i < count; i++) {
      const z = list[i];
      const bob = Math.abs(Math.sin(z.shamblePhase)) * 0.14 * z.scale;
      orientOnTerrain(_zDummy, state.planet.terrain, z.pos, z.forward, bob, false);
      _zShambleEuler.set(0.12, 0, Math.sin(z.shamblePhase) * 0.14);
      _zShambleQ.setFromEuler(_zShambleEuler);
      _zDummy.quaternion.multiply(_zShambleQ);
      const fuseScale = z.type === 'bomber' && z.fuseActive ? (fusePulseHigh ? 1.12 : 0.96) : 1.0;
      _zDummy.scale.setScalar(z.scale * zombieBaseScale * fuseScale);
      _zDummy.updateMatrix();
      for (let p = 0; p < zombieMeshes.length; p++) {
        zombieMeshes[p].setMatrixAt(i, _zDummy.matrix);
      }
      const isFlashing = (z.hitFlashTimer ?? 0) > 0;
      const isFusePulsing = !isFlashing && z.type === 'bomber' && z.fuseActive;
      const desiredKey = isFlashing
        ? HIT_FLASH_TINT_SENTINEL
        : isFusePulsing
          ? (fusePulseHigh ? BOMBER_FUSE_CORAL_SENTINEL : BOMBER_FUSE_AMBER_SENTINEL)
          : z.tint;
      if (_zLastTints[i] !== desiredKey) {
        if (isFlashing) {
          _zColor.setRGB(ZOMBIE_HIT_FLASH_RGB, ZOMBIE_HIT_FLASH_RGB, ZOMBIE_HIT_FLASH_RGB);
        } else if (desiredKey === BOMBER_FUSE_CORAL_SENTINEL) {
          _zColor.setRGB(2.1, 0.35, 0.25);
        } else if (desiredKey === BOMBER_FUSE_AMBER_SENTINEL) {
          _zColor.setRGB(1.9, 1.25, 0.18);
        } else {
          _zColor.setHex(z.tint);
        }
        for (let p = 0; p < zombieMeshes.length; p++) {
          zombieMeshes[p].setColorAt(i, _zColor);
        }
        _zLastTints[i] = desiredKey;
        colorDirty = true;
      }
    }
    for (let p = 0; p < zombieMeshes.length; p++) {
      const zm = zombieMeshes[p];
      zm.count = count;
      zm.instanceMatrix.needsUpdate = true;
      if (colorDirty && zm.instanceColor) zm.instanceColor.needsUpdate = true;
    }
  }

  function updateHazardVisuals(state, timeSec = 0) {
    const terrain = state.planet?.terrain;
    const layout = state.planet?.layout;
    const radius = state.planet?.radius ?? 600;
    const focusPos = state.driving ? state.activeCar?.pos : state.player?.pos;
    if (!terrain || !focusPos) return;

    // 1. Intact explosive hazard barrels (bright red/amber striped).
    if (hazardBarrelMeshes.length > 0) {
      const barrels = layout?.explosiveBarrels ?? [];
      let count = 0;
      for (let i = 0; i < barrels.length && count < MAX_EXPLOSIVE_BARRELS; i++) {
        const b = barrels[i];
        if (isBreakableBroken(state.breakablesState, b.id)) continue;
        if (!withinChordDistance(focusPos, b.pos, CHUNK_DROP_RADIUS, radius)) continue;
        orientOnTerrain(_hazDummy, terrain, b.pos, b.forward, 0, false);
        _hazDummy.scale.setScalar((b.scale ?? 1.35) * hazardBarrelBaseScale);
        _hazDummy.updateMatrix();
        for (let p = 0; p < hazardBarrelMeshes.length; p++) {
          hazardBarrelMeshes[p].setMatrixAt(count, _hazDummy.matrix);
        }
        count++;
      }
      for (let p = 0; p < hazardBarrelMeshes.length; p++) {
        hazardBarrelMeshes[p].count = count;
        hazardBarrelMeshes[p].instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Intact countryside Cash crate clusters.
    if (cashCrateMeshes.size > 0) {
      const clusters = layout?.cashCrateClusters ?? [];
      const counts = new Map();
      for (const asset of cashCrateMeshes.keys()) counts.set(asset, 0);
      for (let c = 0; c < clusters.length; c++) {
        const cluster = clusters[c];
        if (!withinChordDistance(focusPos, cluster.center, CHUNK_DROP_RADIUS + 10, radius)) continue;
        for (let k = 0; k < cluster.crates.length; k++) {
          const crate = cluster.crates[k];
          if (isBreakableBroken(state.breakablesState, crate.id)) continue;
          const entry = cashCrateMeshes.get(crate.asset);
          if (!entry) continue;
          const idx = counts.get(crate.asset) ?? 0;
          if (idx >= MAX_CASH_CRATES_PER_ASSET) continue;
          orientOnTerrain(_hazDummy, terrain, crate.pos, crate.forward, 0, false);
          _hazDummy.scale.setScalar((crate.scale ?? 1.5) * entry.baseScale);
          _hazDummy.updateMatrix();
          for (let p = 0; p < entry.meshes.length; p++) {
            entry.meshes[p].setMatrixAt(idx, _hazDummy.matrix);
          }
          counts.set(crate.asset, idx + 1);
        }
      }
      for (const [asset, entry] of cashCrateMeshes) {
        const cnt = counts.get(asset) ?? 0;
        for (let p = 0; p < entry.meshes.length; p++) {
          entry.meshes[p].count = cnt;
          entry.meshes[p].instanceMatrix.needsUpdate = true;
        }
      }
    }

    // 3. Spitter lobbed goo blobs & visible 2.2 m ground landing rings.
    const gooList = state.zombieSwarm?.gooProjectiles ?? [];
    const gooCount = Math.min(gooList.length, MAX_GOO_BLOBS);
    for (let i = 0; i < gooCount; i++) {
      const g = gooList[i];
      const frame = localFrame(g.pos);
      orientOnTerrain(_hazDummy, terrain, g.pos, frame.forward, g.altitude ?? 1.0, false);
      _hazDummy.scale.setScalar(1);
      _hazDummy.updateMatrix();
      gooBlobMesh.setMatrixAt(i, _hazDummy.matrix);
    }
    gooBlobMesh.count = gooCount;
    gooBlobMesh.instanceMatrix.needsUpdate = true;

    const rings = getActiveSpitterTelegraphs(state.zombieSwarm);
    const ringCount = Math.min(rings.length, MAX_SPITTER_TELEGRAPHS);
    for (let i = 0; i < ringCount; i++) {
      const ring = rings[i];
      const frame = localFrame(ring.pos);
      orientOnTerrain(_hazDummy, terrain, ring.pos, frame.forward, 0.14, false);
      _hazDummy.scale.set(ring.radius, 1, ring.radius);
      _hazDummy.updateMatrix();
      spitterRingMesh.setMatrixAt(i, _hazDummy.matrix);
      const fillR = ring.radius * (0.18 + 0.82 * ring.progress);
      _hazDummy.scale.set(fillR, 1, fillR);
      _hazDummy.updateMatrix();
      spitterFillMesh.setMatrixAt(i, _hazDummy.matrix);
    }
    spitterRingMesh.count = ringCount;
    spitterFillMesh.count = ringCount;
    spitterRingMesh.instanceMatrix.needsUpdate = true;
    spitterFillMesh.instanceMatrix.needsUpdate = true;

    // 4. Bomber On-foot pulsing fuse telegraph rings.
    const fuses = getActiveBomberFuses(state.zombieSwarm);
    const fuseCount = Math.min(fuses.length, MAX_BOMBER_FUSES);
    const pulse = 0.94 + 0.08 * Math.sin(timeSec * 24);
    for (let i = 0; i < fuseCount; i++) {
      const fuse = fuses[i];
      const frame = localFrame(fuse.pos);
      orientOnTerrain(_hazDummy, terrain, fuse.pos, frame.forward, 0.16, false);
      _hazDummy.scale.set(fuse.radius * pulse, 1, fuse.radius * pulse);
      _hazDummy.updateMatrix();
      bomberFuseRingMesh.setMatrixAt(i, _hazDummy.matrix);
      const fillR = fuse.radius * (0.2 + 0.8 * fuse.progress);
      _hazDummy.scale.set(fillR, 1, fillR);
      _hazDummy.updateMatrix();
      bomberFuseFillMesh.setMatrixAt(i, _hazDummy.matrix);
    }
    bomberFuseRingMesh.count = fuseCount;
    bomberFuseFillMesh.count = fuseCount;
    bomberFuseRingMesh.instanceMatrix.needsUpdate = true;
    bomberFuseFillMesh.instanceMatrix.needsUpdate = true;

    // 5. Optional Boss Zombie 1.1 s ground slam & charge telegraph rings.
    const bossRings = getActiveBossTelegraphs(state.zombieSwarm);
    const bossRingCount = Math.min(bossRings.length, MAX_BOSS_TELEGRAPHS);
    for (let i = 0; i < bossRingCount; i++) {
      const ring = bossRings[i];
      const frame = localFrame(ring.pos);
      orientOnTerrain(_hazDummy, terrain, ring.pos, frame.forward, 0.18, false);
      _hazDummy.scale.set(ring.radius, 1, ring.radius);
      _hazDummy.updateMatrix();
      bossTelegraphRingMesh.setMatrixAt(i, _hazDummy.matrix);
      const fillR = ring.radius * (0.16 + 0.84 * ring.progress);
      _hazDummy.scale.set(fillR, 1, fillR);
      _hazDummy.updateMatrix();
      bossTelegraphFillMesh.setMatrixAt(i, _hazDummy.matrix);
    }
    bossTelegraphRingMesh.count = bossRingCount;
    bossTelegraphFillMesh.count = bossRingCount;
    bossTelegraphRingMesh.instanceMatrix.needsUpdate = true;
    bossTelegraphFillMesh.instanceMatrix.needsUpdate = true;
  }

  function updateCoinMesh(state, timeSec = 0) {
    if (coinMeshes.length === 0 || !state.progression) return;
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
      for (let p = 0; p < coinMeshes.length; p++) {
        coinMeshes[p].setMatrixAt(i, _coinDummy.matrix);
      }
    }
    for (let p = 0; p < coinMeshes.length; p++) {
      coinMeshes[p].count = count;
      coinMeshes[p].instanceMatrix.needsUpdate = true;
    }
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
        const carElev = state.activeCar.elevationOffset ?? 0;
        orientOnTerrain(
          carGunGroup,
          state.planet.terrain,
          nosePos,
          localFrame(nosePos, gunDir).forward,
          CAR_GUN_HEIGHT + carElev,
          carElev <= 0.15,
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
      orientOnTerrain(
        mesh,
        state.planet.terrain,
        shot.pos,
        shot.dir,
        MUZZLE_HEIGHT + (shot.elevationOffset ?? 0),
        false,
      );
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
      const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
      const built = [];
      for (const part of parts) {
        const mat = cloneMaterialWithHooks(part.material);
        mat.color.setHex(0xffffff);
        const imesh = new THREE.InstancedMesh(part.geometry, mat, ZOMBIE_CAP);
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
        built.push(imesh);
      }
      zombieMeshes = built;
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
      const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
      const built = [];
      for (const part of parts) {
        const imesh = new THREE.InstancedMesh(part.geometry, part.material, COIN_MAX_COUNT);
        imesh.castShadow = false;
        imesh.receiveShadow = false;
        imesh.frustumCulled = false;
        imesh.count = 0;
        imesh.instanceMatrix.needsUpdate = true;
        scene.add(imesh);
        built.push(imesh);
      }
      coinMeshes = built;
      updateCoinMesh(getState());
    },
    `failed to load ${COIN_ASSET}:`,
  );

  registerAssetConsumer(
    EXPLOSIVE_BARREL_ASSET,
    (gltf, scale) => {
      const cloned = gltf.scene.clone(true);
      const tpl = extractMergedTemplate(cloned, scale);
      if (!tpl) return;
      hazardBarrelBaseScale = tpl.scale;
      const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
      const built = [];
      for (const part of parts) {
        const imesh = new THREE.InstancedMesh(part.geometry, hazardBarrelMat, MAX_EXPLOSIVE_BARRELS);
        imesh.castShadow = false;
        imesh.receiveShadow = true;
        imesh.frustumCulled = false;
        imesh.count = 0;
        imesh.instanceMatrix.needsUpdate = true;
        hazardVisualsGroup.add(imesh);
        built.push(imesh);
      }
      hazardBarrelMeshes = built;
      updateHazardVisuals(getState(), 0);
    },
    `failed to load ${EXPLOSIVE_BARREL_ASSET}:`,
  );

  for (const crateAsset of CASH_CRATE_ASSETS) {
    registerAssetConsumer(
      crateAsset,
      (gltf, scale) => {
        const cloned = gltf.scene.clone(true);
        repairMaterials(cloned, { category: 'prop' });
        const tpl = extractMergedTemplate(cloned, scale);
        if (!tpl) return;
        const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
        const built = [];
        for (const part of parts) {
          const mat = cloneMaterialWithHooks(part.material);
          mat.color?.multiply?.(new THREE.Color(0xffe099));
          const imesh = new THREE.InstancedMesh(part.geometry, mat, MAX_CASH_CRATES_PER_ASSET);
          imesh.castShadow = false;
          imesh.receiveShadow = true;
          imesh.frustumCulled = false;
          imesh.count = 0;
          imesh.instanceMatrix.needsUpdate = true;
          hazardVisualsGroup.add(imesh);
          built.push(imesh);
        }
        cashCrateMeshes.set(crateAsset, { meshes: built, baseScale: tpl.scale });
        updateHazardVisuals(getState(), 0);
      },
      `failed to load ${crateAsset}:`,
    );
  }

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
    updateHazardVisuals,
    updatePlayerAndGunVisuals,
    updateShotMeshes,
    getZombieMeshCount() {
      return zombieMeshes[0] ? zombieMeshes[0].count : 0;
    },
  };
}
