import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { KIT_VOCABULARY, KIT_FOOTPRINTS } from '../src/kitVocabulary.js';
import { NOMINAL_PROP_FOOTPRINT_M } from '../src/proceduralRules.js';

// The vocabulary is DERIVED from the generated manifest, never hand-copied:
// these tests read public/assets/asset-index.json directly and compare.
const manifest = JSON.parse(
  readFileSync(new URL('../public/assets/asset-index.json', import.meta.url), 'utf8')
);

describe('kit vocabulary', () => {
  it('is exactly the set of logical asset names in the generated manifest', () => {
    const names = new Set(Object.values(manifest).flat().map((e) => e.name));
    expect([...KIT_VOCABULARY].sort()).toEqual([...names].sort());
    expect(KIT_VOCABULARY.size).toBeGreaterThan(100);
  });

  it('covers every Kenney kit name the hand-authored layouts place', () => {
    for (const name of ['roadStraight', 'tree-large', 'tree-small', 'building-type-a', 'building-type-c', 'fence']) {
      expect(KIT_VOCABULARY.has(name), name).toBe(true);
    }
    expect(KIT_VOCABULARY.has('invented-prop-21')).toBe(false);
  });

  it('carries the manifest reference sizes as the footprints it knows, and is frozen', () => {
    const refs = {};
    for (const entries of Object.values(manifest)) {
      for (const e of entries) if (e.referenceSizeMeters !== undefined) refs[e.name] = e.referenceSizeMeters;
    }
    expect(KIT_FOOTPRINTS).toEqual(refs);
    expect(KIT_FOOTPRINTS.roadStraight).toBe(12);
    expect(KIT_FOOTPRINTS['building-type-a']).toBe(7);
    expect(Object.isFrozen(KIT_VOCABULARY)).toBe(true);
    expect(Object.isFrozen(KIT_FOOTPRINTS)).toBe(true);
  });

  it('documents the nominal footprint used for props the manifest has no size for', () => {
    expect(NOMINAL_PROP_FOOTPRINT_M).toBeGreaterThan(0);
    expect(NOMINAL_PROP_FOOTPRINT_M).toBeLessThanOrEqual(3);
  });
});
