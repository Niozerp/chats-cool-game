// Logic layer: seeded 5-Biome spherical field with smooth blend weights and
// daytime toy-box ground palettes (spec #86, ticket #88).
// Pure, zero three.js or DOM dependencies.

import { BIOME_IDS, BIOME_YARD_FENCE_ASSETS } from '../assets/biomeAssets.js';
import { PLANET_RADIUS, localFrame, normalize } from './sphere.js';
import { mulberry32 } from './terrain.js';

export { BIOME_IDS };

/** Number of spherical Voronoi sites partitioning the Planet (~350 to 500 m regions). */
export const BIOME_REGION_SITE_COUNT = 200;
/** Width in meters of the smooth Biome-to-Biome ground blending band. */
export const BIOME_BLEND_WIDTH_METERS = 80;

const BIOME_SEED_SALT = 0x4b1d9e37;
const FIELD_CACHE_LIMIT = 8;

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexToLinearRgb(hex) {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const r = srgbChannelToLinear(((n >> 16) & 255) / 255);
  const g = srgbChannelToLinear(((n >> 8) & 255) / 255);
  const b = srgbChannelToLinear((n & 255) / 255);
  return { r, g, b };
}

/**
 * Canonical definitions for the 5 daytime toy-box Biomes.
 * `groundHex` is the sRGB palette swatch; `groundLinearRgb` is the linear RGB
 * written to Three.js vertex colors (multiplied with a neutral ground texture).
 */
