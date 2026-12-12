// Shared sphere-surface placement helpers for Three.js objects (ticket #114).
import * as THREE from 'three';
import { localFrame } from '../game/sphere.js';
import { sampleTerrainNormal, terrainSurfacePoint } from '../game/terrain.js';

const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _left = new THREE.Vector3();
const _basis = new THREE.Matrix4();

export function setSurfaceQuaternion(obj, surfaceUp, forward) {
  const frame = localFrame(surfaceUp, forward);
  _left.set(-frame.right.x, -frame.right.y, -frame.right.z);
  _up.set(frame.up.x, frame.up.y, frame.up.z);
  _fwd.set(frame.forward.x, frame.forward.y, frame.forward.z);
  _basis.makeBasis(_left, _up, _fwd);
  obj.quaternion.setFromRotationMatrix(_basis);
}

export function orientOnTerrain(obj, terrain, pos, forward, altitude = 0, alignToSlope = false) {
  const pt = terrainSurfacePoint(terrain, pos, altitude);
  obj.position.set(pt.x, pt.y, pt.z);
  const up = alignToSlope ? sampleTerrainNormal(terrain, pos) : pos;
  setSurfaceQuaternion(obj, up, forward);
}
