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

export function roadTilesFor(spacing, bounds = BOUNDS) {
  const tiles = [];
  for (let z = bounds.minZ; z < bounds.maxZ; z += spacing) {
    tiles.push({ name: ROAD_TILE, x: 0, y: 0.05, z: z + spacing / 2, rotY: 0 });
  }
  return tiles;
}

// Road tile span in meters. This mirrors the manifest's referenceSizeMeters
// for roadStraight (tests pin the two together) so Area configs can carry
// their road as plain data; the Generator uses it the same way.
export const ROAD_TILE_M = 12;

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
  requirementType: 'standing-shot',
  gate: { x1: -8, z1: 17, x2: 8, z2: 17 },
  // Ticket #20: the layout the shell used to hard-code for this street now
  // rides on the Area as data, so any Level's Areas are rendered the same
  // way. Values are unchanged from the Slice.
  bounds: BOUNDS,
  road: roadTilesFor(ROAD_TILE_M),
  props,
  targets,
};

// Level 2, "Two Blocks" (ticket #20): the hand-authored proof that a Level
// is a chain. Two Spine Areas joined along z at z = 16 - Area 1's Gate is
// the seam, so the reward for solving it (the next block) is visible through
// the opening - plus one Side Area branching east off Area 1 with bonus
// targets only. Pure data: #22 replaces this Level with generated content
// without touching the shell.
//
// Chunks are 20 m wide (x -10..10) and three road tiles (36 m) deep, so
// tiling is seamless across the seam.
const BLOCK_X = { minX: -10, maxX: 10 };
const blockOneBounds = { ...BLOCK_X, minZ: -20, maxZ: 16 };
const blockTwoBounds = { ...BLOCK_X, minZ: 16, maxZ: 52 };
const sideStreetBounds = { minX: 10, maxX: 30, minZ: -8, maxZ: 8 };

export const blockOne = {
  bounds: blockOneBounds,
  playerSpawn: { x: 0, z: -14 },
  carSpawn: { x: 4, z: -8 },
  puzzleTarget: { x: 0, z: 8, hitsNeeded: 2 },
  requirementType: 'standing-shot',
  gate: { x1: -10, z1: 16, x2: 10, z2: 16 },
  road: roadTilesFor(ROAD_TILE_M, blockOneBounds),
  props: [
    // trees along both sides, leaving the side street's mouth (z -8..8) clear
    { name: 'tree-large', x: -8, z: -10 },
    { name: 'tree-small', x: 8, z: -10 },
    { name: 'tree-large', x: -8, z: 2 },
    { name: 'tree-small', x: 8, z: 10 },
    // houses down each side, beyond the clamp
    { name: 'building-type-a', x: -16, z: -14 },
    { name: 'building-type-a', x: 16, z: -14 },
    { name: 'building-type-c', x: -16, z: 2 },
    // the back wall of the Level, dressed
    { name: 'fence', x: -5, z: -19 },
    { name: 'fence', x: 0, z: -19 },
    { name: 'fence', x: 5, z: -19 },
  ],
  targets: [
    { name: 'fence', x: 8, z: -16 },
    { name: 'fence', x: -8, z: -4 },
  ],
};

export const blockTwo = {
  bounds: blockTwoBounds,
  playerSpawn: { x: 0, z: 20 },
  carSpawn: { x: -4, z: 26 },
  // Off the centreline on purpose: once Gate 1 is open the whole block is
  // in line of sight from Area 1, and the ring should ask to be approached.
  puzzleTarget: { x: -3, z: 40, hitsNeeded: 3 },
  // Both Blocks are standing shots on purpose: the player owns no Car
  // archetype yet at Level 2, so timing/drift puzzles would be unsolvable
  // (CHECK_SOLVABLE_WITH_OWNED_CARS) - the on-foot tier is standing shots
  // only, so the no-repeat rule lets the two Areas share the type.
  requirementType: 'standing-shot',
  gate: { x1: -10, z1: 52, x2: 10, z2: 52 },
  road: roadTilesFor(ROAD_TILE_M, blockTwoBounds),
  props: [
    { name: 'tree-large', x: -8, z: 22 },
    { name: 'tree-small', x: 8, z: 22 },
    { name: 'tree-large', x: -8, z: 34 },
    { name: 'tree-small', x: 8, z: 34 },
    { name: 'tree-large', x: -8, z: 46 },
    { name: 'tree-small', x: 8, z: 46 },
    { name: 'building-type-c', x: -16, z: 20 },
    { name: 'building-type-a', x: 16, z: 20 },
    { name: 'building-type-a', x: -16, z: 32 },
    { name: 'building-type-c', x: 16, z: 32 },
    { name: 'building-type-c', x: -16, z: 44 },
    { name: 'building-type-a', x: 16, z: 44 },
    // beyond the final Gate: the street ends at a fenced yard. Two metres
    // past the Gate so no fence footprint sits on the spawn-to-Gate
    // sightline (CHECK_GATE_VISIBLE_FROM_SPAWN, #21).
    { name: 'fence', x: -5, z: 53 },
    { name: 'fence', x: 0, z: 53 },
    { name: 'fence', x: 5, z: 53 },
  ],
  targets: [
    { name: 'fence', x: 8, z: 28 },
    { name: 'fence', x: -8, z: 46 },
  ],
};

// The Side Area: a short street running east, bonus targets and nothing
// required. No spawns, Puzzle or Gate.
export const sideStreet = {
  bounds: sideStreetBounds,
  road: [{ name: ROAD_TILE, x: 20, y: 0.05, z: 2, rotY: Math.PI / 2 }],
  props: [
    { name: 'tree-small', x: 13, z: -6 },
    { name: 'tree-large', x: 27, z: -6 },
    { name: 'tree-small', x: 13, z: 6 },
    { name: 'tree-large', x: 27, z: 6 },
    // city-kit vocabulary that renders with its texture (building-type-b and
    // planter still reference the kit's external colormap)
    { name: 'building-type-c', x: 20, z: -14 },
    { name: 'fence', x: 20, z: 6 },
  ],
  targets: [
    { name: 'fence', x: 28, z: 2 },
    { name: 'fence', x: 14, z: -6 },
  ],
};

export const twoBlocksConfig = {
  spine: [blockOne, blockTwo],
  sideArea: sideStreet,
};
