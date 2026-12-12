// Logic layer: smooth spherical Planet setup and HUD line (ADR-0004, ticket #42).
// Pure - no three.js and no DOM. Replaces the flat test plain as the world
// Play opens.

import { PLANET_RADIUS, advanceOnSphere, moveOnSphere } from './sphere.js';
import { createTerrain, setTerrainPads } from './terrain.js';
import { generatePlanetLayout } from './planetGenerator.js';

const START_POS = { x: 0, y: 1, z: 0 };
const START_FORWARD = { x: 0, y: 0, z: 1 };

/**
 * Create a smooth spherical Planet with spawns for the player, Car, and
 * placeholder targets positioned on the sphere surface around the start.
 * @param {number} [radius]
 */
export function createSmoothPlanet(radius = PLANET_RADIUS) {
  const carMoved = advanceOnSphere(
    START_POS,
    { x: -3, y: 0, z: 7 },
    [START_FORWARD],
    radius,
  );
  const targetOffsets = [
    { x: 8, z: 12 },
    { x: -12, z: 14 },
    { x: -14, z: -6 },
    { x: 10, z: -10 },
  ];
  const targets = targetOffsets.map(({ x, z }) => ({
    pos: moveOnSphere(START_POS, { x, y: 0, z }, radius),
  }));

  return {
    radius,
    startPos: { ...START_POS },
    playerSpawn: {
      pos: { ...START_POS },
      forward: { ...START_FORWARD },
    },
    carSpawn: {
      pos: carMoved.pos,
      forward: carMoved.vectors[0],
    },
    targets,
  };
}

/**
 * Create a seeded spherical Planet with gentle rolling hills, Towns on flat
 * pads, Roads, and Found Cars (ADR-0004, tickets #43, #45).
 * @param {{ seed?: number, radius?: number }} [opts]
 */
export function createPlanet({ seed = 1, radius = PLANET_RADIUS, unlockedArchetypes } = {}) {
  const base = createSmoothPlanet(radius);
  const terrain = createTerrain(seed, radius);
  const layout = generatePlanetLayout(terrain.seed, terrain, radius, { unlockedArchetypes });
  setTerrainPads(terrain, layout.pads);
  const hqStart = layout.hqStart;
  return {
    ...base,
    startPos: { ...hqStart.pos },
    playerSpawn: {
      pos: { ...hqStart.pos },
      forward: { ...hqStart.forward },
    },
    carSpawn: {
      pos: { ...hqStart.pos },
      forward: { ...hqStart.forward },
    },
    seed: terrain.seed,
    terrain,
    layout,
  };
}

/**
 * Compact Planet HUD debug line: mode, great-circle distance from start, and
 * speed (plus Road / Off-road surface) while driving.
 * @param {{ driving: boolean, distFromStart: number, speed?: number, onRoad?: boolean }} pose
 * @returns {string}
 */
export function planetDebugLine({ driving, distFromStart, speed, onRoad }) {
  const parts = [
    driving ? 'Driving' : 'On foot',
    `${oneDecimal(distFromStart)} m from start`,
  ];
  if (driving) {
    parts.push(`${oneDecimal(speed ?? 0)} m/s`);
    if (typeof onRoad === 'boolean') parts.push(onRoad ? 'Road' : 'Off-road');
  }
  return parts.join(' · ');
}

function oneDecimal(n) {
  const rounded = Math.round(n * 10) / 10;
  return (rounded === 0 ? 0 : rounded).toFixed(1);
}