export const BIOME_DEFINITIONS = {
  'pine-forest': {
    id: 'pine-forest',
    name: 'Pine Forest',
    groundHex: '#4f7f40',
    groundLinearRgb: hexToLinearRgb('#4f7f40'),
    targetProps: { min: 115, max: 150 },
    tierWeights: { solid: 0.36, breakable: 0.10, clutter: 0.54 },
    fenceAsset: BIOME_YARD_FENCE_ASSETS['pine-forest'],
    restaurantSignAsset: 'burger-cheese-double',
    restaurantMarquee: 'PINE RIDGE GRILL',
    landmarkTheme: 'ranger-lookout',
    weather: Object.freeze({
      id: 'forest-pollen',
      label: 'Pine Pollen & Needles',
      colorHex: 0xd9f99d,
      accentHex: 0x86efac,
      driftSpeed: 1.8,
      fallSpeed: 0.65,
      size: 0.16,
      opacity: 0.42,
      swayFreq: 1.4,
      swayAmp: 0.85,
      altersCarPhysics: false,
      reducesVisibility: false,
    }),
  },
  'rocky-highlands': {
    id: 'rocky-highlands',
    name: 'Rocky Highlands',
    groundHex: '#b2a184',
    groundLinearRgb: hexToLinearRgb('#b2a184'),
    targetProps: { min: 95, max: 130 },
    tierWeights: { solid: 0.36, breakable: 0.11, clutter: 0.53 },
    fenceAsset: BIOME_YARD_FENCE_ASSETS['rocky-highlands'],
    restaurantSignAsset: 'taco',
    restaurantMarquee: 'MESA TACO CANTINA',
    landmarkTheme: 'canyon-arch',
    weather: Object.freeze({
      id: 'highland-dust',
      label: 'Highland Dust Motes',
      colorHex: 0xfde68a,
      accentHex: 0xfdba74,
      driftSpeed: 3.1,
      fallSpeed: 0.25,
      size: 0.14,
      opacity: 0.36,
      swayFreq: 1.1,
      swayAmp: 1.1,
      altersCarPhysics: false,
      reducesVisibility: false,
    }),
  },
  'managed-farmland': {
    id: 'managed-farmland',
    name: 'Managed Farmland',
    groundHex: '#ccb65e',
    groundLinearRgb: hexToLinearRgb('#ccb65e'),
    targetProps: { min: 100, max: 135 },
    tierWeights: { solid: 0.30, breakable: 0.14, clutter: 0.56 },
    fenceAsset: BIOME_YARD_FENCE_ASSETS['managed-farmland'],
    restaurantSignAsset: 'hot-dog',
    restaurantMarquee: 'HARVEST DOG STAND',
    landmarkTheme: 'windmill-farm',
    weather: Object.freeze({
      id: 'farmland-breeze',
      label: 'Golden Chaff Breeze',
      colorHex: 0xfef08a,
      accentHex: 0xfcd34d,
      driftSpeed: 2.6,
      fallSpeed: 0.35,
      size: 0.15,
      opacity: 0.4,
      swayFreq: 1.6,
      swayAmp: 1.0,
      altersCarPhysics: false,
      reducesVisibility: false,
    }),
  },
  'suburban-outskirts': {
    id: 'suburban-outskirts',
    name: 'Suburban Outskirts',
    groundHex: '#7aa35c',
    groundLinearRgb: hexToLinearRgb('#7aa35c'),
    targetProps: { min: 95, max: 130 },
    tierWeights: { solid: 0.32, breakable: 0.13, clutter: 0.55 },
    fenceAsset: BIOME_YARD_FENCE_ASSETS['suburban-outskirts'],
    restaurantSignAsset: 'pizza',
    restaurantMarquee: 'ORBIT SLICE KITCHEN',
    landmarkTheme: 'pocket-park',
    weather: Object.freeze({
      id: 'suburban-blossom',
      label: 'Warm Blossom Breeze',
      colorHex: 0xfbcfe8,
      accentHex: 0xfef3c7,
      driftSpeed: 2.0,
      fallSpeed: 0.5,
      size: 0.16,
      opacity: 0.42,
      swayFreq: 1.8,
      swayAmp: 0.9,
      altersCarPhysics: false,
      reducesVisibility: false,
    }),
  },
  'industrial-yard': {
    id: 'industrial-yard',
    name: 'Industrial Yard',
    groundHex: '#969ca3',
    groundLinearRgb: hexToLinearRgb('#969ca3'),
    targetProps: { min: 90, max: 125 },
    tierWeights: { solid: 0.32, breakable: 0.18, clutter: 0.50 },
    fenceAsset: BIOME_YARD_FENCE_ASSETS['industrial-yard'],
    restaurantSignAsset: 'donut-sprinkles',
    restaurantMarquee: 'TURBO DONUT DEPOT',
    landmarkTheme: 'industrial-expressway',
    weather: Object.freeze({
      id: 'industrial-steam',
      label: 'Foundry Mist & Wisps',
      colorHex: 0xe2e8f0,
      accentHex: 0xfdba74,
      driftSpeed: 2.2,
      fallSpeed: -0.45,
      size: 0.18,
      opacity: 0.34,
      swayFreq: 0.9,
      swayAmp: 0.7,
      altersCarPhysics: false,
      reducesVisibility: false,
    }),
  },
};

/**
 * Return the canonical Biome identity definition (fence flavor, Food Kit sign,
 * landmark theme, and atmospheric weather recipe).
 * @param {string} biomeId
 */
export function getBiomeIdentity(biomeId) {
  return BIOME_DEFINITIONS[biomeId] ?? BIOME_DEFINITIONS['suburban-outskirts'];
}

const BIOME_COUNT = BIOME_IDS.length;
const BIOME_RGB_LIST = BIOME_IDS.map((id) => BIOME_DEFINITIONS[id].groundLinearRgb);

const fieldCache = new Map();

