import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectUsedAssetNames } from '../scripts/standaloneAssets.mjs';
import { createAssetIndex } from '../src/assets/assetIndex.js';
import {
  BIOME_ASSETS,
  BIOME_IDS,
  DRESSING_ASSETS,
  getAllBiomeAssetKeys,
} from '../src/assets/biomeAssets.js';

const ROOT = join(import.meta.dirname, '..');
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, 'assets-src', 'asset-index.json'), 'utf8'),
);
const ASSET_INDEX = createAssetIndex(MANIFEST);

const EXPECTED_BIOMES = [
  'pine-forest',
  'rocky-highlands',
  'managed-farmland',
  'suburban-outskirts',
  'industrial-yard',
];

const EXPECTED_DRESSING = ['road', 'town', 'restaurant', 'farmhouse'];

const FORBIDDEN_PROP_PATTERN =
  /(snow|christmas|xmas|santa|candy-cane|gingerbread|wreath|present|reindeer|nutcracker|sock-|festivus|hanukkah|kwanzaa|decorated|sled|lights-|ramp|looping)/i;

const COLLIDING_BARE_NAMES = new Set(['grass', 'smoke', 'tree']);

describe('Kenney Nature Kit and City Kit (Industrial) manifest entries', () => {
  it('indexes both nature-kit and city-kit-industrial with normalized scale factors', () => {
    expect(MANIFEST['nature-kit']?.length ?? 0).toBeGreaterThan(200);
    expect(MANIFEST['city-kit-industrial']?.length ?? 0).toBeGreaterThan(20);

    const pine = ASSET_INDEX.resolve('tree_pineDefaultA');
    expect(pine.path).toBe('assets/nature-kit/tree_pineDefaultA.glb');
    expect(pine.scale).toBeGreaterThan(1);
    expect(pine.referenceSizeMeters).toBe(6.5);

    const warehouse = ASSET_INDEX.resolve('building-a');
    expect(warehouse.path).toBe('assets/city-kit-industrial/building-a.glb');
    expect(warehouse.scale).toBeGreaterThan(1);
    expect(warehouse.referenceSizeMeters).toBe(9);
  });
});

describe('curated Biome asset catalog', () => {
  it('populates all 5 Biomes across solid, breakables, and clutter tiers', () => {
    expect(BIOME_IDS).toEqual(EXPECTED_BIOMES);
    for (const biomeId of EXPECTED_BIOMES) {
      const entry = BIOME_ASSETS[biomeId];
      expect(entry, `missing biome ${biomeId}`).toBeDefined();
      expect(entry.id).toBe(biomeId);
      expect(typeof entry.name).toBe('string');
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.solid.length, `${biomeId}.solid`).toBeGreaterThan(0);
      expect(entry.breakables.length, `${biomeId}.breakables`).toBeGreaterThan(0);
      expect(entry.clutter.length, `${biomeId}.clutter`).toBeGreaterThan(0);
    }
  });

  it('populates Road, Town, Restaurant, and Farmhouse dressing categories', () => {
    for (const category of EXPECTED_DRESSING) {
      expect(DRESSING_ASSETS[category]?.length ?? 0, `dressing.${category}`).toBeGreaterThan(0);
    }
  });

  it('resolves every catalog asset key in asset-index.json and discovers it statically for standalone builds', () => {
    const keys = getAllBiomeAssetKeys();
    expect(keys.length).toBeGreaterThan(50);

    for (const key of keys) {
      const resolved = ASSET_INDEX.resolve(key);
      expect(resolved.path, `resolved path for ${key}`).toMatch(/^assets\//);
      expect(resolved.scale, `resolved scale for ${key}`).toBeGreaterThan(0);
    }

    const used = collectUsedAssetNames(join(ROOT, 'src'), MANIFEST);
    const missingFromStandalone = keys.filter((k) => !used.has(k));
    expect(missingFromStandalone).toEqual([]);
  });

  it('uses assets from both new Kenney kits (nature-kit and city-kit-industrial)', () => {
    const keys = getAllBiomeAssetKeys();
    const resolvedPaths = keys.map((k) => ASSET_INDEX.resolve(k).path);
    expect(resolvedPaths.some((p) => p.startsWith('assets/nature-kit/'))).toBe(true);
    expect(resolvedPaths.some((p) => p.startsWith('assets/city-kit-industrial/'))).toBe(true);
  });

  it('excludes Christmas/snow-only holiday props, jump ramps, and colliding bare asset names', () => {
    const keys = getAllBiomeAssetKeys();
    const forbidden = keys.filter((k) => FORBIDDEN_PROP_PATTERN.test(k));
    const colliding = keys.filter((k) => COLLIDING_BARE_NAMES.has(k));
    expect(forbidden).toEqual([]);
    expect(colliding).toEqual([]);
  });
});
