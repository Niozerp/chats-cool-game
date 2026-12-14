import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { extractMergedTemplate } from '../src/assets/modelLoader.js';
import { buildRoadRibbonData } from '../src/game/planetGenerator.js';
import { PLANET_RADIUS, localFrame, moveOnSphere } from '../src/game/sphere.js';
import { createTerrain } from '../src/game/terrain.js';
import { sampleVerticalSurfaceHeight } from '../src/game/verticalSurface.js';
import { setSurfaceQuaternion } from '../src/render/surfaceMath.js';
import { createWorldRenderer } from '../src/render/worldRenderer.js';

describe('surfaceMath.setSurfaceQuaternion handedness and basis', () => {
  it('maps local +X to -frame.right, +Y to +frame.up, +Z to +frame.forward with right-handed basis', () => {
    const surfaceUp = { x: 0, y: 1, z: 0 };
    const forward = { x: 0, y: 0, z: 1 };
    const frame = localFrame(surfaceUp, forward);
    const obj = new THREE.Object3D();
    setSurfaceQuaternion(obj, surfaceUp, forward);

    const localX = new THREE.Vector3(1, 0, 0).applyQuaternion(obj.quaternion);
    const localY = new THREE.Vector3(0, 1, 0).applyQuaternion(obj.quaternion);
    const localZ = new THREE.Vector3(0, 0, 1).applyQuaternion(obj.quaternion);

    expect(localX.x).toBeCloseTo(-frame.right.x, 5);
    expect(localX.y).toBeCloseTo(-frame.right.y, 5);
    expect(localX.z).toBeCloseTo(-frame.right.z, 5);

    expect(localY.x).toBeCloseTo(frame.up.x, 5);
    expect(localY.y).toBeCloseTo(frame.up.y, 5);
    expect(localY.z).toBeCloseTo(frame.up.z, 5);

    expect(localZ.x).toBeCloseTo(frame.forward.x, 5);
    expect(localZ.y).toBeCloseTo(frame.forward.y, 5);
    expect(localZ.z).toBeCloseTo(frame.forward.z, 5);

    // Right-handed basis: (X x Y) . Z === +1
    const cross = new THREE.Vector3().crossVectors(localX, localY);
    expect(cross.dot(localZ)).toBeCloseTo(1, 5);
  });
});

