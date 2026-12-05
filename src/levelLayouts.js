// Logic layer: per-Level world layouts (ticket #16). Pure, no three.js and
// no DOM. A LevelLayout is the self-contained content of one Level: the
// playable bounds, the road tile plan, static props, shootable targets and
// the Area config the puzzle logic consumes. Level 1 wraps the street;
// Level 2 is a park loop proving the loader generalizes.

import { validateAreaConfig } from './puzzle.js';
import { BOUNDS, ROAD_TILE, props, targets, areaConfig as streetAreaConfig, roadTilesFor } from './streetLayout.js';

/**
 * @typedef {{ minX: number, maxX: number, minZ: number, maxZ: number }} Bounds
 * @typedef {{ name: string, x: number, z: number, y?: number, rotY?: number, scale?: number }} Placement
 * @typedef {{
 *   bounds: Bounds,
 *   roadTile: string,
 *   roadAxis?: 'z'|'x',
 *   props: Placement[],
 *   targets: Placement[],
 *   areaConfig: import('./puzzle.js').AreaConfig,
 * }} LevelLayout
 */

/**
 * Level 1: the Slice street, exactly as it shipped - the street module's
 * data, composed into the layout shape.
 * @type {LevelLayout}
 */
export const streetLayout = {
  bounds: BOUNDS,
  roadTile: ROAD_TILE,
  props,
  targets,
  // Movement requirement annotation for the Difficulty Score (ticket #21):
  // the tutorial Slice is a standing-shot Area.
  requirements: ['standing-shot'],
  areaConfig: streetAreaConfig,
};

/**
 * Level 2: "The Park". A shorter road through dressed parkland - benches,
 * park lights, planters, pines and shooting-range targets instead of the
 * street's houses and fences. Different bounds, spawns, puzzle target
 * (4 hits) and gate position, same Area-config vocabulary.
 * @type {LevelLayout}
 */
export const parkLayout = {
  bounds: { minX: -14, maxX: 14, minZ: -16, maxZ: 24 },
  roadTile: 'roadStraight',
  // Timing-window Area for the Difficulty Score (ticket #21).
  requirements: ['timing'],
  props: [
    // picnic meadow around the spawn
    { name: 'bench', x: -9, z: -12 },
    { name: 'bench-short', x: -7, z: -9, rotY: Math.PI / 2 },
    { name: 'planter', x: 9, z: -12 },
    { name: 'barrel', x: 8, z: -9 },
    // pines and park lights down both sides
    { name: 'tree-pine', x: -10, z: -2 },
    { name: 'lightPostModern', x: 10, z: -2 },
    { name: 'tree-pine', x: 10, z: 4 },
    { name: 'lightPostModern', x: -10, z: 4 },
    { name: 'tree-pine', x: -10, z: 10 },
    { name: 'planter', x: 10, z: 10 },
    // gathering spot before the gate
    { name: 'bench', x: -6, z: 18, rotY: Math.PI / 2 },
    { name: 'tree-pine', x: 11, z: 20 },
    { name: 'tree-pine', x: -11, z: 22 },
  ],
  targets: [
    { name: 'target-large', x: 9, z: 16 },
    { name: 'target-large', x: -9, z: -14 },
  ],
  areaConfig: {
    playerSpawn: { x: -4, z: -8 },
    carSpawn: { x: 4, z: -4 },
    puzzleTarget: { x: 0, z: 20, hitsNeeded: 4 },
    gate: { x1: -8, z1: 22, x2: 8, z2: 22 },
  },
};

// Chain layouts (ticket #20): the hand-authored multi-Area Level. The Spine
// runs along z (Area 1 is the street, Area 2 continues the strip); the Side
// Area branches perpendicular on x. Spine Gates span the full street width
// at the Area seams, so solving the Gate is the only way into the next
// Area - and, once open, the free way back.

/**
 * Spine Area 1: the Slice street with its Gate moved to the Area seam
 * (z = 20), spanning the full street width.
 * @type {LevelLayout}
 */
