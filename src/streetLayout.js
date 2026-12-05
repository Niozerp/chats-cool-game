// Data-driven street layout: the Area config pattern from AGENTS.md. The
// render shell consumes this; world content lives here, not in shell code.
// Positions are meters. The road runs along z.

export const BOUNDS = {
  minX: -10,
  maxX: 10,
  minZ: -20,
  maxZ: 20,
};

// Road: a strip of racing-kit straight road GLBs end to end along z.
// No per-entry scale: the racing-kit factor in the generated manifest
// sizes the tiles; the tile span equals the manifest's referenceSizeMeters
// so the strip is seamless.
//
// ONE source of truth for the tile span: the generator
// (scripts/generate-asset-index.mjs) measures roadStraight against its
// targetMeters and emits that target as referenceSizeMeters on the
// roadStraight manifest entry; the shell passes
// assets.resolve('roadStraight').referenceSizeMeters in here. This module
// never hardcodes the number.
export const ROAD_TILE = 'roadStraight';

export function roadTilesFor(spacing) {
  const tiles = [];
  for (let z = BOUNDS.minZ; z < BOUNDS.maxZ; z += spacing) {
    tiles.push({ name: ROAD_TILE, x: 0, y: 0.05, z: z + spacing / 2, rotY: 0 });
  }
  return tiles;
}

export const props = [
  // trees alternating on both sides
  { name: 'tree-large', x: -8, z: -14 },
  { name: 'tree-small', x: 8, z: -10 },
  { name: 'tree-large', x: -8, z: -2 },
  { name: 'tree-small', x: 8, z: 2 },
  { name: 'tree-large', x: -8, z: 10 },
  { name: 'tree-small', x: 8, z: 14 },
  // houses down each side
  { name: 'building-type-a', x: -16, z: -12 },
  { name: 'building-type-c', x: 16, z: -4 },
  { name: 'building-type-a', x: -16, z: 4 },
  { name: 'building-type-c', x: 16, z: 12 },
  { name: 'fence', x: -16, z: -18 },
  { name: 'fence', x: 16, z: 18 },
];

// Shootable targets (ticket #4): fence markers just off the road, inside
// bounds so both on-foot and car shots can reach them. x/z are what the
// logic layer's hit detection checks; the shell renders the fence GLB here.
export const targets = [
  { name: 'fence', x: 8, z: 17 },
  { name: 'fence', x: -8, z: -17 },
];

// Area config (ticket #5): the whole demo loop as data. The shell validates
// this through the logic layer and interprets it - spawns, the red puzzle
// target and the gate segment are declared here, not hand-coded there.
export const areaConfig = {
  playerSpawn: { x: 0, z: 0 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 14, hitsNeeded: 3 },
  gate: { x1: -8, z1: 17, x2: 8, z2: 17 },
};
