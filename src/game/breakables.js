// Logic layer: breakable countryside/roadside props (cones, crates, light barriers),
// Car impact shatter detection, minimal slowdown, cleared state, and crate Cash drops
// (ticket #82). Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance, withinChordDistance } from './sphere.js';
import { mulberry32 } from './terrain.js';
import { spawnCoin } from './progression.js';

const BREAKABLES_DROP_SEED_SALT = 0x3a91c5e7;

/** Car impact radius (meters) added to each breakable prop's radius. */
export const BREAKABLE_CAR_HIT_RADIUS = 1.9;
/** Default seeded chance that a shattered crate drops a collectible Cash coin. */
export const CRATE_COIN_DROP_CHANCE = 0.5;
/** Base Cash value of a coin dropped from a broken crate. */
export const CRATE_COIN_VALUE = 5;

// Every breakable asset key appears as a literal quoted string for scripts/build-standalone.mjs.
export const BREAKABLE_PROP_ASSETS = {
  cones: ['item-cone'],
  crates: ['crate-small', 'crate-medium', 'crate-wide'],
  barriers: ['barrierRed', 'barrierWhite'],
  barrels: ['barrel'],
};

export const ALL_BREAKABLE_ASSETS = [
  'item-cone',
  'crate-small',
  'crate-medium',
  'crate-wide',
  'barrierRed',
  'barrierWhite',
  'barrel',
];

export const BREAKABLE_PROP_SPECS = {
  'item-cone': {
    kind: 'cone',
    radius: 0.65,
    scale: 0.9,
    tint: 0xf97316,
    slowdownFactor: 0.96,
    canDropCoin: false,
  },
  'crate-small': {
    kind: 'crate',
    radius: 0.85,
    scale: 1.5,
    tint: 0xd97706,
    slowdownFactor: 0.92,
    canDropCoin: true,
  },
  'crate-medium': {
    kind: 'crate',
    radius: 1.0,
    scale: 1.7,
    tint: 0xb45309,
    slowdownFactor: 0.9,
    canDropCoin: true,
  },
  'crate-wide': {
    kind: 'crate',
    radius: 1.15,
    scale: 1.6,
    tint: 0xf59e0b,
    slowdownFactor: 0.9,
    canDropCoin: true,
  },
  'barrierRed': {
    kind: 'barrier',
    radius: 0.95,
    scale: 0.65,
    tint: 0xef4444,
    slowdownFactor: 0.93,
    canDropCoin: false,
  },
  'barrierWhite': {
    kind: 'barrier',
    radius: 0.95,
    scale: 0.65,
    tint: 0xe2e8f0,
    slowdownFactor: 0.93,
    canDropCoin: false,
  },
  'barrel': {
    kind: 'barrel',
    radius: 0.75,
    scale: 1.0,
    tint: 0x92400e,
    slowdownFactor: 0.93,
    canDropCoin: false,
  },
};

/**
 * Create per-Run breakable prop state.
 * @param {Array<{ id: string, kind: string, asset: string, pos: { x: number, y: number, z: number }, radius: number, tint?: number }>} [breakableProps]
 * @param {number} [seed]
 */
export function createBreakablesState(breakableProps = [], seed = 1) {
  const normalizedSeed = (Math.trunc(Number(seed)) >>> 0);
  return {
    props: Array.isArray(breakableProps) ? breakableProps : [],
    brokenIds: new Set(),
    brokenCount: 0,
    coinsDropped: 0,
    _rand: mulberry32((normalizedSeed ^ BREAKABLES_DROP_SEED_SALT) >>> 0),
  };
}

/**
 * Return true if the breakable prop with `propId` has already been destroyed.
 */
export function isBreakableBroken(state, propId) {
  return Boolean(state?.brokenIds?.has(propId));
}

function forEachActiveBreakable(state, extraProps, visitor) {
  if (!state) return;
  const lists = [state.props, extraProps];
  for (let l = 0; l < lists.length; l++) {
    const list = lists[l];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p && !state.brokenIds.has(p.id)) visitor(p);
    }
  }
}

/**
 * Return all currently unbroken props (combining `state.props` and optional `extraProps`).
 */
export function getActiveBreakables(state, extraProps = null) {
  const out = [];
  forEachActiveBreakable(state, extraProps, (p) => out.push(p));
  return out;
}

/**
 * Count currently unbroken props across `state.props` and optional `extraProps`
 * (e.g. active chunk breakables). Never goes negative even when streamed chunk
 * breakables are destroyed across the Run.
 */
