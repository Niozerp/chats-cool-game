// Logic layer: curated Biome and dressing GLB asset catalog (spec #86, ticket #87).
// Pure, zero three.js or DOM dependencies.
//
// Every asset key MUST appear as a literal quoted string so
// scripts/build-standalone.mjs static asset discovery embeds it in index.html.
// Excludes all Christmas/snow-only holiday props, jump ramps, and flat byName
// colliding bare names ('grass', 'smoke', 'tree').

export const BIOME_IDS = [
  'pine-forest',
  'rocky-highlands',
  'managed-farmland',
  'suburban-outskirts',
  'industrial-yard',
];

export const BIOME_ASSETS = {
  'pine-forest': {
    id: 'pine-forest',
    name: 'Pine Forest',
    solid: [
      'tree_pineDefaultA',
      'tree_pineDefaultB',
      'tree_pineTallA',
      'tree_pineTallB',
      'tree_pineRoundA',
      'tree_pineSmallA',
      'tree_default',
      'tree_oak',
      'tree_detailed',
      'tree-pine',
      'stump_round',
      'stump_old',
      'log_stack',
    ],
    breakables: [
      'crate-small',
      'crate-medium',
      'barrel',
    ],
    clutter: [
      'plant_bush',
      'plant_bushLarge',
      'plant_bushSmall',
      'plant_bushDetailed',
      'grass_large',
      'grass_leafs',
      'grass_leafsLarge',
      'mushroom_red',
      'mushroom_redGroup',
      'mushroom_tan',
      'mushroom_tanGroup',
      'log',
      'rock_smallA',
      'rock_smallB',
      'flower_yellowA',
      'flower_purpleA',
    ],
  },
  'rocky-highlands': {
    id: 'rocky-highlands',
    name: 'Rocky Highlands',
    solid: [
      'rock_largeA',
      'rock_largeB',
      'rock_largeC',
      'rock_largeD',
      'rock_tallA',
      'rock_tallB',
      'rock_tallC',
      'stone_largeA',
      'stone_largeB',
      'stone_tallA',
      'rocks-large',
      'rocks-medium',
      'tree_pineSmallB',
      'tree_thin',
      'tree_plateau',
    ],
    breakables: [
      'crate-small',
      'barrel',
      'item-cone',
    ],
    clutter: [
      'rock_smallA',
      'rock_smallB',
      'rock_smallC',
      'rock_smallFlatA',
      'rock_smallFlatB',
      'stone_smallA',
      'stone_smallB',
      'plant_flatShort',
      'plant_flatTall',
      'plant_bushSmall',
      'grass_leafs',
      'campfire_stones',
    ],
  },
  'managed-farmland': {
    id: 'managed-farmland',
    name: 'Managed Farmland',
    solid: [
      'building-type-i',
      'building-type-j',
      'building-type-l',
      'windmill-low',
      'tree_oak',
      'tree_default_fall',
      'tree_simple',
      'tree_small',
      'fence_simple',
      'fence_planks',
      'fence_gate',
      'log_stack',
      'tent_smallClosed',
    ],
    breakables: [
      'crate-small',
      'crate-medium',
      'barrel',
    ],
    clutter: [
      'crops_wheatStageA',
      'crops_wheatStageB',
      'crops_cornStageC',
      'crops_cornStageD',
      'crop_pumpkin',
      'crop_carrot',
      'crop_melon',
      'plant_bush',
      'plant_bushTriangle',
      'flower_yellowA',
      'flower_redA',
      'grass_large',
      'grass_leafs',
    ],
  },
  'suburban-outskirts': {
    id: 'suburban-outskirts',
    name: 'Suburban Outskirts',
    solid: [
      'building-type-a',
      'building-type-b',
      'building-type-c',
      'building-type-d',
      'building-type-e',
      'building-type-f',
      'tree-large',
      'tree-small',
      'tree_default',
      'tree_oak',
      'tree_simple',
      'fence',
      'fence-low',
      'lightPostModern',
      'lightPostLarge',
    ],
    breakables: [
      'crate-small',
      'item-cone',
      'barrierWhite',
    ],
    clutter: [
      'planter',
      'bench',
      'bench-short',
      'driveway-short',
      'path-stones-short',
      'plant_bushSmall',
      'plant_bushDetailed',
      'flower_redA',
      'flower_yellowA',
      'flower_purpleA',
      'grass_leafs',
    ],
  },
  'industrial-yard': {
    id: 'industrial-yard',
    name: 'Industrial Yard',
    solid: [
      'building-a',
      'building-d',
      'building-g',
      'building-h',
      'building-i',
      'building-k',
      'water-tower',
      'detail-tank-large',
      'detail-tank',
      'chimney-large',
      'chimney-medium',
      'shipping-container-a',
      'shipping-container-b',
      'shipping-container-c',
      'solar-panel-landscape',
      'pitsGarage',
      'pitsGarageClosed',
      'pitsOffice',
      'billboard',
      'billboardLow',
      'lightPostLarge',
      'bannerTowerRed',
      'radarEquipment',
    ],
    breakables: [
      'crate-small',
      'crate-medium',
      'item-cone',
      'barrierRed',
      'barrierWhite',
      'barrel',
    ],
    clutter: [
      'pylon',
      'rail',
      'barrierWall',
      'rock_smallFlatA',
      'stone_smallA',
    ],
  },
};