export const chainStreetLayout = {
  bounds: BOUNDS,
  roadTile: ROAD_TILE,
  // Standing-shot Area for the Difficulty Score (ticket #21).
  requirements: ['standing-shot'],
  props,
  targets,
  areaConfig: {
    ...streetAreaConfig,
    gate: { x1: BOUNDS.minX, z1: BOUNDS.maxZ, x2: BOUNDS.maxX, z2: BOUNDS.maxZ },
  },
};

/**
 * Spine Area 2: the strip continues along z past the first Gate - dressed
 * parkland again, own spawns, puzzle target and end Gate at the Level's
 * far seam.
 * @type {LevelLayout}
 */
export const chainParkLayout = {
  bounds: { minX: -10, maxX: 10, minZ: 20, maxZ: 60 },
  roadTile: 'roadStraight',
  // Timing-window Area for the Difficulty Score (ticket #21).
  requirements: ['timing'],
  props: [
    // landmarks every ~20 m down the strip so phone players never get lost
    { name: 'tree-pine', x: -8, z: 24 },
    { name: 'lightPostModern', x: 8, z: 26 },
    { name: 'bench', x: -6, z: 38, rotY: Math.PI / 2 },
    { name: 'planter', x: 8, z: 40 },
    { name: 'tree-pine', x: -8, z: 52 },
    { name: 'lightPostModern', x: 8, z: 54 },
    // gathering spot before the end gate
    { name: 'bench', x: 6, z: 56, rotY: 0 },
    { name: 'barrel', x: -7, z: 56 },
  ],
  targets: [
    { name: 'target-large', x: 8, z: 44 },
    { name: 'target-large', x: -8, z: 30 },
  ],
  areaConfig: {
    playerSpawn: { x: 0, z: 24 },
    carSpawn: { x: 4, z: 26 },
    puzzleTarget: { x: 0, z: 50, hitsNeeded: 3 },
    gate: { x1: -10, z1: 60, x2: 10, z2: 60 },
  },
};

/**
 * Side Area: a bonus branch perpendicular on x (its street runs along x,
 * roadAxis 'x'). Optional content only - a couple of bonus targets and its
 * own puzzle/gate dressing at the far end. Never gates progression.
 * @type {LevelLayout}
 */
export const chainSideLayout = {
  bounds: { minX: 10, maxX: 34, minZ: 20, maxZ: 40 },
  roadTile: 'roadStraight',
  roadAxis: 'x',
  // Drift-precision bonus content for the Difficulty Score (ticket #21).
  requirements: ['drift-precision'],
  props: [
    { name: 'tree-pine', x: 18, z: 24 },
    { name: 'bench', x: 20, z: 36 },
    { name: 'planter', x: 26, z: 24 },
    { name: 'tree-pine', x: 28, z: 36 },
    { name: 'lightPostModern', x: 32, z: 24 },
  ],
  targets: [
    { name: 'target-large', x: 24, z: 34 },
    { name: 'target-large', x: 28, z: 26 },
  ],
  areaConfig: {
    playerSpawn: { x: 14, z: 30 },
    carSpawn: { x: 16, z: 26 },
    puzzleTarget: { x: 30, z: 30, hitsNeeded: 2 },
    gate: { x1: 30, z1: 26, x2: 30, z2: 34 },
  },
};

/**
 * Tile a straight road along z over any bounds. Same seam rules as the
 * street module's roadTilesFor (centers mid-tile, ground-lift 0.05), but
 * parameterized so each layout brings its own bounds and tile. An optional
 * axis tiles along x instead of z (ticket #20): Side Areas branch
 * perpendicular on x, so their street runs along x, centered in z.
 * @param {Bounds} bounds
 * @param {number} spacing meters per tile (the manifest's referenceSizeMeters)
 * @param {string} tile asset name
 * @param {'z'|'x'} [axis] road direction (default 'z')
 * @returns {Placement[]}
 */
