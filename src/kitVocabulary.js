// Logic layer: the Kenney kit vocabulary as data (ticket #21). Pure, no
// three.js, no fs at import time. The names come from the generated manifest
// (public/assets/asset-index.json, rebuilt by `npm run generate:asset-index`)
// through src/kitVocabulary.json - a derived file the same generator run
// writes, so the vocabulary is the manifest's, never a hand-copied list.
// tests/kitVocabulary.test.js pins the two together. CHECK_BUDGET_COMPLIANT
// accepts only these names, and the manifest's reference sizes give the
// prop footprints the sightline check knows.

import vocabulary from './kitVocabulary.json';

/** @type {ReadonlySet<string>} every logical asset name the game can place */
export const KIT_VOCABULARY = Object.freeze(new Set(vocabulary.names));

/**
 * The footprints the manifest carries: the per-kit reference entries, in
 * meters (scripts/generate-asset-index.mjs KIT_SCALE_TARGETS). Only a few
 * names have one; every other prop falls back to NOMINAL_PROP_FOOTPRINT_M.
 * @type {Readonly<Record<string, number>>}
 */
export const KIT_FOOTPRINTS = Object.freeze({ ...vocabulary.footprints });
