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
    npcAsset: 'character-b',
    npcName: 'Mayor Blocky',
    roadTile: 'roadStraight',
    landmarks: ['building-type-a', 'building-type-c', 'building-type-f', 'tree-large', 'lightPostModern'],
    dressing: ['fence-low', 'tree-small', 'planter', 'bench'],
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
    npcAsset: 'character-c',
    npcName: 'Turbo Tasha',
    roadTile: 'roadStraight',
    landmarks: ['grandStand', 'pitsGarage', 'billboard', 'flagCheckers', 'overheadLights'],
    dressing: ['barrierRed', 'barrierWhite', 'flagGreen', 'item-cone'],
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
    npcAsset: 'character-d',
    npcName: 'Chef Sprinkle',
    roadTile: 'roadStraight',
    landmarks: ['building-type-h', 'barrel', 'planter', 'tree-large', 'lightPostModern'],
    dressing: ['bench', 'bench-short', 'crate-small', 'tree-small'],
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
    npcAsset: 'character-e',
    npcName: 'Captain Frost',
    roadTile: 'roadStraight',
    landmarks: ['cabin-corner', 'cabin-roof-snow', 'tree-pine', 'lightPostModern', 'bench'],
    dressing: ['cabin-fence', 'bench-short', 'tree-pine', 'barrel'],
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
