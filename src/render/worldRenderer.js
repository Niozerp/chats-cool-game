// Streamed world feature renderer: Roads, instanced Towns/Farmhouses/Countryside/
// Clutter/Breakables, active Delivery ground zones, and 200 m Beacon (tickets #45, #47, #48, #114).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ALL_TOWN_PROP_ASSETS, extractMergedTemplate } from '../assets/modelLoader.js';
import { isBreakableBroken } from '../game/breakables.js';
import { collectActiveChunkProps, syncChunkPropStream } from '../game/chunkPropStream.js';
import { PICKUP_RADIUS, activeDeliveryTarget } from '../game/delivery.js';
import {
  TOWN_BUILDING_ASSETS,
  TOWN_PAD_RADIUS,
  buildRoadRibbonData,
  buildTownStreetsData,
  distanceToRoadSegment,
} from '../game/planetGenerator.js';
import { greatCircleDistance, localFrame, moveOnSphere } from '../game/sphere.js';
import { CHUNK_DROP_RADIUS, CHUNK_LOAD_RADIUS } from '../game/terrain.js';
import { DROP_OFF_RADIUS } from '../game/yard.js';
import { BEACON_HEIGHT, isBeaconVisibleOverHorizon } from '../ui/navigation.js';
import { createLambertPair, repairMaterials } from './materials.js';
import { filterClutterItems } from './qualityGovernor.js';
import { orientOnTerrain } from './surfaceMath.js';

const BUILDING_ASSET_SET = new Set([
  ...TOWN_BUILDING_ASSETS.houses,
  ...TOWN_BUILDING_ASSETS.farmhouses,
  TOWN_BUILDING_ASSETS.restaurant,
  TOWN_BUILDING_ASSETS.gunShop,
  TOWN_BUILDING_ASSETS.garage,
  TOWN_BUILDING_ASSETS.mechanic,
]);

const ZERO_SCALE_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);

