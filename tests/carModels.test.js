import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CAR_MODEL_BY_ARCHETYPE, carModelAssetForStats } from '../src/assets/carModels.js';
import { ARCHETYPE_ORDER, BASE_CAR_STATS, CAR_VARIANTS, carStatsForOwned } from '../src/game/carModel.js';

const manifest = JSON.parse(readFileSync(new URL('../assets-src/asset-index.json', import.meta.url), 'utf8'));
const assetNames = new Set(Object.values(manifest).flat().map((e) => e.name));

describe('CAR_MODEL_BY_ARCHETYPE', () => {
  it('covers base plus every archetype', () => {
    expect(Object.keys(CAR_MODEL_BY_ARCHETYPE).sort()).toEqual(['base', ...ARCHETYPE_ORDER].sort());
  });

  it('every mapped asset exists in the manifest', () => {
    for (const name of Object.values(CAR_MODEL_BY_ARCHETYPE)) {
      expect(assetNames.has(name), `missing from manifest: ${name}`).toBe(true);
    }
  });
});

describe('carModelAssetForStats', () => {
  it('base stats map to the starter model', () => {
    expect(carModelAssetForStats(BASE_CAR_STATS)).toBe('vehicle-suv');
    expect(carModelAssetForStats(carStatsForOwned(0))).toBe('vehicle-suv');
  });

  it('each earned variant maps to its archetype model', () => {
    expect(carModelAssetForStats(carStatsForOwned(1))).toBe(CAR_MODEL_BY_ARCHETYPE.fast);
    expect(carModelAssetForStats(carStatsForOwned(2))).toBe(CAR_MODEL_BY_ARCHETYPE.heavy);
    expect(carModelAssetForStats(carStatsForOwned(3))).toBe(CAR_MODEL_BY_ARCHETYPE.drifty);
    expect(carModelAssetForStats(carStatsForOwned(4))).toBe(CAR_MODEL_BY_ARCHETYPE.ram);
    expect(carModelAssetForStats(carStatsForOwned(5))).toBe(CAR_MODEL_BY_ARCHETYPE.turbo);
    expect(carModelAssetForStats(carStatsForOwned(99))).toBe(CAR_MODEL_BY_ARCHETYPE.turbo);
  });

  it('variant stat objects keep their archetype model (variants are stat-only)', () => {
    for (const variant of Object.values(CAR_VARIANTS)) {
      expect(carModelAssetForStats(variant)).toBe(CAR_MODEL_BY_ARCHETYPE[variant.archetype]);
    }
  });
});