export const DRESSING_ASSETS = {
  road: [
    'lightPostLarge',
    'lightPostModern',
    'billboard',
    'billboardLow',
    'sign',
    'barrierRed',
    'barrierWhite',
    'item-cone',
    'pylon',
    'rail',
    'fence_simple',
    'plant_bushSmall',
  ],
  town: [
    'planter',
    'bench',
    'bench-short',
    'lightPostModern',
    'tree-large',
    'tree-small',
    'fence-low',
    'path-stones-short',
    'flower_redA',
    'flower_yellowA',
    'pot_large',
    'lantern',
  ],
  restaurant: [
    'tent',
    'tentClosed',
    'bench',
    'planter',
    'pizza-box',
    'burger-cheese',
    'fries',
    'soda-can',
    'cup-coffee',
    'donut-sprinkles',
  ],
  farmhouse: [
    'fence_simple',
    'fence_planks',
    'fence_gate',
    'log_stack',
    'stump_round',
    'windmill-low',
    'barrel',
    'crop_pumpkin',
    'crops_wheatStageB',
    'bench-short',
    'lantern',
  ],
};

export const FOOD_SIGN_ASSETS = [
  'pizza',
  'burger-cheese-double',
  'taco',
  'hot-dog',
  'donut-sprinkles',
];

export const BIOME_YARD_FENCE_ASSETS = {
  'pine-forest': 'fence_simple',
  'rocky-highlands': 'fence_simpleHigh',
  'managed-farmland': 'fence_planks',
  'suburban-outskirts': 'fence',
  'industrial-yard': 'fenceStraight',
};

export const VERTICAL_LANDMARK_ASSETS = [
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
  'shipping-container-a',
  'shipping-container-b',
  'shipping-container-c',
  'solar-panel-landscape-group',
  'chimney-large',
  'flagCheckers',
  'bannerTowerRed',
  'bannerTowerGreen',
  'gate-finish',
  'blaster-e',
  'bridge_stone',
  'tent_smallClosed',
  'campfire_stones',
  'tree_pineTallA',
  'log_stack',
  'rock_tallA',
  'rock_tallB',
  'stone_tallA',
  'windmill-low',
  'crop_pumpkin',
  'crops_cornStageD',
  'bench',
  'planter',
  'lantern',
  'tree-large',
];

/**
 * Return the deduplicated, sorted list of every GLB asset key referenced in
 * `BIOME_ASSETS`, `DRESSING_ASSETS`, `FOOD_SIGN_ASSETS`, `BIOME_YARD_FENCE_ASSETS`,
 * and `VERTICAL_LANDMARK_ASSETS`.
 * @returns {string[]}
 */
export function getAllBiomeAssetKeys() {
  const keys = new Set();
  for (const biome of Object.values(BIOME_ASSETS)) {
    for (const key of biome.solid) keys.add(key);
    for (const key of biome.breakables) keys.add(key);
    for (const key of biome.clutter) keys.add(key);
  }
  for (const list of Object.values(DRESSING_ASSETS)) {
    for (const key of list) keys.add(key);
  }
  for (const key of FOOD_SIGN_ASSETS) keys.add(key);
  for (const key of Object.values(BIOME_YARD_FENCE_ASSETS)) keys.add(key);
  for (const key of VERTICAL_LANDMARK_ASSETS) keys.add(key);
  return [...keys].sort();
}
