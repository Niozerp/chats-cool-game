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

// Car-mounted gun (ticket #32): one Blaster Kit model on the car's nose.
// The mount lives in scene space (meters), not inside carObj, because the
// blaster kit's manifest scale differs from the toy-car kit's.
export const CAR_GUN_ASSET = 'blaster-l';
export const CAR_GUN_NOSE_OFFSET = 1.35; // meters forward of the car center
export const CAR_GUN_HEIGHT = 0.55; // meters above the ground plane

// Car gun arc (ticket #33): from the car the aim stick steers the gun only
// inside this half-arc relative to the heading, so the drift still shapes
// where shots can go (drifting is aiming - IDENTITY.md pillar 2).
export const CAR_GUN_ARC = Math.PI / 3; // ±60°

/**
 * Clamp an aim yaw offset into the car gun arc.
 * @param {number} rel yaw relative to the car heading (rad)
 * @returns {number} rel clamped to [-CAR_GUN_ARC, CAR_GUN_ARC]
 */
export function clampGunArc(rel) {
  return Math.min(CAR_GUN_ARC, Math.max(-CAR_GUN_ARC, rel));
}
