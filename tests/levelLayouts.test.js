import { describe, it, expect } from 'vitest';
import {
  streetLayout,
  parkLayout,
  roadTilesForBounds,
  roadTilesForLayout,
  validateLayout,
} from '../src/levelLayouts.js';
import { HAND_LEVELS, createWorldState, generatedLevel, nextWorldLevelIndex, advanceWorld, knownLevels, createProgress, recordLevelFinished } from '../src/levels.js';
import { BOUNDS, ROAD_TILE, props, targets, areaConfig } from '../src/streetLayout.js';

describe('streetLayout (level 1 wraps the street)', () => {
  it('reuses the street module bounds, road, props, targets and area config', () => {
    expect(streetLayout.bounds).toEqual(BOUNDS);
    expect(streetLayout.roadTile).toBe(ROAD_TILE);
    expect(streetLayout.props).toEqual(props);
    expect(streetLayout.targets).toEqual(targets);
    expect(streetLayout.areaConfig).toEqual(areaConfig);
  });
});

describe('parkLayout (level 2 content)', () => {
  it('differs from the street in layout content', () => {
    expect(parkLayout.bounds).not.toEqual(streetLayout.bounds);
    expect(parkLayout.areaConfig).not.toEqual(streetLayout.areaConfig);
    expect(parkLayout.props.length).toBeGreaterThan(0);
    // Different content means at least one prop/target asset the street
    // does not use.
    const streetNames = new Set([...streetLayout.props, ...streetLayout.targets].map((p) => p.name));
    expect(parkLayout.props.some((p) => !streetNames.has(p.name))).toBe(true);
  });

  it('keeps the puzzle vocabulary: spawn, car, puzzle target, gate', () => {
    expect(parkLayout.areaConfig.puzzleTarget.hitsNeeded).toBeGreaterThan(0);
    const gate = parkLayout.areaConfig.gate;
    expect(gate.z1).toBe(gate.z2); // gate crosses the road, like level 1's
    expect(gate.x1).not.toBe(gate.x2);
  });
});

describe('roadTilesForBounds', () => {
  it('tiles any bounds with the same seam rules as roadTilesFor', () => {
    const bounds = { minX: -5, maxX: 5, minZ: -10, maxZ: 10 };
    const tiles = roadTilesForBounds(bounds, 10, 'roadStraight');
    expect(tiles[0]).toEqual({ name: 'roadStraight', x: 0, y: 0.05, z: -5, rotY: 0 });
    for (const t of tiles) {
      expect(t.name).toBe('roadStraight');
      expect(t.y).toBe(0.05); // ground-contact lift
    }
    expect(tiles[tiles.length - 1].z).toBeGreaterThan(10 - 10);
    expect(tiles[tiles.length - 1].z).toBeLessThan(10 + 10);
  });

  it('roadTilesForLayout uses the layout own bounds and road tile', () => {
    const tiles = roadTilesForLayout(parkLayout, 12);
    expect(tiles[0].name).toBe(parkLayout.roadTile);
    expect(tiles[0].z).toBe(parkLayout.bounds.minZ + 6);
  });
});

describe('validateLayout', () => {
  it('accepts both shipped layouts', () => {
    expect(validateLayout(streetLayout)).toEqual([]);
    expect(validateLayout(parkLayout)).toEqual([]);
  });

  it('rejects a layout missing its bounds', () => {
    const { bounds, ...rest } = streetLayout;
    expect(validateLayout(rest)).toContain('bounds: missing');
  });

  it('rejects unordered bounds', () => {
    const bad = { ...parkLayout, bounds: { ...parkLayout.bounds, minX: 10, maxX: -10 } };
    expect(validateLayout(bad)).toContain('bounds: minX must be < maxX');
  });

  it('rejects a prop without a name or position', () => {
    expect(validateLayout({ ...parkLayout, props: [{ x: 0, z: 0 }] })).toContain('props[0]: name missing');
    expect(validateLayout({ ...parkLayout, props: [{ name: 'tree' }] })).toContain('props[0]: x/z missing');
  });

  it('allows props to decorate beyond the playable bounds (like the street houses)', () => {
    const bad = { ...parkLayout, props: [{ name: 'tree', x: 999, z: 0 }] };
    expect(validateLayout(bad)).toEqual([]);
  });

  it('rejects a target outside the bounds', () => {
    const bad = { ...parkLayout, targets: [{ name: 'target-large', x: 0, z: 999 }] };
    expect(validateLayout(bad)).toContain('targets[0]: outside bounds');
  });

  it('rejects spawns outside the bounds', () => {
    const bad = {
      ...parkLayout,
      areaConfig: {
        ...parkLayout.areaConfig,
        playerSpawn: { x: 0, z: 999 },
      },
    };
    expect(validateLayout(bad)).toContain('playerSpawn: outside bounds');
  });

  it('surfaces area-config errors', () => {
    const bad = { ...parkLayout, areaConfig: {} };
    const errors = validateLayout(bad);
    expect(errors.some((e) => e.startsWith('areaConfig:'))).toBe(true);
  });
});

describe('LEVELS', () => {
  const world1 = advanceWorld(createWorldState(), 1, generatedLevel(createWorldState(), 1));
  const levels1 = knownLevels(world1);

  it('level-1 is first and hand-authored; generation starts at level-2 (ticket #22)', () => {
    expect(levels1.length).toBeGreaterThan(1);
    expect(levels1[0].id).toBe('level-1');
    expect(typeof levels1[0].title).toBe('string');
    expect(levels1[1].id).toBe('level-2');
    expect(levels1[1].spine).toBeDefined(); // generated chain
  });

  it('level-1 wraps the street layout', () => {
    expect(HAND_LEVELS[0].layout).toEqual(streetLayout);
    expect(HAND_LEVELS[0].config).toEqual(streetLayout.areaConfig);
  });

  it('every single-Area level passes layout validation', () => {
    for (const lvl of levels1.filter((l) => !l.spine)) {
      expect(validateLayout(lvl.layout)).toEqual([]);
    }
  });

  it('finishing level-1 unlocks level-2 through the existing progress logic', () => {
    const p = recordLevelFinished(createProgress(levels1), levels1, 'level-1');
    expect(p.unlocked).toContain('level-2');
    expect(p.completed).toContain('level-1');
  });

  it('level-2 stays locked until level-1 is finished', () => {
    const p = createProgress(levels1);
    expect(p.unlocked).toEqual(['level-1']);
    const skipped = recordLevelFinished(p, levels1, 'level-2');
    expect(skipped.unlocked).toEqual(['level-1']);
    expect(skipped.completed).toEqual([]);
  });
});
