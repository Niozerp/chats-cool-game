// Logic layer: story campaign, biomes, NPCs, and middle-school-friendly narrative beats.
// Pure, deterministic, no three.js and no DOM.

/**
 * Four distinct toy-box biomes using all 8 Kenney asset kits.
 */
export const BIOMES = [
  {
    id: 'suburbs',
    name: 'Sunny Suburbs',
    skyColor: 0x87ceeb,
    fogColor: 0xaadcf5,
    groundColor: '#7aa35c',
    hillColor: '#5c8a47',
    ridgeColor: '#487338',
    hedgeColor: '#3f7634',
    npcAsset: 'character-b',
    npcName: 'Mayor Blocky',
    roadTile: 'roadStraight',
    borderAsset: 'fence',
    borderStep: 4,
    landmarks: ['building-type-a', 'building-type-c', 'building-type-f', 'building-type-h'],
    dressing: ['tree-large', 'tree-small', 'planter', 'lightPostModern', 'bench'],
    foodPickup: 'burger',
    introLines: [
      'Welcome to Sunny Suburbs! Giggle-Bot locked the block-party gates — blast the switches to open them!',
      'Mayor Blocky here! Hop in a toy car or aim on foot to unlock the next street.',
      'The neighbors are cheering for you! Solve each street puzzle to keep the parade rolling.',
    ],
    completeLines: [
      'Street cleared! The whole block is cheering!',
      'Awesome driving and sharp shooting! Ready for the next neighborhood?',
    ],
  },
  {
    id: 'raceway',
    name: 'Stunt Raceway',
    skyColor: 0xffc87c,
    fogColor: 0xffd9a0,
    groundColor: '#8ba858',
    hillColor: '#6f9247',
    ridgeColor: '#547338',
    hedgeColor: '#4d6f35',
    npcAsset: 'character-c',
    npcName: 'Turbo Tasha',
    roadTile: 'roadStraight',
    borderAsset: 'barrierRed',
    borderAlt: 'barrierWhite',
    borderStep: 3.4,
    skylineOffset: 18.5,
    landmarks: ['grandStand', 'pitsGarage', 'billboard'],
    dressing: ['item-cone', 'lightPostModern', 'flagCheckers', 'flagGreen'],
    foodPickup: 'donut-sprinkles',
    introLines: [
      'Turbo Tasha on the mic! Hit the stunt ramps and drift-shoot the targets to win the trophy!',
      'Time for big air! Launch off the ramps and blast the glowing gates.',
      'Keep your drift smooth and your blaster steady — the crowd loves a stunt!',
    ],
    completeLines: [
      'Checkered flag! That was a legendary stunt run!',
      'The grandstands went wild! On to the next circuit!',
    ],
  },
  {
    id: 'snack-plaza',
    name: 'Snack Plaza',
    skyColor: 0x9be7ff,
    fogColor: 0xc9f2ff,
    groundColor: '#8bb868',
    hillColor: '#67994e',
    ridgeColor: '#4d7c3c',
    hedgeColor: '#428037',
    npcAsset: 'character-d',
    npcName: 'Chef Sprinkle',
    roadTile: 'roadStraight',
    borderAsset: 'fence',
    borderStep: 4,
    landmarks: ['building-type-h', 'building-type-c', 'building-type-a', 'building-type-f'],
    dressing: ['tree-large', 'planter', 'bench', 'barrel', 'lightPostModern', 'tree-small'],
    foodPickup: 'pizza',
    introLines: [
      'Chef Sprinkle needs help! Giggle-Bot hid the party snacks — grab them and unlock the plaza!',
      'Order up! Blast the crates, snag the treats, and open the festival gate.',
      'Nothing beats a toy-car snack run! Watch for sequence switches along the avenue.',
    ],
    completeLines: [
      'Delicious! Every snack is back on the party table!',
      'Five-star delivery! Chef Sprinkle salutes you!',
    ],
  },
  {
    id: 'winter',
    name: 'Winter Wonderland',
    skyColor: 0xa6c8ff,
    fogColor: 0xd8e8ff,
    groundColor: '#dfe9f3',
    hillColor: '#cbdced',
    ridgeColor: '#b0c9e0',
    hedgeColor: '#2d5c40',
    npcAsset: 'character-e',
    npcName: 'Captain Frost',
    roadTile: 'roadStraight',
    borderAsset: 'cabin-fence',
    borderScale: 3.4,
    borderStep: 3.6,
    landmarks: ['building-type-h', 'building-type-a', 'tree-pine'],
    dressing: ['tree-pine', 'lightPostModern', 'bench', 'barrel'],
    foodPickup: 'cake-birthday',
    introLines: [
      'Captain Frost reporting! The snow cabins are snowed in — drift through and open the holiday gates!',
      'Watch those icy drifts! Use your blaster and ramps to light up Winter Wonderland.',
      'Hot cocoa awaits past the final gate! Solve the puzzles to warm up the village.',
    ],
    completeLines: [
      'Holiday magic restored! Winter Wonderland is glowing!',
      'Coolest driver in the snow! Next adventure unlocked!',
    ],
  },
];

/**
 * Deterministic story beat and biome for any levelIndex (0 = tutorial, >=1 = procedural).
 * @param {number} levelIndex
 * @param {string|number} [seed]
 */
export function storyForLevel(levelIndex, seed = 'default') {
  const idx = Math.max(0, Math.floor(levelIndex));
  const biome = BIOMES[idx % BIOMES.length];
  const seedStr = String(seed);
  let hash = idx * 31;
  for (let i = 0; i < seedStr.length; i++) hash = (hash * 33 + seedStr.charCodeAt(i)) >>> 0;
  const intro = biome.introLines[hash % biome.introLines.length];
  const complete = biome.completeLines[(hash >>> 3) % biome.completeLines.length];
  const chapter = idx + 1;
  return {
    chapter,
    biome,
    title: idx === 0 ? 'Chapter 1: The Street' : `Chapter ${chapter}: ${biome.name}`,
    npcName: biome.npcName,
    npcAsset: biome.npcAsset,
    introLine: intro,
    completeLine: complete,
  };
}
