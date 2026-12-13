import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getQualityProfile } from '../src/render/qualityGovernor.js';
import { createWorldRenderer } from '../src/render/worldRenderer.js';
import {
  WEATHER_BASE_PARTICLE_COUNT,
  WEATHER_MAX_PARTICLES,
  createBiomeWeatherSystem,
  getBiomeWeatherConfig,
  getWeatherParticleBudget,
  isWeatherEnabledForTier,
} from '../src/render/weather.js';
import { createAssetIndex } from '../src/assets/assetIndex.js';
import {
  BIOME_IDS,
  BIOME_YARD_FENCE_ASSETS,
  FOOD_SIGN_ASSETS,
  VERTICAL_LANDMARK_ASSETS,
  getAllBiomeAssetKeys,
} from '../src/assets/biomeAssets.js';
import { BIOME_DEFINITIONS, getBiomeIdentity, sampleBiome } from '../src/game/biomes.js';
import { generateChunkProps } from '../src/game/chunkProps.js';
import {
  ROAD_WIDTH,
  STORY2_DECK_HEIGHT,
  STORY3_ROOFTOP_HEIGHT,
  distanceToRoadSegment,
  generatePlanetLayout,
  isOnRoad,
  sampleVerticalSurfaceHeight,
} from '../src/game/planetGenerator.js';
import { CAR_OBSTACLE_BODY_RADIUS, resolveCarObstacleCollision, stepCarDamage } from '../src/game/survival.js';
import { CHUNKS_PER_FACE, chunkCenter, chunkId, createTerrain, setTerrainPads } from '../src/game/terrain.js';
import { createCarOnSphere, stepCarOnSphere } from '../src/game/carModel.js';
import { createPlayerOnSphere, stepPlayerOnSphere, stepVertical } from '../src/game/player.js';
import { createZombieSwarm, stepZombies } from '../src/game/zombies.js';
import { PLANET_RADIUS, dot, greatCircleDistance, localFrame, moveOnSphere } from '../src/game/sphere.js';
import {
  FENCE_ASSET_NATIVE_LENGTHS,
  FENCE_SEGMENT_LENGTH,
  createYardSpec,
  getFenceNormalizedScale,
  isInDropOffZone,
  isInsideYard,
  overlapsYardFootprint,
  resolveCarYardCollision,
  resolvePlayerYardCollision,
  resolveYardFenceAsset,
} from '../src/game/yard.js';

const ROOT = join(import.meta.dirname, '..');
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, 'assets-src', 'asset-index.json'), 'utf8'),
);
const ASSET_INDEX = createAssetIndex(MANIFEST);

