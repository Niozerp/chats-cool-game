import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BOUNDS, ROAD_TILE, ROAD_TILE_M, roadTilesFor } from '../src/streetLayout.js';

// Road spacing has ONE source of truth: the generator's KIT_SCALE_TARGETS
// targetMeters, emitted as referenceSizeMeters on the roadStraight manifest
// entry. These tests pin both ends of that contract.
describe('roadTilesFor', () => {
  it('tiles the full z span of BOUNDS with seamless spacing', () => {
    const spacing = 12;
    const tiles = roadTilesFor(spacing);
    expect(tiles.length).toBeGreaterThan(0);
    // Every tile is a road tile on the centerline at ground-lift height.
    for (const t of tiles) {
      expect(t.name).toBe(ROAD_TILE);
      expect(t.x).toBe(0);
      expect(t.y).toBe(0.05);
      expect(t.rotY).toBe(0);
    }
    // Tiles advance by exactly one spacing; centers sit mid-tile.
    expect(tiles[0].z).toBe(BOUNDS.minZ + spacing / 2);
    for (let i = 1; i < tiles.length; i++) {
      expect(tiles[i].z - tiles[i - 1].z).toBeCloseTo(spacing, 10);
    }
    // The strip covers up to maxZ: the last tile's center lands within one
    // spacing of it (may sit past maxZ, matching the pre-existing layout).
    expect(tiles[tiles.length - 1].z).toBeLessThan(BOUNDS.maxZ + spacing);
    expect(tiles[tiles.length - 1].z).toBeGreaterThan(BOUNDS.maxZ - spacing);
  });

  it('tiles a custom bounds box, so each Area carries its own road', () => {
    const tiles = roadTilesFor(12, { minX: -10, maxX: 10, minZ: 16, maxZ: 52 });
    expect(tiles.map((t) => t.z)).toEqual([22, 34, 46]);
    expect(tiles.every((t) => t.x === 0 && t.name === ROAD_TILE)).toBe(true);
  });

  it('scales the tile count with the spacing', () => {
    const wide = roadTilesFor(40);
    expect(wide).toEqual([
      { name: ROAD_TILE, x: 0, y: 0.05, z: BOUNDS.minZ + 20, rotY: 0 },
    ]);
  });
});

describe('generated manifest road spacing source', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/assets/asset-index.json', import.meta.url), 'utf8')
  );

  it('carries referenceSizeMeters on the roadStraight entry', () => {
    const entry = manifest['racing-kit'].find((e) => e.name === ROAD_TILE);
    expect(entry).toBeDefined();
    expect(entry.referenceSizeMeters).toBe(12);
    // Area configs tile their road from ROAD_TILE_M as plain data; it must
    // stay the manifest's tile span or seams open between chunks.
    expect(ROAD_TILE_M).toBe(entry.referenceSizeMeters);
  });
});
