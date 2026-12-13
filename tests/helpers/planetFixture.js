import { createPlanet } from '../../src/game/planet.js';
import { generatePlanetLayout } from '../../src/game/planetGenerator.js';
import { PLANET_RADIUS } from '../../src/game/sphere.js';
import { createTerrain, setTerrainPads } from '../../src/game/terrain.js';

const planetCache = new Map();
const terrainLayoutCache = new Map();

function cacheKey(seed, options) {
  if (!options) return `${seed}`;
  const keys = Object.keys(options).sort();
  const normalized = {};
  for (const k of keys) normalized[k] = options[k];
  return JSON.stringify([seed, normalized]);
}

/**
 * Cached read-only Planet fixture for unit tests.
 * Do NOT use in tests that mutate planet/layout or assert fresh determinism across two builds.
 */
export function getCachedPlanet(seed, options = {}) {
  const key = cacheKey(seed, options);
  if (!planetCache.has(key)) {
    planetCache.set(key, createPlanet({ ...options, seed }));
  }
  return planetCache.get(key);
}

/**
 * Cached read-only { terrain, layout } fixture with flattened Town pads applied.
 */
export function getCachedTerrainLayout(seed, radius = PLANET_RADIUS) {
  const key = `${seed}:${radius}`;
  if (!terrainLayoutCache.has(key)) {
    const terrain = createTerrain(seed, radius);
    const layout = generatePlanetLayout(seed, terrain, radius);
    setTerrainPads(terrain, layout.pads);
    terrainLayoutCache.set(key, { terrain, layout });
  }
  return terrainLayoutCache.get(key);
}
