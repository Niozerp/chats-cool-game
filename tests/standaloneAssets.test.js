import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectUsedAssetNames } from '../scripts/standaloneAssets.mjs';
import { BIOME_ASSETS, DRESSING_ASSETS } from '../src/assets/biomeAssets.js';
import { BREAKABLE_PROP_ASSETS } from '../src/game/breakables.js';
import { CAR_MODELS } from '../src/assets/carModels.js';
import { FOUND_GUN_PEDESTAL_ASSET } from '../src/game/foundGuns.js';
import { COUNTRYSIDE_PROP_ASSETS, TOWN_BUILDING_ASSETS } from '../src/game/planetGenerator.js';
import { GUN_CATALOG } from '../src/game/shop.js';

const ROOT = join(import.meta.dirname, '..');
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, 'assets-src', 'asset-index.json'), 'utf8'),
);
const ALL_MANIFEST_NAMES = new Set(
  Object.values(MANIFEST).flat().map((e) => e.name),
);

function flattenStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) flattenStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) flattenStrings(v, out);
  }
  return out;
}

describe('standalone asset bundling', () => {
  it('embeds every asset referenced by Guns, Cars, Towns, Countryside, Breakables, Found Guns, and Biomes', () => {
    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);
    const required = new Set([
      ...GUN_CATALOG.map((g) => g.asset),
      ...flattenStrings(CAR_MODELS),
      ...flattenStrings(TOWN_BUILDING_ASSETS),
      ...flattenStrings(COUNTRYSIDE_PROP_ASSETS),
      ...flattenStrings(BREAKABLE_PROP_ASSETS),
      ...flattenStrings(
        Object.values(BIOME_ASSETS).map((b) => [b.solid, b.breakables, b.clutter]),
      ),
      ...flattenStrings(DRESSING_ASSETS),
      FOUND_GUN_PEDESTAL_ASSET,
    ]);

    const missingFromManifest = [...required].filter((k) => !ALL_MANIFEST_NAMES.has(k));
    const missingFromStandalone = [...required].filter((k) => !used.has(k));

    expect(missingFromManifest).toEqual([]);
    expect(missingFromStandalone).toEqual([]);
  });
});