function randomRotationBasis(rand) {
  // Random unit vector u1 via uniform spherical coordinates.
  const z1 = rand() * 2 - 1;
  const t1 = rand() * Math.PI * 2;
  const r1 = Math.sqrt(Math.max(0, 1 - z1 * z1));
  const u1 = { x: Math.cos(t1) * r1, y: z1, z: Math.sin(t1) * r1 };
  const frame = localFrame(u1);
  const spin = rand() * Math.PI * 2;
  const c = Math.cos(spin);
  const s = Math.sin(spin);
  const u2 = {
    x: frame.forward.x * c + frame.right.x * s,
    y: frame.forward.y * c + frame.right.y * s,
    z: frame.forward.z * c + frame.right.z * s,
  };
  const u3 = {
    x: frame.right.x * c - frame.forward.x * s,
    y: frame.right.y * c - frame.forward.y * s,
    z: frame.right.z * c - frame.forward.z * s,
  };
  return { u1, u2, u3 };
}

function buildBiomeField(seed) {
  const normalizedSeed = Math.trunc(Number(seed)) >>> 0;
  const cached = fieldCache.get(normalizedSeed);
  if (cached) return cached;

  const rand = mulberry32((normalizedSeed ^ BIOME_SEED_SALT) >>> 0);
  const { u1, u2, u3 } = randomRotationBasis(rand);

  // Balanced biome deck: equal count of sites per Biome so all 5 Biomes always
  // cover balanced regions of the Planet on every Seed.
  const deck = new Uint8Array(BIOME_REGION_SITE_COUNT);
  for (let i = 0; i < BIOME_REGION_SITE_COUNT; i++) {
    deck[i] = i % BIOME_COUNT;
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }

  const golden = Math.PI * (3 - Math.sqrt(5));
  const meanSpacingRad = Math.sqrt((4 * Math.PI) / BIOME_REGION_SITE_COUNT);
  const jitterRad = meanSpacingRad * 0.3;

  const sx = new Float32Array(BIOME_REGION_SITE_COUNT);
  const sy = new Float32Array(BIOME_REGION_SITE_COUNT);
  const sz = new Float32Array(BIOME_REGION_SITE_COUNT);

  for (let i = 0; i < BIOME_REGION_SITE_COUNT; i++) {
    const y = 1 - ((i + 0.5) / BIOME_REGION_SITE_COUNT) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    const lx = Math.cos(theta) * r;
    const ly = y;
    const lz = Math.sin(theta) * r;

    // Rotate Fibonacci lattice by seeded orthogonal basis.
    const base = {
      x: u1.x * lx + u2.x * ly + u3.x * lz,
      y: u1.y * lx + u2.y * ly + u3.y * lz,
      z: u1.z * lx + u2.z * ly + u3.z * lz,
    };
    const frame = localFrame(base);
    const angle = rand() * Math.PI * 2;
    const mag = rand() * jitterRad;
    const dir = normalize({
      x: base.x + (frame.forward.x * Math.cos(angle) + frame.right.x * Math.sin(angle)) * mag,
      y: base.y + (frame.forward.y * Math.cos(angle) + frame.right.y * Math.sin(angle)) * mag,
      z: base.z + (frame.forward.z * Math.cos(angle) + frame.right.z * Math.sin(angle)) * mag,
    });
    sx[i] = dir.x;
    sy[i] = dir.y;
    sz[i] = dir.z;
  }

  // Smooth deterministic domain-warp phases so region borders curve organically.
  const warp = {
    px: rand() * Math.PI * 2,
    py: rand() * Math.PI * 2,
    pz: rand() * Math.PI * 2,
    qx: rand() * Math.PI * 2,
    qy: rand() * Math.PI * 2,
    qz: rand() * Math.PI * 2,
  };

  const field = { seed: normalizedSeed, sx, sy, sz, biomes: deck, warp };
  if (fieldCache.size >= FIELD_CACHE_LIMIT) {
    const oldestKey = fieldCache.keys().next().value;
    fieldCache.delete(oldestKey);
  }
  fieldCache.set(normalizedSeed, field);
  return field;
}

const WARP_FREQ = 5.5;
const WARP_AMP = 0.022;
const BLEND_CHORD = BIOME_BLEND_WIDTH_METERS / PLANET_RADIUS;

