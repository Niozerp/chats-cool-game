import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CAR_GUN_ASSET, CAR_GUN_NOSE_OFFSET, CAR_GUN_HEIGHT } from '../src/assets/carModels.js';

const manifest = JSON.parse(readFileSync(new URL('../assets-src/asset-index.json', import.meta.url), 'utf8'));
const assetNames = new Set(Object.values(manifest).flat().map((e) => e.name));

describe('car gun mount (ticket #32)', () => {
  it('uses a blaster-kit asset that exists in the manifest', () => {
    expect(CAR_GUN_ASSET).toMatch(/^blaster-/);
    expect(assetNames.has(CAR_GUN_ASSET), `missing from manifest: ${CAR_GUN_ASSET}`).toBe(true);
  });

  it('mounts the gun ahead of the car center, above ground', () => {
    expect(CAR_GUN_NOSE_OFFSET).toBeGreaterThan(0);
    expect(CAR_GUN_HEIGHT).toBeGreaterThan(0);
  });
});