describe('vertical landmark visual-vs-physics X alignment', () => {
  it('places rooftop ring and ramp visuals on the same +frame.right side as physics colliders', () => {
    const terrain = createTerrain({ radius: PLANET_RADIUS, seed: 42 });
    const center = { x: 0, y: 1, z: 0 };
    const frame = localFrame(center, { x: 0, y: 0, z: 1 });
    const vl = {
      id: 'vl-test-0',
      center,
      forward: frame.forward,
      exclusionRadius: 34,
      deck: {
        pos: center,
        forward: frame.forward,
        length: 52,
        width: 6.4,
        heightOffset: 5.6,
        minX: -26,
        maxX: 26,
        minZ: -3.2,
        maxZ: 3.2,
      },
      ramp: {
        startX: 22.0,
        endX: 10.5,
        z: 5.0,
        width: 3.4,
        startHeight: 0,
        endHeight: 5.6,
        mergeMinX: 6.0,
        mergeMaxX: 10.5,
      },
      skyRamp: {
        x: -14.0,
        width: 3.6,
        startZ: 3.2,
        endZ: 6.0,
        startHeight: 5.6,
        endHeight: 9.8,
      },
      rooftopPad: {
        localX: -14.0,
        localZ: 9.0,
        halfWidth: 3.6,
        halfDepth: 3.6,
        heightOffset: 9.8,
      },
    };

    const scene = new THREE.Scene();
    const consumers = new Map();
    const renderer = createWorldRenderer({
      scene,
      registerAssetConsumer: (name, cb) => {
        consumers.set(name, cb);
      },
      getState: () => ({}),
    });

    // Deliver one dummy town prop asset so townTemplatesLoaded > 0
    const firstAsset = consumers.keys().next().value;
    const dummyRoot = new THREE.Group();
    dummyRoot.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    consumers.get(firstAsset)({ scene: dummyRoot }, 1);

    const state = {
      planet: {
        radius: PLANET_RADIUS,
        terrain,
        layout: {
          towns: [],
          farmhouses: [],
          roads: [],
          verticalLandmarks: [vl],
          countryside: [],
          biomeLandmarks: [],
        },
      },
    };

    renderer.syncWorldFeatures(state, center, new Set());
    scene.updateMatrixWorld(true);

    // Find the rooftop ring mesh inside worldFeaturesGroup
    let rooftopRing = null;
    renderer.worldFeaturesGroup.traverse((obj) => {
      if (obj.isMesh && obj.geometry?.type === 'TorusGeometry') {
        rooftopRing = obj;
      }
    });
    expect(rooftopRing).not.toBeNull();

    // Project rooftop ring world position onto vl's (+frame.right, +frame.forward) plane
    const ringWorld = new THREE.Vector3();
    rooftopRing.getWorldPosition(ringWorld);
    const centerWorld = new THREE.Vector3();
    rooftopRing.parent.getWorldPosition(centerWorld);
    const rel = ringWorld.clone().sub(centerWorld);
    const visualLx = rel.x * frame.right.x + rel.y * frame.right.y + rel.z * frame.right.z;
    const visualLz = rel.x * frame.forward.x + rel.y * frame.forward.y + rel.z * frame.forward.z;

    expect(visualLx).toBeCloseTo(vl.rooftopPad.localX, 2);
    expect(visualLz).toBeCloseTo(vl.rooftopPad.localZ, 2);

    // Confirm physics agrees at that exact world point on the sphere
    const physicsPos = moveOnSphere(
      center,
      {
        x: frame.right.x * visualLx + frame.forward.x * visualLz,
        y: frame.right.y * visualLx + frame.forward.y * visualLz,
        z: frame.right.z * visualLx + frame.forward.z * visualLz,
      },
      PLANET_RADIUS,
    );
    const sample = sampleVerticalSurfaceHeight(
      { verticalLandmarks: [vl] },
      physicsPos,
      vl.rooftopPad.heightOffset,
      PLANET_RADIUS,
    );
    expect(sample.onStructure).toBe(true);
    expect(sample.surfaceKind).toBe('rooftop');
  });
});

describe('extractMergedTemplate negative-scale winding', () => {
  it('flips triangle winding when mesh world matrix has negative determinant', () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3),
    );
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    mesh.scale.set(-1, 1, 1);
    const root = new THREE.Group();
    root.add(mesh);

    const tpl = extractMergedTemplate(root, 1);
    expect(tpl).not.toBeNull();
    const pos = tpl.geometry.getAttribute('position');
    const v0 = new THREE.Vector3().fromBufferAttribute(pos, 0);
    const v1 = new THREE.Vector3().fromBufferAttribute(pos, 1);
    const v2 = new THREE.Vector3().fromBufferAttribute(pos, 2);
    const faceNormal = new THREE.Vector3()
      .subVectors(v1, v0)
      .cross(new THREE.Vector3().subVectors(v2, v0));
    // Original normal was +Z; after flipping X and flipping winding, normal stays +Z.
    expect(faceNormal.z).toBeGreaterThan(0);
  });
});

describe('buildRoadRibbonData index array bounds', () => {
  it('uses Uint32Array when vertex count exceeds 65535', () => {
    const terrain = createTerrain({ radius: PLANET_RADIUS, seed: 7 });
    const startPos = { x: 0, y: 1, z: 0 };
    const endPos = moveOnSphere(startPos, { x: 0, y: 0, z: 400 }, PLANET_RADIUS);
    const small = buildRoadRibbonData(
      terrain,
      { startPos, endPos, length: 400, width: 6 },
      { stepMeters: 20 },
    );
    expect(small.indices).toBeInstanceOf(Uint16Array);

    const huge = buildRoadRibbonData(
      terrain,
      { startPos, endPos, length: 400, width: 6 },
      { stepMeters: 0.01 },
    );
    expect(huge.indices).toBeInstanceOf(Uint32Array);
  });
});