function warpUnitPos(u, warp) {
  const wx =
    Math.sin(u.y * WARP_FREQ + warp.px) * 0.6 +
    Math.cos(u.z * (WARP_FREQ * 1.3) + warp.qx) * 0.4;
  const wy =
    Math.sin(u.z * WARP_FREQ + warp.py) * 0.6 +
    Math.cos(u.x * (WARP_FREQ * 1.3) + warp.qy) * 0.4;
  const wz =
    Math.sin(u.x * WARP_FREQ + warp.pz) * 0.6 +
    Math.cos(u.y * (WARP_FREQ * 1.3) + warp.qz) * 0.4;
  return normalize({
    x: u.x + wx * WARP_AMP,
    y: u.y + wy * WARP_AMP,
    z: u.z + wz * WARP_AMP,
  });
}

/**
 * Sample the seeded 5-Biome spherical field at unit direction `unitPos`.
 * Pure and deterministic: identical `(seed, unitPos)` always yields identical
 * `primary`, `weights`, and blended linear `color`.
 * @param {number} seed
 * @param {{ x: number, y: number, z: number }} unitPos
 * @returns {{ primary: string, weights: Record<string, number>, color: { r: number, g: number, b: number } }}
 */
export function sampleBiome(seed, unitPos) {
  const field = buildBiomeField(seed);
  const u = warpUnitPos(normalize(unitPos), field.warp);
  const { sx, sy, sz, biomes } = field;
  const n = biomes.length;

  // First pass: find nearest Voronoi site chord distance.
  let minDist = Infinity;
  const dists = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dDot = u.x * sx[i] + u.y * sy[i] + u.z * sz[i];
    const chord = Math.sqrt(Math.max(0, 2 - 2 * dDot));
    dists[i] = chord;
    if (chord < minDist) minDist = chord;
  }

  // Second pass: accumulate smooth C1 falloff weights per Biome within blend band.
  const accum = new Float64Array(BIOME_COUNT);
  let totalWeight = 0;
  for (let i = 0; i < n; i++) {
    const delta = dists[i] - minDist;
    if (delta >= BLEND_CHORD) continue;
    const t = 1 - delta / BLEND_CHORD;
    const w = t * t * (3 - 2 * t);
    accum[biomes[i]] += w;
    totalWeight += w;
  }

  const invTotal = totalWeight > 0 ? 1 / totalWeight : 1;
  const weights = {};
  let primaryIndex = 0;
  let bestWeight = -1;
  let r = 0;
  let g = 0;
  let b = 0;

  for (let i = 0; i < BIOME_COUNT; i++) {
    const w = accum[i] * invTotal;
    weights[BIOME_IDS[i]] = w;
    if (w > bestWeight) {
      bestWeight = w;
      primaryIndex = i;
    }
    const rgb = BIOME_RGB_LIST[i];
    r += rgb.r * w;
    g += rgb.g * w;
    b += rgb.b * w;
  }

  return {
    primary: BIOME_IDS[primaryIndex],
    weights,
    color: { r, g, b },
  };
}

/**
 * Sample the final linear vertex RGB for terrain geometry at `unitPos`,
 * combining the smooth Biome ground palette with subtle elevation shading.
 * @param {number} seed
 * @param {{ x: number, y: number, z: number }} unitPos
 * @param {number} [height]
 * @param {number} [amplitude]
 * @returns {{ r: number, g: number, b: number }}
 */
export function sampleBiomeGroundColor(seed, unitPos, height = 0, amplitude = 28) {
  const { color } = sampleBiome(seed, unitPos);
  const denom = Math.max(1, amplitude * 1.1);
  const t = Math.max(0, Math.min(1, (height / denom) * 0.5 + 0.5));
  const shade = 0.84 + t * 0.24;
  return {
    r: Math.min(1, color.r * shade),
    g: Math.min(1, color.g * shade),
    b: Math.min(1, color.b * shade),
  };
}