export function countActiveBreakables(state, extraProps = null) {
  let count = 0;
  forEachActiveBreakable(state, extraProps, () => {
    count += 1;
  });
  return count;
}

/**
 * Check Car collisions against unbroken breakable props (global `state.props`,
 * optional `opts.extraProps`, and chunk-local `opts.chunkPropStream`), shattering
 * hit props with minimal Car slowdown (never stopping or pushing the Car) and
 * keeping them cleared for the rest of the Run.
 */
export function resolveCarBreakableCollisions(car, state, opts = {}) {
  const broken = [];
  const coinsSpawned = [];
  if (!car || car.wrecked || !state) {
    return { broken, coinsSpawned };
  }

  const planetRadius = opts.planetRadius ?? PLANET_RADIUS;
  const progression = opts.progression ?? null;
  const baseDropChance = opts.coinDropChance ?? CRATE_COIN_DROP_CHANCE;
  const dropChance = Math.max(0, Math.min(1, baseDropChance * (opts.dropChanceMultiplier ?? 1)));
  const baseCoinValue = opts.coinValue ?? CRATE_COIN_VALUE;
  const coinValue = Math.max(1, Math.round(baseCoinValue * (opts.valueMultiplier ?? 1)));

  const candidateLists = [];
  if (Array.isArray(state.props) && state.props.length > 0) {
    candidateLists.push(state.props);
  }
  if (Array.isArray(opts.extraProps) && opts.extraProps.length > 0) {
    candidateLists.push(opts.extraProps);
  }
  if (opts.chunkPropStream && typeof opts.chunkPropStream.queryBreakables === 'function') {
    const nearbyChunkBreakables = opts.chunkPropStream.queryBreakables(
      car.pos,
      BREAKABLE_CAR_HIT_RADIUS + 2.0,
      planetRadius,
    );
    if (nearbyChunkBreakables.length > 0) {
      candidateLists.push(nearbyChunkBreakables);
    }
  }
  if (candidateLists.length === 0) {
    return { broken, coinsSpawned };
  }

  const carElev = car.elevationOffset ?? 0;
  for (let listIdx = 0; listIdx < candidateLists.length; listIdx++) {
    const props = candidateLists[listIdx];
    for (let i = 0; i < props.length; i++) {
      const prop = props[i];
      if (!prop || state.brokenIds.has(prop.id)) continue;
      const propElev = prop.yOffset ?? 0;
      if (Math.abs(carElev - propElev) > 2.5) continue;

      const hitDist = BREAKABLE_CAR_HIT_RADIUS + (prop.radius ?? 0.75);
      if (!withinChordDistance(car.pos, prop.pos, hitDist + 0.25, planetRadius)) continue;
      if (greatCircleDistance(car.pos, prop.pos, planetRadius) > hitDist) continue;

      state.brokenIds.add(prop.id);
      state.brokenCount += 1;

      const spec = BREAKABLE_PROP_SPECS[prop.asset];
      const slowdown = spec?.slowdownFactor ?? 0.93;
      car.vf = (car.vf ?? 0) * slowdown;
      car.vl = (car.vl ?? 0) * slowdown;

      let droppedCoin = null;
      const isExplosive = Boolean(prop.explosive || prop.kind === 'explosive-barrel');
      const isCrate = !isExplosive && (prop.kind === 'crate' || Boolean(spec?.canDropCoin));
      const propDropChance =
        typeof prop.coinDropChance === 'number'
          ? Math.max(0, Math.min(1, prop.coinDropChance * (opts.dropChanceMultiplier ?? 1)))
          : dropChance;
      const propCoinValue =
        typeof prop.coinValue === 'number'
          ? Math.max(1, Math.round(prop.coinValue * (opts.valueMultiplier ?? 1)))
          : coinValue;
      if (isCrate && state._rand() < propDropChance) {
        const coin = progression ? spawnCoin(progression, prop.pos, propCoinValue) : null;
        droppedCoin = {
          propId: prop.id,
          pos: { x: prop.pos.x, y: prop.pos.y, z: prop.pos.z },
          value: propCoinValue,
          coin,
        };
        state.coinsDropped += 1;
        coinsSpawned.push(droppedCoin);
      }

      broken.push({
        prop,
        tint: prop.tint ?? spec?.tint ?? 0xf97316,
        droppedCoin,
        explosive: isExplosive,
      });
    }
  }

  return { broken, coinsSpawned };
}
