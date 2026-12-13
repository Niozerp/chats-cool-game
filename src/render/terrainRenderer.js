// Streaming cube-sphere terrain chunk renderer (ADR-0004, tickets #43, #114).
import * as THREE from 'three';
import { greatCircleDistance } from '../game/sphere.js';
import { buildChunkGeometryData, updateChunkRing } from '../game/terrain.js';

const CHUNK_BUILD_BUDGET_PER_FRAME = 1;
const CHUNK_REQUERY_DISTANCE = 12;

export function createTerrainRenderer({ scene, groundMat }) {
  const terrainGroup = new THREE.Group();
  scene.add(terrainGroup);
  const chunkMeshes = new Map();
  let activeChunkIds = new Set();
  let pendingChunkQueue = [];
  let lastChunkUpdatePos = null;
  let activeGroundMat = groundMat;

  function setLambertMode(useLambert) {
    const nextMat = useLambert && groundMat.userData?.lambertMat
      ? groundMat.userData.lambertMat
      : groundMat;
    if (nextMat === activeGroundMat) return;
    activeGroundMat = nextMat;
    for (const mesh of chunkMeshes.values()) {
      mesh.material = activeGroundMat;
    }
  }

  function clearTerrainChunks() {
    for (const mesh of chunkMeshes.values()) {
      terrainGroup.remove(mesh);
      mesh.geometry.dispose();
    }
    chunkMeshes.clear();
    activeChunkIds = new Set();
    pendingChunkQueue = [];
    lastChunkUpdatePos = null;
  }

  function buildChunkMesh(terrain, id) {
    const data = buildChunkGeometryData(terrain, id);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, activeGroundMat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    terrainGroup.add(mesh);
    chunkMeshes.set(id, mesh);
  }

  function syncTerrainChunks(planet, pos, immediate = false) {
    if (
      immediate ||
      !lastChunkUpdatePos ||
      greatCircleDistance(lastChunkUpdatePos, pos, planet.radius) >= CHUNK_REQUERY_DISTANCE
    ) {
      const { active, toLoad, toDrop } = updateChunkRing(activeChunkIds, pos, planet.radius);
      activeChunkIds = active;
      lastChunkUpdatePos = { ...pos };
      if (toDrop.length > 0) {
        const dropSet = new Set(toDrop);
        pendingChunkQueue = pendingChunkQueue.filter((id) => !dropSet.has(id));
        for (const id of toDrop) {
          const mesh = chunkMeshes.get(id);
          if (mesh) {
            terrainGroup.remove(mesh);
            mesh.geometry.dispose();
            chunkMeshes.delete(id);
          }
        }
      }
      for (const id of toLoad) {
        if (!chunkMeshes.has(id)) pendingChunkQueue.push(id);
      }
    }
    if (pendingChunkQueue.length === 0) return;
    const budget = immediate ? pendingChunkQueue.length : CHUNK_BUILD_BUDGET_PER_FRAME;
    let built = 0;
    while (pendingChunkQueue.length > 0 && built < budget) {
      const id = pendingChunkQueue.shift();
      if (activeChunkIds.has(id) && !chunkMeshes.has(id)) {
        buildChunkMesh(planet.terrain, id);
        built++;
      }
    }
  }

  return {
    terrainGroup,
    clearTerrainChunks,
    syncTerrainChunks,
    setLambertMode,
    getChunkCount() {
      return chunkMeshes.size;
    },
    getActiveChunkIdSet() {
      return activeChunkIds;
    },
    getActiveChunkIds() {
      return Array.from(activeChunkIds);
    },
  };
}