describe('Signature Biome identity, Food Kit signs, and normalized Yard fences (ticket #118)', () => {
  it('defines distinct Food Kit Restaurant signs, Yard fence styles, landmarks, and weather metadata for all 5 Biomes', () => {
    expect(FOOD_SIGN_ASSETS).toEqual([
      'pizza',
      'burger-cheese-double',
      'taco',
      'hot-dog',
      'donut-sprinkles',
    ]);
    expect(Object.keys(BIOME_YARD_FENCE_ASSETS).sort()).toEqual([...BIOME_IDS].sort());

    const seenFoodSigns = new Set();
    const seenFences = new Set();
    const seenLandmarks = new Set();
    const allKeys = new Set(getAllBiomeAssetKeys());

    for (const biomeId of BIOME_IDS) {
      const def = BIOME_DEFINITIONS[biomeId];
      const idObj = getBiomeIdentity(biomeId);
      expect(idObj).toEqual(def);
      expect(FOOD_SIGN_ASSETS).toContain(def.restaurantSignAsset);
      expect(def.fenceAsset).toBe(BIOME_YARD_FENCE_ASSETS[biomeId]);
      expect(typeof def.landmarkTheme).toBe('string');
      expect(def.landmarkTheme.length).toBeGreaterThan(0);
      expect(def.weather).toBeDefined();
      expect(def.weather.altersCarPhysics).toBe(false);
      expect(def.weather.reducesVisibility).toBe(false);

      seenFoodSigns.add(def.restaurantSignAsset);
      seenFences.add(def.fenceAsset);
      seenLandmarks.add(def.landmarkTheme);

      expect(allKeys.has(def.restaurantSignAsset)).toBe(true);
      expect(allKeys.has(def.fenceAsset)).toBe(true);
      expect(() => ASSET_INDEX.resolve(def.restaurantSignAsset)).not.toThrow();
      expect(() => ASSET_INDEX.resolve(def.fenceAsset)).not.toThrow();
    }

    expect(seenFoodSigns.size).toBe(5);
    expect(seenFences.size).toBe(5);
    expect(seenLandmarks.size).toBe(5);

    for (const key of VERTICAL_LANDMARK_ASSETS) {
      expect(allKeys.has(key), `missing vertical landmark key ${key}`).toBe(true);
      expect(() => ASSET_INDEX.resolve(key)).not.toThrow();
    }
  });

  it('flavors Yard fences per Biome normalized to 4.0 m while preserving identical Car and On-foot collision', () => {
    const expectedFences = {
      'suburban-outskirts': 'fence',
      'managed-farmland': 'fence_planks',
      'pine-forest': 'fence_simple',
      'rocky-highlands': 'fence_simpleHigh',
      'industrial-yard': 'fenceStraight',
    };

    for (const [biomeId, expectedAsset] of Object.entries(expectedFences)) {
      expect(resolveYardFenceAsset(biomeId)).toBe(expectedAsset);
      const scale = getFenceNormalizedScale(expectedAsset);
      expect(scale * FENCE_ASSET_NATIVE_LENGTHS[expectedAsset]).toBeCloseTo(FENCE_SEGMENT_LENGTH, 2);

      const yard = createYardSpec({
        id: `yard-${biomeId}`,
        location: 'town',
        townId: 'town-0',
        biome: biomeId,
        gatePos: { x: 0, y: 1, z: 0 },
        gateForward: { x: 0, y: 0, z: 1 },
        gateToDoor: 14,
        houseAsset: 'building-type-a',
        customerAsset: 'character-b',
      });

      expect(yard.biome).toBe(biomeId);
      expect(yard.fenceAsset).toBe(expectedAsset);
      expect(yard.fences.length).toBeGreaterThanOrEqual(12);
      for (const seg of yard.fences) {
        expect(seg.asset).toBe(expectedAsset);
        expect(seg.scale).toBeCloseTo(scale, 4);
      }

      // Collision geometry must remain identical across every Biome fence style.
      const intoGate = { x: -yard.forward.x, y: -yard.forward.y, z: -yard.forward.z };
      const car = createCarOnSphere(yard.roadApproachPos, intoGate);
      let carBlocked = false;
      for (let i = 0; i < 120; i++) {
        stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, 1 / 60, undefined, PLANET_RADIUS);
        if (resolveCarYardCollision(car, [yard], PLANET_RADIUS).collided) carBlocked = true;
        expect(isInsideYard(yard, car.pos, PLANET_RADIUS)).toBe(false);
      }
      expect(carBlocked).toBe(true);

      const player = createPlayerOnSphere(yard.roadApproachPos, intoGate);
      let reachedDoor = false;
      for (let i = 0; i < 360; i++) {
        stepPlayerOnSphere(player, { moveX: 0, moveZ: 1 }, 1 / 60, intoGate, PLANET_RADIUS);
        expect(resolvePlayerYardCollision(player, [yard], PLANET_RADIUS).collided).toBe(false);
        if (isInDropOffZone(player.pos, yard, PLANET_RADIUS)) {
          reachedDoor = true;
          break;
        }
      }
      expect(reachedDoor).toBe(true);
    }
  });
});

function buildPlanet(seed) {
  const terrain = createTerrain(seed, PLANET_RADIUS);
  const layout = generatePlanetLayout(seed, terrain, PLANET_RADIUS);
  setTerrainPads(terrain, layout.pads);
  return { terrain, layout };
}

