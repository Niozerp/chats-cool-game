// Logic layer: the Kenney kit vocabulary as data (ticket #21). Pure, no
// three.js, no fs at import time - the generated manifest
// (public/assets/asset-index.json, rebuilt by `npm run generate:asset-index`)
// is imported as a JSON module, so the names are the manifest's, never a
// hand-copied list. CHECK_BUDGET_COMPLIANT accepts only these names, and
// the manifest's reference sizes give the prop footprints it knows.

import manifest from '../public/assets/asset-index.json';

/** @type {ReadonlySet<string>} every logical asset name the game can place */
export const KIT_VOCABULARY = Object.freeze(new Set(Object.values(manifest).flat().map((e) => e.name)));

/**
 * The footprints the manifest carries: the per-kit reference entries, in
 * meters (scripts/generate-asset-index.mjs KIT_SCALE_TARGETS). Only a few
 * names have one; every other prop falls back to NOMINAL_PROP_FOOTPRINT_M.
 * @type {Readonly<Record<string, number>>}
 */
export const KIT_FOOTPRINTS = Object.freeze(
  Object.fromEntries(
    Object.values(manifest)
      .flat()
      .filter((e) => typeof e.referenceSizeMeters === 'number')
      .map((e) => [e.name, e.referenceSizeMeters])
  )
);
