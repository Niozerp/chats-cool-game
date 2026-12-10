// Logic layer: which Kenney Toy Car Kit model renders for each Car
// archetype. Pure and headless. The Starter (base) car is vehicle-suv, the
// three archetypes each get their own body; earned variants (ticket #23)
// are stat-only and keep their archetype's model, so the mapping is keyed
// by archetype, never by owned count.

/**
 * Logical asset names from the generated manifest
 * (public/assets/asset-index.json). Each entry must exist there.
 */
export const CAR_MODEL_BY_ARCHETYPE = {
  base: 'vehicle-suv',
  fast: 'vehicle-speedster',
  heavy: 'vehicle-monster-truck',
  drifty: 'vehicle-vintage-racer',
};

/**
 * The asset name for a car-stats object (see carModel.js
 * carStatsForOwned). Base stats carry archetype null and map to 'base'.
 * @param {{ archetype: string | null }} stats
 * @returns {string} logical asset name for the car body
 */
export function carModelAssetForStats(stats) {
  return CAR_MODEL_BY_ARCHETYPE[stats?.archetype ?? 'base'] ?? CAR_MODEL_BY_ARCHETYPE.base;
}