function buildBufferGeometryFromData(data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function createWorldRenderer({
  scene,
  roadMat,
  townPadMat,
  registerAssetConsumer,
  getDuskFactor = () => 0,
}) {
  // Shared geometries & materials for Drop-off rings, Yard gate posts, and Dusk glow props.
  // Never dispose these inside disposeFeatureEntry (shared across all streamed Towns/Farmhouses).
  const dropOffRingGeo = new THREE.RingGeometry(DROP_OFF_RADIUS * 0.72, DROP_OFF_RADIUS, 28);
  dropOffRingGeo.rotateX(-Math.PI / 2);
  dropOffRingGeo.translate(0, 0.01, 0);
  const dropOffRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd23f,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const dropOffFillGeo = new THREE.CircleGeometry(DROP_OFF_RADIUS * 0.72, 28);
  dropOffFillGeo.rotateX(-Math.PI / 2);
  const dropOffFillMat = new THREE.MeshBasicMaterial({
    color: 0x3ddc84,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const gatePostGeo = new THREE.BoxGeometry(0.42, 2.35, 0.42);
  gatePostGeo.translate(0, 1.175, 0);
  const gatePostMat = new THREE.MeshStandardMaterial({
    color: 0xffd23f,
    roughness: 0.65,
    metalness: 0,
  });

  // Dusk emissive lighting props (ZERO real PointLights: toneMapped:false + additive ground pools).
  const streetlightPoleGeo = new THREE.CylinderGeometry(0.09, 0.13, 5.2, 8);
  streetlightPoleGeo.translate(0, 2.6, 0);
  const streetlightPoleMat = new THREE.MeshStandardMaterial({
    color: 0x3b4458,
    roughness: 0.6,
    metalness: 0.15,
  });
  const streetlightBulbGeo = new THREE.SphereGeometry(0.26, 10, 8);
  streetlightBulbGeo.translate(0, 5.15, 0);
  const streetlightBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c2,
    emissive: new THREE.Color(0xffc864),
    emissiveIntensity: 0,
    roughness: 0.3,
    toneMapped: false,
  });
  const streetlightPoolGeo = new THREE.CircleGeometry(3.8, 20);
  streetlightPoolGeo.rotateX(-Math.PI / 2);
  const streetlightPoolMat = new THREE.MeshBasicMaterial({
    color: 0xffd17a,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const awningGeo = new THREE.BoxGeometry(5.2, 0.34, 1.8);
  awningGeo.translate(0, 3.1, 3.6);
  const awningMat = new THREE.MeshStandardMaterial({
    color: 0xff6b4a,
    emissive: new THREE.Color(0xff7d3b),
    emissiveIntensity: 0.25,
    roughness: 0.45,
    toneMapped: false,
  });
  const awningPoolGeo = new THREE.CircleGeometry(4.2, 20);
  awningPoolGeo.rotateX(-Math.PI / 2);
  awningPoolGeo.translate(0, 0.15, 4.4);
  const awningPoolMat = new THREE.MeshBasicMaterial({
    color: 0xff9e5e,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const porchBulbGeo = new THREE.SphereGeometry(0.24, 10, 8);
  porchBulbGeo.translate(0, 2.8, 0);
  const porchBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3c4,
    emissive: new THREE.Color(0xffcf6e),
    emissiveIntensity: 0,
    roughness: 0.3,
    toneMapped: false,
  });
  const porchPoolGeo = new THREE.CircleGeometry(2.8, 20);
  porchPoolGeo.rotateX(-Math.PI / 2);
  porchPoolGeo.translate(0, 0.025, 0);
  const porchPoolMat = new THREE.MeshBasicMaterial({
    color: 0xffd98a,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  // Shop front distinct awnings (1 instanced draw call per Town via instanceColor),
  // HQ flagship marquee, and Story 2/3 vertical landmark shared materials.
  const shopAwningGeo = new THREE.BoxGeometry(5.0, 0.42, 1.5);
  shopAwningGeo.translate(0, 3.25, 3.5);
  const shopAwningMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.3,
    roughness: 0.42,
    toneMapped: false,
  });

  const hqMarqueeGeo = new THREE.BoxGeometry(7.2, 1.35, 0.32);
  let hqMarqueeTex = null;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 96;
    const ctx = cv.getContext?.('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 512, 96);
      ctx.strokeStyle = '#ff6b4a';
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, 504, 88);
      ctx.fillStyle = '#ffd23f';
      ctx.font = 'bold 48px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ORBIT EATS HQ', 256, 50);
      hqMarqueeTex = new THREE.CanvasTexture(cv);
      hqMarqueeTex.colorSpace = THREE.SRGBColorSpace;
    }
  }
  const hqMarqueeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hqMarqueeTex,
    emissive: new THREE.Color(0xffb703),
    emissiveMap: hqMarqueeTex,
    emissiveIntensity: 0.55,
    roughness: 0.35,
    toneMapped: false,
  });

  const expresswayDeckMat = new THREE.MeshStandardMaterial({
    color: 0x3a404f,
    roughness: 0.88,
    metalness: 0.08,
  });
  const expresswayRailMat = new THREE.MeshStandardMaterial({
    color: 0x525c70,
    roughness: 0.55,
    metalness: 0.35,
  });
  const expresswayStripeMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: new THREE.Color(0xffb703),
    emissiveIntensity: 0.35,
    roughness: 0.35,
    toneMapped: false,
  });
  const rooftopRingGeo = new THREE.TorusGeometry(1.85, 0.12, 10, 32);
  rooftopRingGeo.rotateX(Math.PI / 2);
  const rooftopRingMat = new THREE.MeshStandardMaterial({
    color: 0x3ef0d0,
    emissive: new THREE.Color(0x22e8c6),
    emissiveIntensity: 1.0,
    roughness: 0.3,
    toneMapped: false,
  });

  const SHARED_GEOS = new Set([
    dropOffRingGeo,
    dropOffFillGeo,
    gatePostGeo,
    streetlightPoleGeo,
    streetlightBulbGeo,
    streetlightPoolGeo,
    awningGeo,
    awningPoolGeo,
    porchBulbGeo,
    porchPoolGeo,
    shopAwningGeo,
    hqMarqueeGeo,
    rooftopRingGeo,
  ]);

  const worldFeaturesGroup = new THREE.Group();
  scene.add(worldFeaturesGroup);
  const streamedRoads = new Map();
  const streamedTowns = new Map();
  const streamedFarmhouses = new Map();
  const streamedVerticalLandmarks = new Map();
  const spinningSigns = new Map();
  const activeCountrysideIds = new Set();
  const activeBiomeLandmarkIds = new Set();
  let streamedCountrysideEntry = null;
  let streamedChunkClutterEntry = null;
  let streamedBreakablesEntry = null;
  const breakableInstanceSlots = new Map();
  const townPropTemplates = new Map();
  let townTemplatesLoaded = 0;
  let townTemplatesDirty = false;
  let lambertStatic = false;
  let clutterDensity = 1;

  function activeRoadMat() {
    return lambertStatic && roadMat.userData?.lambertMat ? roadMat.userData.lambertMat : roadMat;
  }

  function activeTownPadMat() {
    return lambertStatic && townPadMat.userData?.lambertMat
      ? townPadMat.userData.lambertMat
      : townPadMat;
  }

  function setQualityProfile(profile) {
    const nextLambert = Boolean(profile?.lambertStatic);
    const nextClutter = Number.isFinite(profile?.clutterDensity) ? profile.clutterDensity : 1;
    if (nextLambert !== lambertStatic) {
      lambertStatic = nextLambert;
      const nextRoadMat = activeRoadMat();
      for (const mesh of streamedRoads.values()) {
        mesh.material = nextRoadMat;
      }
      townTemplatesDirty = true;
    }
    if (nextClutter !== clutterDensity) {
      clutterDensity = nextClutter;
      townTemplatesDirty = true;
    }
  }

  // Active Delivery ground zone markers & 200 m horizon Beacon.
  const pickupRingGeo = new THREE.RingGeometry(PICKUP_RADIUS * 0.82, PICKUP_RADIUS, 36);
  pickupRingGeo.rotateX(-Math.PI / 2);
  const pickupRingMat = new THREE.MeshBasicMaterial({
    color: 0xffb703,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const pickupFillGeo = new THREE.CircleGeometry(PICKUP_RADIUS * 0.82, 36);
  pickupFillGeo.rotateX(-Math.PI / 2);
  const pickupFillMat = new THREE.MeshBasicMaterial({
    color: 0xfb8500,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const pickupZoneGroup = new THREE.Group();
  pickupZoneGroup.add(
    new THREE.Mesh(pickupRingGeo, pickupRingMat),
    new THREE.Mesh(pickupFillGeo, pickupFillMat),
  );
  pickupZoneGroup.visible = false;
  scene.add(pickupZoneGroup);

  const activeDropOffBaseColor = new THREE.Color(0x38e07b);
  const activeDropOffGeo = new THREE.RingGeometry(DROP_OFF_RADIUS * 1.05, DROP_OFF_RADIUS * 1.38, 32);
  activeDropOffGeo.rotateX(-Math.PI / 2);
  const activeDropOffMat = new THREE.MeshBasicMaterial({
    color: 0x38e07b,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
  const activeDropOffPulseGeo = new THREE.RingGeometry(DROP_OFF_RADIUS * 1.15, DROP_OFF_RADIUS * 1.48, 32);
  activeDropOffPulseGeo.rotateX(-Math.PI / 2);
  const activeDropOffPulseMat = new THREE.MeshBasicMaterial({
    color: 0x5bffb4,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
  const activeDropOffMesh = new THREE.Group();
  activeDropOffMesh.add(new THREE.Mesh(activeDropOffGeo, activeDropOffMat));
  const activeDropOffPulseRing = new THREE.Mesh(activeDropOffPulseGeo, activeDropOffPulseMat);
  activeDropOffPulseRing.position.y = 0.03;
  activeDropOffMesh.add(activeDropOffPulseRing);
  activeDropOffMesh.visible = false;
  scene.add(activeDropOffMesh);

  const beaconOuterGeo = new THREE.CylinderGeometry(2.2, 4.2, BEACON_HEIGHT, 16, 1, true);
  beaconOuterGeo.translate(0, BEACON_HEIGHT / 2, 0);
  const beaconOuterMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const beaconCoreGeo = new THREE.CylinderGeometry(0.8, 1.5, BEACON_HEIGHT, 12, 1, true);
  beaconCoreGeo.translate(0, BEACON_HEIGHT / 2, 0);
  const beaconCoreMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const beaconGroup = new THREE.Group();
  const beaconOuterMesh = new THREE.Mesh(beaconOuterGeo, beaconOuterMat);
  beaconGroup.add(beaconOuterMesh);
  beaconGroup.add(new THREE.Mesh(beaconCoreGeo, beaconCoreMat));
  beaconGroup.visible = false;
  scene.add(beaconGroup);

  for (const name of ALL_TOWN_PROP_ASSETS) {
    registerAssetConsumer(
      name,
      (gltf, scale) => {
        const cloned = gltf.scene.clone(true);
        const category = BUILDING_ASSET_SET.has(name) ? 'building' : 'prop';
        repairMaterials(cloned, { category });
        const tpl = extractMergedTemplate(cloned, scale);
        if (!tpl) return;
        townPropTemplates.set(name, tpl);
        townTemplatesLoaded++;
        townTemplatesDirty = true;
      },
      `failed to load ${name}:`,
    );
  }

  function disposeFeatureEntry(entry) {
    worldFeaturesGroup.remove(entry.group);
    entry.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isMesh && o.geometry && !o.userData?.sharedGeometry && !SHARED_GEOS.has(o.geometry)) {
        o.geometry.dispose();
      }
    });
  }

  function clearWorldFeatures(state) {
    for (const mesh of streamedRoads.values()) {
      worldFeaturesGroup.remove(mesh);
      mesh.geometry.dispose();
    }
    streamedRoads.clear();
    for (const entry of streamedTowns.values()) disposeFeatureEntry(entry);
    streamedTowns.clear();
    spinningSigns.clear();
    for (const entry of streamedFarmhouses.values()) disposeFeatureEntry(entry);
    streamedFarmhouses.clear();
    for (const entry of streamedVerticalLandmarks.values()) disposeFeatureEntry(entry);
    streamedVerticalLandmarks.clear();
    if (streamedCountrysideEntry) {
      disposeFeatureEntry(streamedCountrysideEntry);
      streamedCountrysideEntry = null;
    }
    if (streamedChunkClutterEntry) {
      disposeFeatureEntry(streamedChunkClutterEntry);
      streamedChunkClutterEntry = null;
    }
    if (streamedBreakablesEntry) {
      disposeFeatureEntry(streamedBreakablesEntry);
      streamedBreakablesEntry = null;
    }
    breakableInstanceSlots.clear();
    activeCountrysideIds.clear();
    activeBiomeLandmarkIds.clear();
    if (state) {
      state.activeChunkBreakables = [];
      state.activeRoadBreakables = [];
    }
  }

  function hideBreakableProp(propId) {
    const slots = breakableInstanceSlots.get(propId);
    if (!slots) return;
    for (let i = 0; i < slots.length; i++) {
      const { mesh, index } = slots[i];
      mesh.setMatrixAt(index, ZERO_SCALE_MATRIX);
      mesh.instanceMatrix.needsUpdate = true;
    }
    breakableInstanceSlots.delete(propId);
  }

  function addInstancedPropsToGroup(
    terrain,
    group,
    propItems,
    slotMap = null,
    { castShadow = true } = {},
  ) {
    const byAsset = new Map();
    for (const p of propItems) {
      let list = byAsset.get(p.asset);
      if (!list) {
        list = [];
        byAsset.set(p.asset, list);
      }
      list.push(p);
    }

    const dummy = new THREE.Object3D();
    let instancedCount = 0;
    for (const [assetName, items] of byAsset) {
      const tpl = townPropTemplates.get(assetName);
      if (!tpl) continue;
      const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
      const matrices = new Array(items.length);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        orientOnTerrain(dummy, terrain, item.pos, item.forward, item.yOffset ?? 0, false);
        dummy.scale.setScalar(tpl.scale * (item.scale ?? 1));
        dummy.updateMatrix();
        matrices[i] = dummy.matrix.clone();
      }
      for (const part of parts) {
        const mat = lambertStatic ? createLambertPair(part.material) : part.material;
        const imesh = new THREE.InstancedMesh(part.geometry, mat, items.length);
        imesh.castShadow = castShadow;
        imesh.receiveShadow = true;
        for (let i = 0; i < matrices.length; i++) {
          imesh.setMatrixAt(i, matrices[i]);
          if (slotMap && items[i].id) {
            let slots = slotMap.get(items[i].id);
            if (!slots) {
              slots = [];
              slotMap.set(items[i].id, slots);
            }
            slots.push({ mesh: imesh, index: i });
          }
        }
        imesh.instanceMatrix.needsUpdate = true;
        imesh.computeBoundingSphere();
        group.add(imesh);
        instancedCount++;
      }
    }
    return instancedCount;
  }

  function addDropOffMarkersToGroup(terrain, group, customers) {
    if (!customers || customers.length === 0) return 0;
    const dummy = new THREE.Object3D();
    const ringMesh = new THREE.InstancedMesh(dropOffRingGeo, dropOffRingMat, customers.length);
    const fillMesh = new THREE.InstancedMesh(dropOffFillGeo, dropOffFillMat, customers.length);
    const porchBulbMesh = new THREE.InstancedMesh(porchBulbGeo, porchBulbMat, customers.length);
    const porchPoolMesh = new THREE.InstancedMesh(porchPoolGeo, porchPoolMat, customers.length);
    const postCount = customers.reduce((sum, c) => sum + (c.gatePosts?.length ?? 0), 0);
    const postMesh =
      postCount > 0 ? new THREE.InstancedMesh(gatePostGeo, gatePostMat, postCount) : null;
    for (const m of [ringMesh, fillMesh, porchBulbMesh, porchPoolMesh]) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    porchPoolMesh.renderOrder = 1;
    if (postMesh) {
      postMesh.castShadow = true;
      postMesh.receiveShadow = true;
    }
    let postIdx = 0;
    for (let i = 0; i < customers.length; i++) {
      const c = customers[i];
      orientOnTerrain(dummy, terrain, c.doorPos, c.forward, 0.16, false);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      ringMesh.setMatrixAt(i, dummy.matrix);
      fillMesh.setMatrixAt(i, dummy.matrix);
      porchBulbMesh.setMatrixAt(i, dummy.matrix);
      porchPoolMesh.setMatrixAt(i, dummy.matrix);
      if (postMesh && c.gatePosts) {
        for (const gp of c.gatePosts) {
          orientOnTerrain(dummy, terrain, gp.pos, gp.forward, 0, false);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          postMesh.setMatrixAt(postIdx++, dummy.matrix);
        }
      }
    }
    for (const m of [ringMesh, fillMesh, porchBulbMesh, porchPoolMesh]) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      group.add(m);
    }
    if (postMesh) {
      postMesh.instanceMatrix.needsUpdate = true;
      postMesh.computeBoundingSphere();
      group.add(postMesh);
      return 5;
    }
    return 4;
  }

  const STREETLIGHT_OFFSETS = [
    [-7.2, 28], [7.2, 28], [-7.2, -28], [7.2, -28],
    [-7.2, 58], [7.2, 58], [-7.2, -58], [7.2, -58],
    [28, -7.2], [28, 7.2], [-28, -7.2], [-28, 7.2],
    [58, -7.2], [58, 7.2], [-58, -7.2], [-58, 7.2],
  ];

  function addTownDuskLightsToGroup(terrain, group, town) {
    const radius = terrain.radius;
    const frame = localFrame(town.center, town.forward);
    const dummy = new THREE.Object3D();
    const n = STREETLIGHT_OFFSETS.length;
    const poleMat = lambertStatic ? createLambertPair(streetlightPoleMat) : streetlightPoleMat;
    const poleMesh = new THREE.InstancedMesh(streetlightPoleGeo, poleMat, n);
    const bulbMesh = new THREE.InstancedMesh(streetlightBulbGeo, streetlightBulbMat, n);
    const poolMesh = new THREE.InstancedMesh(streetlightPoolGeo, streetlightPoolMat, n);
    poleMesh.castShadow = false;
    poleMesh.receiveShadow = true;
    bulbMesh.castShadow = false;
    bulbMesh.receiveShadow = false;
    poolMesh.castShadow = false;
    poolMesh.receiveShadow = false;
    poolMesh.renderOrder = 1;

    for (let i = 0; i < n; i++) {
      const [ox, oz] = STREETLIGHT_OFFSETS[i];
      const disp = {
        x: frame.right.x * ox + frame.forward.x * oz,
        y: frame.right.y * ox + frame.forward.y * oz,
        z: frame.right.z * ox + frame.forward.z * oz,
      };
      const pos = moveOnSphere(town.center, disp, radius);
      orientOnTerrain(dummy, terrain, pos, frame.forward, 0, false);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poleMesh.setMatrixAt(i, dummy.matrix);
      bulbMesh.setMatrixAt(i, dummy.matrix);
      orientOnTerrain(dummy, terrain, pos, frame.forward, 0.14, false);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poolMesh.setMatrixAt(i, dummy.matrix);
    }
    for (const m of [poleMesh, bulbMesh, poolMesh]) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      group.add(m);
    }

    let added = 3;
    if (town.restaurant?.pos && town.restaurant?.forward) {
      const awningMesh = new THREE.Mesh(awningGeo, awningMat);
      orientOnTerrain(awningMesh, terrain, town.restaurant.pos, town.restaurant.forward, 0, false);
      awningMesh.castShadow = false;
      awningMesh.receiveShadow = false;
      group.add(awningMesh);
      const apronPool = new THREE.Mesh(awningPoolGeo, awningPoolMat);
      orientOnTerrain(apronPool, terrain, town.restaurant.pos, town.restaurant.forward, 0, false);
      apronPool.renderOrder = 1;
      group.add(apronPool);
      added += 2;
    }
    return added;
  }

  function buildTownInstancedEntry(terrain, town) {
    const group = new THREE.Group();
    const streetsData = buildTownStreetsData(terrain, town);
    const streetsMesh = new THREE.Mesh(buildBufferGeometryFromData(streetsData), activeTownPadMat());
    streetsMesh.receiveShadow = true;
    streetsMesh.castShadow = false;
    group.add(streetsMesh);

    const solidTownProps = [town.restaurant, ...town.shops, ...town.houses, ...town.trees];
    for (const c of town.customers ?? []) {
      solidTownProps.push(...c.fences, ...c.paths, c.customer);
    }
    const clutterTownProps = [];
    for (const p of town.props ?? []) {
      if (p.solid) solidTownProps.push(p);
      else clutterTownProps.push(p);
    }
    const keptTownClutter = filterClutterItems(clutterTownProps, clutterDensity);
    let instancedCount = addInstancedPropsToGroup(terrain, group, solidTownProps, null, {
      castShadow: true,
    });
    if (keptTownClutter.length > 0) {
      instancedCount += addInstancedPropsToGroup(terrain, group, keptTownClutter, null, {
        castShadow: false,
      });
    }
    instancedCount += addDropOffMarkersToGroup(terrain, group, town.customers);
    instancedCount += addTownDuskLightsToGroup(terrain, group, town);
    instancedCount += addTownSignageAndShopFronts(terrain, group, town);
    worldFeaturesGroup.add(group);
    return { group, instancedCount };
  }

  function measureTemplateMaxDim(tpl) {
    const parts = tpl.parts ?? [{ geometry: tpl.geometry }];
    const box = new THREE.Box3();
    for (const part of parts) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      if (part.geometry.boundingBox) box.union(part.geometry.boundingBox);
    }
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const maxD = Math.max(sz.x, sz.y, sz.z) * tpl.scale;
    return maxD > 1e-4 ? maxD : 1;
  }

  function addTownSignageAndShopFronts(terrain, group, town) {
    let added = 0;
    const rest = town.restaurant;
    if (rest?.rooftopSign?.asset) {
      const tpl = townPropTemplates.get(rest.rooftopSign.asset);
      if (tpl) {
        const pivot = new THREE.Group();
        orientOnTerrain(
          pivot,
          terrain,
          rest.pos,
          rest.forward,
          rest.rooftopSign.heightOffset ?? 10.2,
          false,
        );
        const spinNode = new THREE.Group();
        spinNode.rotation.x = rest.rooftopSign.tiltX ?? 0.32;
        const maxDim = measureTemplateMaxDim(tpl);
        const normScale = ((rest.rooftopSign.targetMaxDim ?? 3.4) / maxDim) * tpl.scale;
        spinNode.scale.setScalar(normScale);
        const parts = tpl.parts ?? [{ geometry: tpl.geometry, material: tpl.material }];
        for (const part of parts) {
          const m = new THREE.Mesh(part.geometry, part.material);
          m.userData.sharedGeometry = true;
          m.castShadow = false;
          m.receiveShadow = false;
          spinNode.add(m);
          added++;
        }
        pivot.add(spinNode);
        group.add(pivot);
        spinningSigns.set(town.id, {
          node: spinNode,
          speed: rest.rooftopSign.spinSpeed ?? 0.75,
        });
      }
    }

    // Orbit Eats HQ flagship marquee signboard above HQ Restaurant awning.
    if (rest?.marquee?.isHQ && rest.pos && rest.forward) {
      const marquee = new THREE.Mesh(hqMarqueeGeo, hqMarqueeMat);
      orientOnTerrain(marquee, terrain, rest.pos, rest.forward, 4.9, false);
      marquee.translateZ(3.8);
      marquee.castShadow = false;
      marquee.receiveShadow = false;
      group.add(marquee);
      added++;
    }

    // Distinct Gun/Garage/Mechanic Shop fronts (1 colored InstancedMesh awning + rooftop icon props).
    const shopList = (town.shops ?? []).filter((s) => s.shopFront && s.pos && s.forward);
    const shopIconProps = [];
    if (shopList.length > 0) {
      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      const awningInst = new THREE.InstancedMesh(shopAwningGeo, shopAwningMat, shopList.length);
      awningInst.castShadow = false;
      awningInst.receiveShadow = false;
      for (let i = 0; i < shopList.length; i++) {
        const shop = shopList[i];
        const front = shop.shopFront;
        orientOnTerrain(dummy, terrain, shop.pos, shop.forward, 0, false);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        awningInst.setMatrixAt(i, dummy.matrix);
        tint.setHex(front.accentColor ?? 0xff6b4a);
        awningInst.setColorAt(i, tint);
        if (front.signAsset) {
          shopIconProps.push({
            asset: front.signAsset,
            pos: shop.pos,
            forward: shop.forward,
            yOffset: 7.4,
            scale: front.style === 'gun-shop' ? 1.8 : 0.35,
          });
        }
      }
      awningInst.instanceMatrix.needsUpdate = true;
      if (awningInst.instanceColor) awningInst.instanceColor.needsUpdate = true;
      awningInst.computeBoundingSphere();
      group.add(awningInst);
      added++;
    }
    if (shopIconProps.length > 0) {
      added += addInstancedPropsToGroup(terrain, group, shopIconProps, null, { castShadow: false });
    }
    return added;
  }

  function buildBoxGeo(w, h, d, tx, ty, tz, rx = 0, rz = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) g.rotateX(rx);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(tx, ty, tz);
    return g;
  }

  function buildVerticalLandmarkEntry(terrain, vl) {
    const group = new THREE.Group();
    const structGroup = new THREE.Group();
    orientOnTerrain(structGroup, terrain, vl.center, vl.forward, 0, false);

    const deckY = vl.deck.heightOffset;
    const deckW = vl.deck.width;
    const deckLen = vl.deck.length;
    const ramp = vl.ramp;
    const sky = vl.skyRamp;
    const roof = vl.rooftopPad;

    // Note: setSurfaceQuaternion maps local +X to -frame.right, whereas physics
    // (verticalSurface.js) and planetGenerator.js use +frame.right. Negate all
    // physics X coordinates (and flip ramp Z-rotation) so visuals align with physics.
    const deckGeos = [
      buildBoxGeo(deckLen, 0.55, deckW, 0, deckY - 0.28, 0),
      // Offset merge landing slightly below main deck top to avoid coplanar z-fighting.
      buildBoxGeo(ramp.mergeMaxX - ramp.mergeMinX, 0.45, ramp.width, -(ramp.mergeMinX + ramp.mergeMaxX) * 0.5, deckY - 0.25, ramp.z),
    ];
    const rampRun = Math.max(0.1, ramp.startX - ramp.endX);
    const rampRise = ramp.endHeight - ramp.startHeight;
    const rampLen = Math.hypot(rampRun, rampRise);
    const rampAngle = Math.atan2(rampRise, rampRun);
    // Extend ramp base along its slope into the curved 600 m sphere so entrance never floats.
    const rampCurvatureExtend = 1.8;
    const visualRampLen = rampLen + rampCurvatureExtend;
    const rampMidX = -((ramp.startX + ramp.endX) * 0.5) - 0.5 * rampCurvatureExtend * Math.cos(rampAngle);
    const rampMidY = rampRise * 0.5 - 0.5 * rampCurvatureExtend * Math.sin(rampAngle);
    deckGeos.push(buildBoxGeo(visualRampLen, 0.42, ramp.width, rampMidX, rampMidY - 0.18, ramp.z, 0, rampAngle));

    const skyRun = Math.max(0.1, sky.endZ - sky.startZ);
    const skyRise = sky.endHeight - sky.startHeight;
    const skyLen = Math.hypot(skyRun, skyRise);
    const skyAngle = Math.atan2(skyRise, skyRun);
    deckGeos.push(
      buildBoxGeo(sky.width, 0.36, skyLen, -sky.x, sky.startHeight + skyRise * 0.5 - 0.12, (sky.startZ + sky.endZ) * 0.5, -skyAngle, 0),
    );

    const railGeos = [
      buildBoxGeo(deckLen, 0.65, 0.24, 0, deckY + 0.32, -(deckW * 0.5 - 0.14)),
    ];
    const southSegs = [
      [-deckLen * 0.5, sky.x - sky.width * 0.5],
      [sky.x + sky.width * 0.5, ramp.mergeMinX],
      [ramp.mergeMaxX, deckLen * 0.5],
    ];
    const stripeGeos = [
      buildBoxGeo(deckLen, 0.1, 0.08, 0, deckY + 0.52, -(deckW * 0.5 + 0.02)),
    ];
    for (const [x0, x1] of southSegs) {
      const sw = x1 - x0;
      if (sw <= 0.2) continue;
      const scx = -((x0 + x1) * 0.5);
      railGeos.push(buildBoxGeo(sw, 0.65, 0.24, scx, deckY + 0.32, deckW * 0.5 - 0.14));
      stripeGeos.push(buildBoxGeo(sw, 0.1, 0.08, scx, deckY + 0.52, deckW * 0.5 + 0.02));
    }
    for (let dx = -deckLen * 0.44; dx <= deckLen * 0.44; dx += 3.6) {
      stripeGeos.push(buildBoxGeo(1.7, 0.03, 0.18, dx, deckY + 0.02, 0));
    }
    for (const side of [-1, 1]) {
      stripeGeos.push(
        buildBoxGeo(visualRampLen, 0.12, 0.14, rampMidX, rampMidY + 0.12, ramp.z + side * (ramp.width * 0.48), 0, rampAngle),
      );
    }

    const mergedDeck = mergeGeometries(deckGeos, false);
    for (const g of deckGeos) g.dispose();
    const mergedRails = mergeGeometries(railGeos, false);
    for (const g of railGeos) g.dispose();
    const mergedStripes = mergeGeometries(stripeGeos, false);
    for (const g of stripeGeos) g.dispose();

    let instancedCount = 0;
    if (mergedDeck) {
      const dm = new THREE.Mesh(mergedDeck, lambertStatic ? createLambertPair(expresswayDeckMat) : expresswayDeckMat);
      dm.castShadow = true;
      dm.receiveShadow = true;
      structGroup.add(dm);
      instancedCount++;
    }
    if (mergedRails) {
      const rm = new THREE.Mesh(mergedRails, lambertStatic ? createLambertPair(expresswayRailMat) : expresswayRailMat);
      rm.castShadow = true;
      rm.receiveShadow = true;
      structGroup.add(rm);
      instancedCount++;
    }
    if (mergedStripes) {
      const sm = new THREE.Mesh(mergedStripes, expresswayStripeMat);
      sm.castShadow = false;
      sm.receiveShadow = false;
      structGroup.add(sm);
      instancedCount++;
    }
    if (roof) {
      const ringMesh = new THREE.Mesh(rooftopRingGeo, rooftopRingMat);
      ringMesh.position.set(-roof.localX, roof.heightOffset + 0.12, roof.localZ);
      ringMesh.castShadow = false;
      ringMesh.receiveShadow = false;
      structGroup.add(ringMesh);
      instancedCount++;
    }
    group.add(structGroup);

    worldFeaturesGroup.add(group);
    return { group, instancedCount };
  }

  function buildFarmhouseInstancedEntry(terrain, farm) {
    const group = new THREE.Group();
    const solidFarmProps = [
      farm.house,
      ...farm.fences,
      ...farm.paths,
      ...(farm.trees ?? []),
      farm.customer,
    ];
    const clutterFarmProps = [];
    for (const p of farm.props ?? []) {
      if (p.solid) solidFarmProps.push(p);
      else clutterFarmProps.push(p);
    }
    const keptFarmClutter = filterClutterItems(clutterFarmProps, clutterDensity);
    let instancedCount = addInstancedPropsToGroup(terrain, group, solidFarmProps, null, {
      castShadow: true,
    });
    if (keptFarmClutter.length > 0) {
      instancedCount += addInstancedPropsToGroup(terrain, group, keptFarmClutter, null, {
        castShadow: false,
      });
    }
    instancedCount += addDropOffMarkersToGroup(terrain, group, [farm]);
    worldFeaturesGroup.add(group);
    return { group, instancedCount };
  }

  function syncWorldFeatures(state, focusPos, activeChunkIds) {
    const { planet, chunkPropStream, breakablesState } = state;
    if (!planet.layout) return;
    let forceBatchRebuild = false;
    if (townTemplatesDirty) {
      for (const entry of streamedTowns.values()) disposeFeatureEntry(entry);
      streamedTowns.clear();
      spinningSigns.clear();
      for (const entry of streamedFarmhouses.values()) disposeFeatureEntry(entry);
      streamedFarmhouses.clear();
      for (const entry of streamedVerticalLandmarks.values()) disposeFeatureEntry(entry);
      streamedVerticalLandmarks.clear();
      if (streamedCountrysideEntry) {
        disposeFeatureEntry(streamedCountrysideEntry);
        streamedCountrysideEntry = null;
      }
      if (streamedChunkClutterEntry) {
        disposeFeatureEntry(streamedChunkClutterEntry);
        streamedChunkClutterEntry = null;
      }
      if (streamedBreakablesEntry) {
        disposeFeatureEntry(streamedBreakablesEntry);
        streamedBreakablesEntry = null;
      }
      breakableInstanceSlots.clear();
      activeCountrysideIds.clear();
      activeBiomeLandmarkIds.clear();
      townTemplatesDirty = false;
      forceBatchRebuild = true;
    }

    const townLoad = CHUNK_LOAD_RADIUS + TOWN_PAD_RADIUS;
    const townDrop = CHUNK_DROP_RADIUS + TOWN_PAD_RADIUS;
    for (const town of planet.layout.towns) {
      const dist = greatCircleDistance(focusPos, town.center, planet.radius);
      const existing = streamedTowns.get(town.id);
      if (!existing && dist <= townLoad) {
        if (townTemplatesLoaded > 0) {
          streamedTowns.set(town.id, buildTownInstancedEntry(planet.terrain, town));
        }
      } else if (existing && dist > townDrop) {
        disposeFeatureEntry(existing);
        streamedTowns.delete(town.id);
        spinningSigns.delete(town.id);
      }
    }

    let verticalChanged = false;
    const vlLoad = CHUNK_LOAD_RADIUS + 48;
    const vlDrop = CHUNK_DROP_RADIUS + 48;
    for (const vl of planet.layout.verticalLandmarks ?? []) {
      const dist = greatCircleDistance(focusPos, vl.center, planet.radius);
      const existing = streamedVerticalLandmarks.get(vl.id);
      if (!existing && dist <= vlLoad) {
        if (townTemplatesLoaded > 0) {
          streamedVerticalLandmarks.set(vl.id, buildVerticalLandmarkEntry(planet.terrain, vl));
          verticalChanged = true;
        }
      } else if (existing && dist > vlDrop) {
        disposeFeatureEntry(existing);
        streamedVerticalLandmarks.delete(vl.id);
        verticalChanged = true;
      }
    }

    const farmLoad = CHUNK_LOAD_RADIUS + 40;
    const farmDrop = CHUNK_DROP_RADIUS + 40;
    for (const farm of planet.layout.farmhouses ?? []) {
      const dist = greatCircleDistance(focusPos, farm.center, planet.radius);
      const existing = streamedFarmhouses.get(farm.id);
      if (!existing && dist <= farmLoad) {
        if (townTemplatesLoaded > 0) {
          streamedFarmhouses.set(farm.id, buildFarmhouseInstancedEntry(planet.terrain, farm));
        }
      } else if (existing && dist > farmDrop) {
        disposeFeatureEntry(existing);
        streamedFarmhouses.delete(farm.id);
      }
    }

    let roadsChanged = false;
    for (const road of planet.layout.roads) {
      const dist = distanceToRoadSegment(focusPos, road.startPos, road.endPos, planet.radius);
      const existing = streamedRoads.get(road.id);
      if (!existing && dist <= CHUNK_LOAD_RADIUS) {
        const data = buildRoadRibbonData(planet.terrain, road);
        const mesh = new THREE.Mesh(buildBufferGeometryFromData(data), activeRoadMat());
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        worldFeaturesGroup.add(mesh);
        streamedRoads.set(road.id, mesh);
        roadsChanged = true;
      } else if (existing && dist > CHUNK_DROP_RADIUS) {
        worldFeaturesGroup.remove(existing);
        existing.geometry.dispose();
        streamedRoads.delete(road.id);
        roadsChanged = true;
      }
    }

    const chunkSync = chunkPropStream
      ? syncChunkPropStream(chunkPropStream, activeChunkIds)
      : { changed: false };
    const countrysideLandmarks = planet.layout.countrysideLandmarks ?? [];
    let landmarksChanged = false;
    for (const cluster of countrysideLandmarks) {
      const dist = greatCircleDistance(focusPos, cluster.center, planet.radius);
      const isActive = activeCountrysideIds.has(cluster.id);
      if (!isActive && dist <= CHUNK_LOAD_RADIUS + cluster.radius) {
        activeCountrysideIds.add(cluster.id);
        landmarksChanged = true;
      } else if (isActive && dist > CHUNK_DROP_RADIUS + cluster.radius) {
        activeCountrysideIds.delete(cluster.id);
        landmarksChanged = true;
      }
    }

    const biomeLandmarks = planet.layout.biomeLandmarks ?? [];
    for (const bl of biomeLandmarks) {
      const dist = greatCircleDistance(focusPos, bl.center, planet.radius);
      const isActive = activeBiomeLandmarkIds.has(bl.id);
      if (!isActive && dist <= CHUNK_LOAD_RADIUS + (bl.exclusionRadius ?? 18)) {
        activeBiomeLandmarkIds.add(bl.id);
        landmarksChanged = true;
      } else if (isActive && dist > CHUNK_DROP_RADIUS + (bl.exclusionRadius ?? 18)) {
        activeBiomeLandmarkIds.delete(bl.id);
        landmarksChanged = true;
      }
    }

    const hasAnyActive =
      activeCountrysideIds.size > 0 ||
      activeBiomeLandmarkIds.size > 0 ||
      streamedVerticalLandmarks.size > 0 ||
      activeChunkIds.size > 0 ||
      streamedRoads.size > 0;
    const needsBatchRebuild =
      forceBatchRebuild ||
      chunkSync.changed ||
      landmarksChanged ||
      verticalChanged ||
      roadsChanged ||
      (!streamedCountrysideEntry && !streamedChunkClutterEntry && hasAnyActive);

    if (townTemplatesLoaded > 0 && needsBatchRebuild) {
      if (streamedCountrysideEntry) {
        disposeFeatureEntry(streamedCountrysideEntry);
        streamedCountrysideEntry = null;
      }
      if (streamedChunkClutterEntry) {
        disposeFeatureEntry(streamedChunkClutterEntry);
        streamedChunkClutterEntry = null;
      }
      if (streamedBreakablesEntry) {
        disposeFeatureEntry(streamedBreakablesEntry);
        streamedBreakablesEntry = null;
      }
      breakableInstanceSlots.clear();
      state.activeChunkBreakables = [];
      state.activeRoadBreakables = [];

      if (hasAnyActive) {
        const visibleSolids = [];
        const visibleClutter = [];
        const visibleBreakables = [];
        for (const vl of planet.layout.verticalLandmarks ?? []) {
          if (!streamedVerticalLandmarks.has(vl.id)) continue;
          for (const p of vl.props ?? []) visibleSolids.push(p);
        }
        for (const bl of biomeLandmarks) {
          if (!activeBiomeLandmarkIds.has(bl.id)) continue;
          for (const p of bl.props ?? []) {
            if (p.solid || (p.yOffset ?? 0) >= 1.0) visibleSolids.push(p);
            else visibleClutter.push(p);
          }
        }
        for (const cluster of countrysideLandmarks) {
          if (!activeCountrysideIds.has(cluster.id)) continue;
          visibleSolids.push(...cluster.props);
          if (cluster.breakables) {
            for (const bp of cluster.breakables) {
              if (!isBreakableBroken(breakablesState, bp.id)) {
                visibleBreakables.push(bp);
              }
            }
          }
        }

        for (const road of planet.layout.roads) {
          if (!streamedRoads.has(road.id)) continue;
          if (road.shoulderSolids) {
            for (let i = 0; i < road.shoulderSolids.length; i++) {
              visibleSolids.push(road.shoulderSolids[i]);
            }
          }
          if (road.shoulderClutter) {
            for (let i = 0; i < road.shoulderClutter.length; i++) {
              visibleClutter.push(road.shoulderClutter[i]);
            }
          }
          if (road.shoulderBreakables) {
            for (let i = 0; i < road.shoulderBreakables.length; i++) {
              const bp = road.shoulderBreakables[i];
              if (!isBreakableBroken(breakablesState, bp.id)) {
                visibleBreakables.push(bp);
                state.activeRoadBreakables.push(bp);
              }
            }
          }
        }

        const chunkCollected = collectActiveChunkProps(chunkPropStream, breakablesState);
        for (let i = 0; i < chunkCollected.solidProps.length; i++) {
          visibleSolids.push(chunkCollected.solidProps[i]);
        }
        for (let i = 0; i < chunkCollected.clutterProps.length; i++) {
          visibleClutter.push(chunkCollected.clutterProps[i]);
        }
        for (let i = 0; i < chunkCollected.breakableProps.length; i++) {
          visibleBreakables.push(chunkCollected.breakableProps[i]);
        }
        state.activeChunkBreakables = chunkCollected.breakableProps;

        if (visibleSolids.length > 0) {
          const sGroup = new THREE.Group();
          const sCount = addInstancedPropsToGroup(planet.terrain, sGroup, visibleSolids, null, {
            castShadow: true,
          });
          worldFeaturesGroup.add(sGroup);
          streamedCountrysideEntry = { group: sGroup, instancedCount: sCount };
        }
        const keptClutter = filterClutterItems(visibleClutter, clutterDensity);
        if (keptClutter.length > 0) {
          const cGroup = new THREE.Group();
          const cCount = addInstancedPropsToGroup(planet.terrain, cGroup, keptClutter, null, {
            castShadow: false,
          });
          worldFeaturesGroup.add(cGroup);
          streamedChunkClutterEntry = { group: cGroup, instancedCount: cCount };
        }
        if (visibleBreakables.length > 0) {
          const bGroup = new THREE.Group();
          const bCount = addInstancedPropsToGroup(
            planet.terrain,
            bGroup,
            visibleBreakables,
            breakableInstanceSlots,
            { castShadow: false },
          );
          worldFeaturesGroup.add(bGroup);
          streamedBreakablesEntry = { group: bGroup, instancedCount: bCount };
        }
      }
    }
  }

  function applyDuskGlow(duskFactor, nowMs = performance.now()) {
    const f = Math.max(0, Math.min(1, Number(duskFactor) || 0));
    streetlightBulbMat.emissiveIntensity = f * 3.4;
    streetlightPoolMat.opacity = f * 0.24;
    awningMat.emissiveIntensity = 0.25 + f * 1.95;
    awningPoolMat.opacity = f * 0.22;
    hqMarqueeMat.emissiveIntensity = 0.45 + f * 1.65;
    expresswayStripeMat.emissiveIntensity = 0.35 + f * 1.85;
    rooftopRingMat.emissiveIntensity = 0.9 + f * 2.1;
    shopAwningMat.emissiveIntensity = 0.28 + f * 1.4;
    porchBulbMat.emissiveIntensity = f * 3.0;
    porchPoolMat.opacity = f * 0.26;
    activeDropOffMat.color.copy(activeDropOffBaseColor).multiplyScalar(1 + f * 0.9);
    if (activeDropOffMesh.visible) {
      const wave = (nowMs * 0.0009) % 1;
      const pulseScale = 0.92 + wave * 0.42;
      activeDropOffPulseRing.scale.set(pulseScale, 1, pulseScale);
      activeDropOffPulseMat.opacity = (1 - wave) * (0.28 + f * 0.52);
    }
    return f;
  }

  function updateBeaconVisibility(state, focusPos, camAltitude) {
    const nowMs = performance.now();
    applyDuskGlow(getDuskFactor(), nowMs);
    const target = activeDeliveryTarget(state.deliveryState?.current ?? null);
    if (!target) {
      beaconGroup.visible = false;
      return;
    }
    beaconGroup.visible = isBeaconVisibleOverHorizon(
      focusPos,
      target.pos,
      camAltitude,
      state.planet.radius,
      BEACON_HEIGHT,
    );
    if (beaconGroup.visible) {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.0045);
      beaconOuterMat.opacity = 0.32 + pulse * 0.22;
      const s = 0.94 + pulse * 0.14;
      beaconOuterMesh.scale.set(s, 1, s);
    }
  }

  function syncDeliveryMarkers(state) {
    const target = activeDeliveryTarget(state.deliveryState?.current ?? null);
    if (!target) {
      pickupZoneGroup.visible = false;
      activeDropOffMesh.visible = false;
      beaconGroup.visible = false;
      return;
    }
    const frame = localFrame(target.pos);
    orientOnTerrain(beaconGroup, state.planet.terrain, target.pos, frame.forward, 0, false);
    if (target.kind === 'pickup') {
      orientOnTerrain(pickupZoneGroup, state.planet.terrain, target.pos, frame.forward, 0.18, false);
      pickupZoneGroup.visible = true;
      activeDropOffMesh.visible = false;
      beaconOuterMat.color.setHex(0xf59e0b);
      beaconCoreMat.color.setHex(0xfef08a);
    } else {
      orientOnTerrain(activeDropOffMesh, state.planet.terrain, target.pos, frame.forward, 0.2, false);
      activeDropOffMesh.visible = true;
      pickupZoneGroup.visible = false;
      const dropColors =
        target.modifier === 'hot'
          ? [0xff6b4a, 0xfed7aa]
          : target.modifier === 'crowded'
            ? [0xa855f7, 0xe9d5ff]
            : target.modifier === 'double'
              ? [0x06b6d4, 0xa5f3fc]
              : [0x22c55e, 0xbbf7d0];
      beaconOuterMat.color.setHex(dropColors[0]);
      beaconCoreMat.color.setHex(dropColors[1]);
      activeDropOffBaseColor.setHex(dropColors[0]);
      activeDropOffMat.color.copy(activeDropOffBaseColor);
      activeDropOffPulseMat.color.setHex(dropColors[1]);
    }
  }

  function updateWorldAnimations(elapsed) {
    const dt = Number.isFinite(elapsed) && elapsed > 0 ? Math.min(elapsed, 0.1) : 0;
    if (dt <= 0) return;
    for (const entry of spinningSigns.values()) {
      entry.node.rotation.y += entry.speed * dt;
    }
  }

  return {
    worldFeaturesGroup,
    clearWorldFeatures,
    hideBreakableProp,
    syncWorldFeatures,
    setQualityProfile,
    applyDuskGlow,
    updateWorldAnimations,
    updateBeaconVisibility,
    syncDeliveryMarkers,
    getDuskGlowMaterials() {
      return {
        streetlightBulbMat,
        streetlightPoolMat,
        awningMat,
        awningPoolMat,
        porchBulbMat,
        porchPoolMat,
        activeDropOffMat,
        activeDropOffPulseMat,
      };
    },
    getStreamedTownCount() {
      return streamedTowns.size;
    },
    getStreamedFarmhouseCount() {
      return streamedFarmhouses.size;
    },
    getStreamedRoadCount() {
      return streamedRoads.size;
    },
    getStreamedVerticalLandmarkCount() {
      return streamedVerticalLandmarks.size;
    },
    getSpinningSignCount() {
      return spinningSigns.size;
    },
    getInstancedPropMeshes() {
      let n = 0;
      for (const entry of streamedTowns.values()) n += entry.instancedCount;
      for (const entry of streamedFarmhouses.values()) n += entry.instancedCount;
      for (const entry of streamedVerticalLandmarks.values()) n += entry.instancedCount;
      if (streamedCountrysideEntry) n += streamedCountrysideEntry.instancedCount;
      if (streamedChunkClutterEntry) n += streamedChunkClutterEntry.instancedCount;
      if (streamedBreakablesEntry) n += streamedBreakablesEntry.instancedCount;
      return n;
    },
    isBeaconVisible() {
      return beaconGroup.visible;
    },
  };
}