function findNearestChunkId(pos) {
  let bestId = null;
  let bestDot = -Infinity;
  for (let f = 0; f < 6; f++) {
    for (let u = 0; u < CHUNKS_PER_FACE; u++) {
      for (let v = 0; v < CHUNKS_PER_FACE; v++) {
        const id = chunkId(f, u, v);
        const d = dot(pos, chunkCenter(id));
        if (d > bestDot) {
          bestDot = d;
          bestId = id;
        }
      }
    }
  }
  return bestId;
}

describe('Multi-story procedural vertical landmarks, rooftop signs, and Biome landmarks (ticket #118)', () => {
  const planet118 = buildPlanet(11801);
  const planet118Dup = buildPlanet(11801);
  const planet118Alt = buildPlanet(11802);

  it('attaches giant Food Kit rooftop signs, Orbit Eats HQ marquee, distinct Shop fronts, and Biome-flavored Yard fences', () => {
    const { layout } = planet118;
    const hq = layout.towns[0];
    expect(hq.restaurant.rooftopSign.asset).toBe('pizza');
    expect(hq.restaurant.rooftopSign.targetMaxDim).toBeGreaterThanOrEqual(3.2);
    expect(hq.restaurant.rooftopSign.targetMaxDim).toBeLessThanOrEqual(3.8);
    expect(hq.restaurant.marquee.isHQ).toBe(true);
    expect(hq.restaurant.marquee.text).toBe('ORBIT EATS HQ');

    for (const town of layout.towns) {
      const expectedBiome = sampleBiome(layout.seed, town.center).primary;
      expect(town.biome).toBe(expectedBiome);
      expect(FOOD_SIGN_ASSETS).toContain(town.restaurant.rooftopSign.asset);
      expect(typeof town.restaurant.marquee.text).toBe('string');

      const frontStyles = new Set();
      const frontAccents = new Set();
      const frontSigns = new Set();
      for (const shop of town.shops) {
        expect(shop.shopFront).toBeDefined();
        frontStyles.add(shop.shopFront.style);
        frontAccents.add(shop.shopFront.accentColor);
        frontSigns.add(shop.shopFront.signAsset);
        expect(() => ASSET_INDEX.resolve(shop.shopFront.signAsset)).not.toThrow();
      }
      expect(frontStyles.size).toBe(3);
      expect(frontAccents.size).toBe(3);
      expect(frontSigns.size).toBe(3);

      for (const cy of town.customers) {
        const expectedFence = resolveYardFenceAsset(sampleBiome(layout.seed, cy.center).primary);
        expect(cy.fenceAsset).toBe(expectedFence);
      }
    }

    for (const fh of layout.farmhouses) {
      const expectedFence = resolveYardFenceAsset(sampleBiome(layout.seed, fh.center).primary);
      expect(fh.fenceAsset).toBe(expectedFence);
    }
  });

  it('generates deterministic Story 2 expressways with drivable merge ramps, Story 3 rooftop pads, and vertical facades', () => {
    expect(STORY2_DECK_HEIGHT).toBe(5.6);
    expect(STORY3_ROOFTOP_HEIGHT).toBeGreaterThanOrEqual(8.4);
    expect(planet118.layout.verticalLandmarks).toEqual(planet118Dup.layout.verticalLandmarks);
    expect(planet118.layout.verticalLandmarks.length).toBeGreaterThanOrEqual(3);
    expect(planet118.layout.verticalLandmarks[0].center).not.toEqual(
      planet118Alt.layout.verticalLandmarks[0].center,
    );

    const seenAssets = new Set();
    for (const vl of planet118.layout.verticalLandmarks) {
      expect(vl.deck.heightOffset).toBeCloseTo(STORY2_DECK_HEIGHT, 2);
      expect(vl.ramp.startHeight).toBe(0);
      expect(vl.ramp.endHeight).toBeCloseTo(STORY2_DECK_HEIGHT, 2);
      expect(vl.rooftopPad.asset).toBe('building-d');
      expect(vl.rooftopPad.heightOffset).toBeCloseTo(STORY3_ROOFTOP_HEIGHT, 2);
      for (const p of vl.props) {
        seenAssets.add(p.asset);
        expect(() => ASSET_INDEX.resolve(p.asset)).not.toThrow();
      }

      // Verify pure elevation query climbs the merge ramp and holds the Story 2 deck & Story 3 rooftop.
      const rampMid = sampleVerticalSurfaceHeight(planet118.layout, vl.ramp.midPos, 2.0, PLANET_RADIUS);
      expect(rampMid.onStructure).toBe(true);
      expect(rampMid.surfaceKind).toBe('ramp');
      expect(rampMid.heightOffset).toBeGreaterThan(1.5);
      expect(rampMid.heightOffset).toBeLessThan(STORY2_DECK_HEIGHT);
      expect(rampMid.slope).toBeGreaterThan(0);

      const onDeck = sampleVerticalSurfaceHeight(planet118.layout, vl.deck.pos, STORY2_DECK_HEIGHT, PLANET_RADIUS);
      expect(onDeck.onStructure).toBe(true);
      expect(onDeck.surfaceKind).toBe('deck');
      expect(onDeck.heightOffset).toBeCloseTo(STORY2_DECK_HEIGHT, 2);

      const underDeck = sampleVerticalSurfaceHeight(planet118.layout, vl.deck.pos, 0, PLANET_RADIUS);
      expect(underDeck.onStructure).toBe(false);
      expect(underDeck.heightOffset).toBe(0);

      const onRoof = sampleVerticalSurfaceHeight(planet118.layout, vl.rooftopPad.pos, STORY3_ROOFTOP_HEIGHT, PLANET_RADIUS);
      expect(onRoof.onStructure).toBe(true);
      expect(onRoof.surfaceKind).toBe('rooftop');
      expect(onRoof.heightOffset).toBeCloseTo(STORY3_ROOFTOP_HEIGHT, 2);
    }

    for (const required of [
      'supports-wide',
      'supports-wide-diagonal',
      'overheadLights',
      'pitsGarage',
      'pitsOffice',
      'pitsOfficeRoof',
      'grandStandCovered',
      'windmill',
      'water-tower',
      'building-d',
    ]) {
      expect(seenAssets.has(required), `missing required vertical asset ${required}`).toBe(true);
    }
  });

  it('enforces strict placement clearances against Roads, Yards, gates, siblings, and chunk props', () => {
    const { terrain, layout } = planet118;
    expect(layout.biomeLandmarks.length).toBeGreaterThanOrEqual(5);
    const seenLandmarkBiomes = new Set(layout.biomeLandmarks.map((b) => b.biome));
    for (const biomeId of BIOME_IDS) {
      expect(seenLandmarkBiomes.has(biomeId), `missing signature landmark for ${biomeId}`).toBe(true);
    }

    const allGroundVerticalProps = [
      ...layout.verticalLandmarks.flatMap((vl) => vl.props.filter((p) => (p.yOffset ?? 0) < 1.0)),
      ...layout.biomeLandmarks.flatMap((bl) => bl.props.filter((p) => (p.yOffset ?? 0) < 1.0)),
    ];
    expect(allGroundVerticalProps.length).toBeGreaterThan(20);

    for (const prop of allGroundVerticalProps) {
      expect(isOnRoad(layout, prop.pos, PLANET_RADIUS), `${prop.id} on Road`).toBe(false);
      for (const road of layout.roads) {
        const d = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
        expect(d, `${prop.id} too close to ${road.id}`).toBeGreaterThanOrEqual(
          ROAD_WIDTH * 0.5 + (prop.radius ?? 1.2) + 3.0,
        );
      }
      for (const yard of layout.customers) {
        expect(overlapsYardFootprint(yard, prop.pos, (prop.radius ?? 1.2) + 1.0, PLANET_RADIUS)).toBe(false);
        expect(greatCircleDistance(prop.pos, yard.gatePos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          (prop.radius ?? 1.2) + 11.5,
        );
      }
      for (const fc of layout.foundCars) {
        expect(greatCircleDistance(prop.pos, fc.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          (prop.radius ?? 1.2) + 7.5,
        );
      }
      for (const fg of layout.foundGuns) {
        expect(greatCircleDistance(prop.pos, fg.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          (prop.radius ?? 1.2) + 6.0,
        );
      }
      for (const bp of layout.breakableProps) {
        expect(greatCircleDistance(prop.pos, bp.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          (prop.radius ?? 1.2) + (bp.radius ?? 0.85) + 1.5,
        );
      }
    }

    // Solid vertical piers register in layout.solidProps and block Cars cleanly.
    const solidPier = layout.verticalLandmarks[0].props.find((p) => p.solid && (p.yOffset ?? 0) < 1.0);
    expect(solidPier).toBeDefined();
    expect(layout.solidProps.some((s) => s.id === solidPier.id)).toBe(true);
    const pFrame = localFrame(solidPier.pos, solidPier.forward);
    const carStart = moveOnSphere(
      solidPier.pos,
      {
        x: pFrame.right.x * (solidPier.radius * 0.4),
        y: pFrame.right.y * (solidPier.radius * 0.4),
        z: pFrame.right.z * (solidPier.radius * 0.4),
      },
      PLANET_RADIUS,
    );
    const car = createCarOnSphere(carStart, { x: -pFrame.right.x, y: -pFrame.right.y, z: -pFrame.right.z });
    car.vf = 12;
    const hit = resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
    expect(hit.collided).toBe(true);
    expect(greatCircleDistance(car.pos, solidPier.pos, PLANET_RADIUS)).toBeGreaterThanOrEqual(
      solidPier.radius + CAR_OBSTACLE_BODY_RADIUS - 0.02,
    );

    // Streamed chunk props stay clear of vertical landmarks and biome landmarks.
    for (const vl of layout.verticalLandmarks) {
      const cid = findNearestChunkId(vl.center);
      const chunk = generateChunkProps(layout.seed, cid, layout, terrain);
      for (const cp of chunk.props) {
        expect(greatCircleDistance(cp.pos, vl.center, PLANET_RADIUS)).toBeGreaterThanOrEqual(
          vl.exclusionRadius + (cp.radius ?? 0.7) - 0.1,
        );
      }
    }
  });
});

describe('Atmospheric Biome weather particles (Medium+ only, zero physics impact) (ticket #118)', () => {
  it('enables pooled weather particles strictly on Medium, High, and Ultra tiers and disables on Low', () => {
    expect(WEATHER_BASE_PARTICLE_COUNT).toBe(64);
    expect(WEATHER_MAX_PARTICLES).toBe(80);

    expect(isWeatherEnabledForTier('low')).toBe(false);
    expect(isWeatherEnabledForTier(getQualityProfile('low'))).toBe(false);
    expect(getWeatherParticleBudget('low')).toBe(0);

    expect(isWeatherEnabledForTier('medium')).toBe(true);
    expect(getWeatherParticleBudget(getQualityProfile('medium'))).toBe(48);
    expect(isWeatherEnabledForTier('high')).toBe(true);
    expect(getWeatherParticleBudget(getQualityProfile('high'))).toBe(64);
    expect(isWeatherEnabledForTier('ultra')).toBe(true);
    expect(getWeatherParticleBudget(getQualityProfile('ultra'))).toBe(80);

    for (const biomeId of BIOME_IDS) {
      const cfg = getBiomeWeatherConfig(biomeId);
      expect(cfg.altersCarPhysics).toBe(false);
      expect(cfg.reducesVisibility).toBe(false);
      expect(cfg.opacity).toBeLessThanOrEqual(0.5);
    }
  });

  it('renders in a single pre-allocated InstancedMesh pool, tracks Biome changes, and never alters Car physics', () => {
    const scene = new THREE.Scene();
    let currentBiome = 'pine-forest';
    const weather = createBiomeWeatherSystem(scene, {
      sampleBiomeFn: () => ({ primary: currentBiome }),
    });

    expect(scene.children).toHaveLength(1);
    const mesh = scene.children[0];
    expect(mesh.isInstancedMesh).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(false);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.instanceColor).toBeTruthy();

    const terrain = createTerrain(11855, PLANET_RADIUS);
    const focus = { x: 0, y: 1, z: 0 };

    // Low tier: completely hidden and 0 draw calls.
    weather.setQualityProfile(getQualityProfile('low'));
    weather.update(0.05, focus, terrain, 11855);
    expect(mesh.visible).toBe(false);
    expect(mesh.count).toBe(0);
    expect(weather.getState().enabled).toBe(false);
    expect(weather.getState().drawCalls).toBe(0);

    // Medium -> Ultra: active, 1 draw call, updates across all 5 Biomes.
    weather.setQualityProfile(getQualityProfile('medium'));
    weather.update(0.05, focus, terrain, 11855);
    expect(mesh.visible).toBe(true);
    expect(mesh.count).toBe(48);
    expect(weather.getState().drawCalls).toBe(1);

    weather.setQualityProfile(getQualityProfile('ultra'));
    for (const biomeId of BIOME_IDS) {
      currentBiome = biomeId;
      weather.update(0.05, focus, terrain, 11855);
      const st = weather.getState();
      expect(st.enabled).toBe(true);
      expect(st.biome).toBe(biomeId);
      expect(st.activeCount).toBe(80);
      expect(st.altersCarPhysics).toBe(false);
    }

    // Verify zero Car physics coupling across Low vs Ultra weather across Biomes.
    const carLow = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    const carUltra = createCarOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    const cmd = { throttle: 1, steer: 0.35, handbrake: false };
    for (let i = 0; i < 120; i++) {
      currentBiome = BIOME_IDS[i % BIOME_IDS.length];
      weather.setQualityProfile(getQualityProfile('low'));
      weather.update(1 / 60, carLow.pos, terrain, 11855);
      stepCarOnSphere(carLow, cmd, 1 / 60, undefined, PLANET_RADIUS);

      weather.setQualityProfile(getQualityProfile('ultra'));
      weather.update(1 / 60, carUltra.pos, terrain, 11855);
      stepCarOnSphere(carUltra, cmd, 1 / 60, undefined, PLANET_RADIUS);
    }
    expect(carUltra.pos).toEqual(carLow.pos);
    expect(carUltra.forward).toEqual(carLow.forward);
    expect(carUltra.vf).toBe(carLow.vf);
    expect(carUltra.vl).toBe(carLow.vl);
  });
});

describe('WorldRenderer vertical landmarks, rooftop Food Kit signs, and Shop fronts (ticket #118)', () => {
  it('streams multi-story vertical landmarks, rooftop Food Kit signs, HQ marquee, and distinct Shop fronts within draw-call budget', () => {
    const scene = new THREE.Scene();
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const townPadMat = new THREE.MeshStandardMaterial({ color: 0x444444 });
    const consumers = new Map();
    const wr = createWorldRenderer({
      scene,
      roadMat,
      townPadMat,
      registerAssetConsumer: (name, cb) => consumers.set(name, cb),
      getDuskFactor: () => 0.7,
    });

    // Feed lightweight box GLTF stubs for all registered assets.
    for (const [name, cb] of consumers) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff })));
      cb({ scene: g }, name === 'pizza' ? 1 : 4);
    }

    const { terrain, layout } = buildPlanet(11801);
    const state = {
      planet: { terrain, layout, radius: PLANET_RADIUS },
      chunkPropStream: null,
      breakablesState: null,
    };

    // Focus on HQ Town 0 -> streams HQ Town + rooftop Food Kit sign + HQ marquee + Shop fronts.
    wr.syncWorldFeatures(state, layout.towns[0].center, new Set());
    expect(wr.getStreamedTownCount()).toBeGreaterThanOrEqual(1);
    expect(wr.getSpinningSignCount()).toBeGreaterThanOrEqual(1);
    wr.updateWorldAnimations(0.1);
    wr.applyDuskGlow(0.8, 1000);

    // Focus on first vertical landmark -> streams Story 2 expressway, merge ramp, Story 3 rooftop pad.
    const vl0 = layout.verticalLandmarks[0];
    wr.syncWorldFeatures(state, vl0.center, new Set());
    expect(wr.getStreamedVerticalLandmarkCount()).toBeGreaterThanOrEqual(1);
    expect(wr.getInstancedPropMeshes()).toBeLessThan(120);

    wr.clearWorldFeatures(state);
    expect(wr.getStreamedVerticalLandmarkCount()).toBe(0);
    expect(wr.getSpinningSignCount()).toBe(0);
  });

  it('drives a Car smoothly up a merge ramp onto Story 2 expressway deck without snagging piers, isolates ground zombies below, and elevates On-foot player on deck', () => {
    const { terrain, layout } = buildPlanet(11801);
    const vl = layout.verticalLandmarks[0];
    const car = createCarOnSphere(vl.ramp.startPos, vl.ramp.forward);
    expect(car.elevationOffset).toBe(0);

    // Drive straight up the merge ramp from startPos (lx=22) toward endPos (lx=10.5) onto the merge landing / Story 2 deck.
    let peakElev = 0;
    let maxSingleTickJump = 0;
    let prevElev = car.elevationOffset;
    const dt = 1 / 60;
    for (let i = 0; i < 120; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0, handbrake: false }, dt, undefined, PLANET_RADIUS, terrain, {
        layout,
        onRoad: true,
      });
      resolveCarObstacleCollision(car, layout, PLANET_RADIUS);
      maxSingleTickJump = Math.max(maxSingleTickJump, Math.abs(car.elevationOffset - prevElev));
      prevElev = car.elevationOffset;
      peakElev = Math.max(peakElev, car.elevationOffset);
      if (car.elevationOffset >= STORY2_DECK_HEIGHT - 0.05) break;
    }

    expect(peakElev).toBeGreaterThanOrEqual(STORY2_DECK_HEIGHT - 0.1);
    expect(car.onVerticalStructure).toBe(true);
    expect(maxSingleTickJump).toBeLessThan(0.6);

    // Ground zombie directly underneath the Story 2 Car should neither be rammed nor deal contact damage.
    const deckCar = createCarOnSphere(vl.deck.pos, vl.deck.forward);
    deckCar.elevationOffset = STORY2_DECK_HEIGHT;
    deckCar.onVerticalStructure = true;
    deckCar.verticalLandmarkId = vl.id;
    deckCar.vf = 14;
    const swarm = createZombieSwarm();
    swarm.zombies.push({
      id: 1,
      type: 'walker',
      pos: { ...vl.deck.pos },
      forward: { ...vl.deck.forward },
      speed: 2,
      health: 2,
      maxHealth: 2,
      rammable: true,
      scale: 1,
      tint: 0x88cc88,
      shamblePhase: 0,
      ramHitCooldown: 0,
      hitFlashTimer: 0,
    });
    const zEv = stepZombies(swarm, dt, {
      driving: true,
      car: deckCar,
      playerPos: deckCar.pos,
      travelForward: deckCar.forward,
      horizonDist: 80,
      radius: PLANET_RADIUS,
    });
    expect(zEv.rammed.length).toBe(0);
    deckCar.vf = 0;
    const dmg = stepCarDamage(deckCar, null, swarm.zombies, 0.5, {
      driving: true,
      radius: PLANET_RADIUS,
    });
    expect(dmg.damage).toBe(0);

    // On-foot player standing on Story 2 deck stays elevated at STORY2_DECK_HEIGHT.
    const player = createPlayerOnSphere(vl.deck.pos, vl.deck.forward);
    player.y = STORY2_DECK_HEIGHT;
    const surf = sampleVerticalSurfaceHeight(layout, player.pos, player.y, PLANET_RADIUS);
    stepVertical(player, dt, { groundHeight: surf.heightOffset });
    expect(player.y).toBeCloseTo(STORY2_DECK_HEIGHT, 2);
    expect(player.airborne).toBe(false);
  });
});