export function roadTilesForBounds(bounds, spacing, tile, axis = 'z') {
  const tiles = [];
  if (axis === 'x') {
    const z = (bounds.minZ + bounds.maxZ) / 2;
    for (let x = bounds.minX; x < bounds.maxX; x += spacing) {
      tiles.push({ name: tile, x: x + spacing / 2, y: 0.05, z, rotY: Math.PI / 2 });
    }
    return tiles;
  }
  const x = (bounds.minX + bounds.maxX) / 2;
  for (let z = bounds.minZ; z < bounds.maxZ; z += spacing) {
    tiles.push({ name: tile, x, y: 0.05, z: z + spacing / 2, rotY: 0 });
  }
  return tiles;
}

/**
 * Road tiles for a layout, using its own bounds and road tile.
 * @param {LevelLayout} layout
 * @param {number} spacing
 * @returns {Placement[]}
 */
export function roadTilesForLayout(layout, spacing) {
  return roadTilesForBounds(layout.bounds, spacing, layout.roadTile, layout.roadAxis);
}

function insideBounds(bounds, x, z) {
  if (!bounds) return true; // bounds errors are reported separately
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

/**
 * Validate a LevelLayout. Returns named error strings; an empty array means
 * the layout is loadable. Content errors mirror the area-config pattern,
 * plus bounds/containment checks the shell relies on.
 * @param {LevelLayout} layout
 * @returns {string[]}
 */
export function validateLayout(layout) {
  if (!layout || typeof layout !== 'object') return ['layout: not an object'];
  const errors = [];
  const b = layout.bounds;
  if (!b || typeof b !== 'object') {
    errors.push('bounds: missing');
  } else if (
    ![b.minX, b.maxX, b.minZ, b.maxZ].every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    errors.push('bounds: non-finite');
  } else {
    if (b.minX >= b.maxX) errors.push('bounds: minX must be < maxX');
    if (b.minZ >= b.maxZ) errors.push('bounds: minZ must be < maxZ');
  }

  if (typeof layout.roadTile !== 'string' || layout.roadTile === '') {
    errors.push('roadTile: missing');
  }

  const checkPlacements = (list, label, requireInside) => {
    if (!Array.isArray(list)) {
      errors.push(`${label}: not an array`);
      return;
    }
    list.forEach((p, i) => {
      if (typeof p?.name !== 'string' || p.name === '') errors.push(`${label}[${i}]: name missing`);
      if (typeof p?.x !== 'number' || typeof p?.z !== 'number') {
        errors.push(`${label}[${i}]: x/z missing`);
      } else if (requireInside && b && !insideBounds(b, p.x, p.z)) {
        // Shootable targets must be reachable inside the playable bounds;
        // props may decorate beyond them (the street's houses do).
        errors.push(`${label}[${i}]: outside bounds`);
      }
    });
  };
  checkPlacements(layout.props, 'props', false);
  checkPlacements(layout.targets, 'targets', true);

  const areaErrors = validateAreaConfig(layout.areaConfig);
  if (areaErrors.length > 0) {
    errors.push(...areaErrors.map((e) => `areaConfig: ${e}`));
  } else {
    const ac = layout.areaConfig;
    const spawnChecks = [
      ['playerSpawn', ac.playerSpawn],
      ['carSpawn', ac.carSpawn],
    ];
    for (const [label, spawn] of spawnChecks) {
      if (!insideBounds(b, spawn.x, spawn.z)) errors.push(`${label}: outside bounds`);
    }
    const gate = ac.gate;
    for (const [x, z] of [[gate.x1, gate.z1], [gate.x2, gate.z2]]) {
      if (!insideBounds(b, x, z)) errors.push('gate: outside bounds');
    }
  }
  return errors;
}

// The street module's roadTilesFor stays the spacing-seam test surface for
// the street; keep it re-exported so consumers have one import site.
export { roadTilesFor };
