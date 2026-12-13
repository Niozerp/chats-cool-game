// Logic layer: Found Guns state, proximity detection, swap-in-place,
// HUD prompt formatting, and checkpoint override serialization (ticket #83).
// Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { getGunById, getEquippedGun, resolveGunId, SHOP_STOP_SPEED } from './shop.js';

/** Kenney blaster-kit pedestal crate asset (literal string for standalone bundler). */
export const FOUND_GUN_PEDESTAL_ASSET = 'crate-medium';

/** Great-circle swap/prompt radius (meters) when On foot. */
export const FOUND_GUN_FOOT_RADIUS = 3.5;
/** Great-circle swap/prompt radius (meters) when stopped beside a spot in a Car. */
export const FOUND_GUN_CAR_RADIUS = 6.0;
/** Car speed (m/s) at or below which the Car counts as stopped beside a Found Gun. */
export const FOUND_GUN_STOP_SPEED = SHOP_STOP_SPEED;

/**
 * Create mutable runtime Found Guns state from a Planet layout's `foundGuns` list,
 * optionally applying saved checkpoint overrides (`{ [spotId]: gunId }`).
 * @param {Array<any>} layoutFoundGuns
 * @param {Record<string, string> | null} [overrides]
 */
export function createFoundGunsState(layoutFoundGuns, overrides = null) {
  const spots = [];
  for (const item of layoutFoundGuns ?? []) {
    if (!item || !item.id || !item.pos) continue;
    const initialGunId = resolveGunId(item.initialGunId ?? item.gunId);
    let gunId = resolveGunId(item.gunId ?? initialGunId);
    if (overrides && typeof overrides === 'object' && typeof overrides[item.id] === 'string') {
      const overrideGun = getGunById(overrides[item.id]);
      if (overrideGun) gunId = overrideGun.id;
    }
    spots.push({
      id: String(item.id),
      gunId,
      initialGunId,
      pedestalAsset: item.pedestalAsset ?? FOUND_GUN_PEDESTAL_ASSET,
      location: item.location ?? 'town',
      townId: item.townId ?? null,
      landmarkId: item.landmarkId ?? null,
      pos: { x: item.pos.x, y: item.pos.y, z: item.pos.z },
      forward: item.forward
        ? { x: item.forward.x, y: item.forward.y, z: item.forward.z }
        : { x: 0, y: 0, z: 1 },
    });
  }
  return spots;
}

/**
 * Find the nearest Found Gun within swap range for the player On foot or
 * stopped beside it in a non-wrecked Car.
 * @param {ReturnType<typeof createFoundGunsState>} foundGuns
 * @param {{ driving: boolean, player?: { pos: { x: number, y: number, z: number } } | null, car?: { pos: { x: number, y: number, z: number }, vf?: number, vl?: number, speed?: number, wrecked?: boolean } | null }} actor
 * @param {{ footRadius?: number, carRadius?: number, stopSpeed?: number, planetRadius?: number }} [opts]
 */
export function findNearbyFoundGun(foundGuns, actor, opts = {}) {
  if (!Array.isArray(foundGuns) || foundGuns.length === 0 || !actor) return null;
  const planetRadius = opts.planetRadius ?? PLANET_RADIUS;
  const driving = Boolean(actor.driving);
  let originPos = null;
  let maxDist = 0;

  if (driving) {
    const car = actor.car;
    if (!car || !car.pos || car.wrecked) return null;
    const speed = Number.isFinite(car.vf) || Number.isFinite(car.vl)
      ? Math.hypot(car.vf ?? 0, car.vl ?? 0)
      : Math.abs(car.speed ?? 0);
    const stopSpeed = opts.stopSpeed ?? FOUND_GUN_STOP_SPEED;
    if (speed > stopSpeed) return null;
    originPos = car.pos;
    maxDist = opts.carRadius ?? FOUND_GUN_CAR_RADIUS;
  } else {
    const player = actor.player;
    if (!player || !player.pos) return null;
    originPos = player.pos;
    maxDist = opts.footRadius ?? FOUND_GUN_FOOT_RADIUS;
  }

  let bestSpot = null;
  let bestDist = Infinity;
  for (let i = 0; i < foundGuns.length; i++) {
    const spot = foundGuns[i];
    const dist = greatCircleDistance(originPos, spot.pos, planetRadius);
    if (dist <= maxDist && dist < bestDist) {
      bestDist = dist;
      bestSpot = spot;
    }
  }
  if (!bestSpot) return null;
  const gun = getGunById(resolveGunId(bestSpot.gunId));
  if (!gun) return null;
  return {
    spot: bestSpot,
    gun,
    distance: bestDist,
    canSwap: true,
  };
}

/**
 * Swap the Gun on a Found Gun spot with the player's currently equipped Gun,
 * leaving the previous Gun behind on that spot so the player can swap back.
 * @param {ReturnType<typeof createFoundGunsState>} foundGuns
 * @param {ReturnType<import('./shop.js').createShopState>} shopState
 * @param {string} spotId
 */
export function swapFoundGun(foundGuns, shopState, spotId) {
  if (!Array.isArray(foundGuns) || !shopState || typeof spotId !== 'string') {
    return { swapped: false, reason: 'not-found' };
  }
  const spot = foundGuns.find((s) => s.id === spotId) ?? null;
  if (!spot) {
    return { swapped: false, reason: 'not-found' };
  }
  const spotGunId = resolveGunId(spot.gunId);
  const equippedId = resolveGunId(shopState);
  if (spotGunId === equippedId) {
    return { swapped: false, reason: 'same-gun' };
  }
  shopState.gunId = spotGunId;
  spot.gunId = equippedId;
  return {
    swapped: true,
    spotId: spot.id,
    equippedGun: getGunById(spotGunId),
    leftGun: getGunById(equippedId),
  };
}

/**
 * Format a concise Mobile-first comparison prompt for a nearby Found Gun.
 * Returns null when no nearby spot exists or the spot already matches the equipped Gun.
 * @param {ReturnType<typeof findNearbyFoundGun>} nearby
 * @param {ReturnType<import('./shop.js').createShopState> | null} shopState
 * @param {{ backend?: 'desktop' | 'touch' }} [opts]
 */
export function formatFoundGunPrompt(nearby, shopState, opts = {}) {
  if (!nearby || !nearby.spot || !nearby.gun) return null;
  const equipped = getEquippedGun(shopState);
  if (equipped && equipped.id === nearby.gun.id) return null;
  const gun = nearby.gun;
  const backend = opts.backend ?? 'touch';
  const base = `${gun.name} · ${gun.trait}`;
  const desktopActionLabel =
    opts.actionLabel === undefined ? 'E' : String(opts.actionLabel ?? '').trim();
  const text =
    backend === 'desktop'
      ? desktopActionLabel
        ? `${base} · [${desktopActionLabel}] Swap`
        : `${base} · Swap`
      : backend === 'gamepad'
        ? `${base} · [X] Swap`
        : base;
  return {
    spotId: nearby.spot.id,
    gunId: gun.id,
    name: gun.name,
    trait: gun.trait,
    equippedId: equipped?.id ?? null,
    equippedName: equipped?.name ?? null,
    canSwap: Boolean(nearby.canSwap),
    text,
  };
}

/**
 * Pure decision helper for the contextual Action button/key when near a Found Gun
 * and/or inside/beside a Car.
 *
 * Prevents an endless swap loop while stopped in a Car beside a Found Gun:
 * the first Action press swaps and records `lastDrivingSwapSpotId`; a second
 * press at that same spot while still in the Car exits the Car instead (and
 * updates the HUD label to `Exit` while hiding the swap prompt). Moving out of
 * that Found Gun's range or exiting the Car clears `lastDrivingSwapSpotId` so
 * the player can swap back freely On foot or on a later visit.
 *
 * @param {{
 *   driving: boolean,
 *   nearbyFoundGun: ReturnType<typeof findNearbyFoundGun>,
 *   shopState: ReturnType<import('./shop.js').createShopState> | null,
 *   nearEnterableCar?: boolean,
 *   lastDrivingSwapSpotId?: string | null,
 *   backend?: 'desktop' | 'touch',
 * }} ctx
 * @returns {{
 *   action: 'swap' | 'exit' | 'enter' | 'none',
 *   label: 'Swap' | 'Exit' | 'Enter' | '',
 *   prompt: ReturnType<typeof formatFoundGunPrompt>,
 *   nextLastDrivingSwapSpotId: string | null,
 * }}
 */
export function resolveFoundGunAction({
  driving,
  nearbyFoundGun,
  shopState,
  nearEnterableCar = false,
  lastDrivingSwapSpotId = null,
  backend = 'touch',
  actionLabel = undefined,
}) {
  const spotId = nearbyFoundGun?.spot?.id ?? null;
  const activeDrivingLock = driving && lastDrivingSwapSpotId && spotId === lastDrivingSwapSpotId
    ? lastDrivingSwapSpotId
    : null;
  const prompt = activeDrivingLock
    ? null
    : formatFoundGunPrompt(nearbyFoundGun, shopState, { backend, actionLabel });

  if (prompt) {
    return {
      action: 'swap',
      label: 'Swap',
      prompt,
      nextLastDrivingSwapSpotId: activeDrivingLock,
    };
  }
  if (driving) {
    return {
      action: 'exit',
      label: 'Exit',
      prompt: null,
      nextLastDrivingSwapSpotId: activeDrivingLock,
    };
  }
  if (nearEnterableCar) {
    return {
      action: 'enter',
      label: 'Enter',
      prompt: null,
      nextLastDrivingSwapSpotId: null,
    };
  }
  return {
    action: 'none',
    label: '',
    prompt: null,
    nextLastDrivingSwapSpotId: null,
  };
}

/**
 * Serialize only the Found Gun spots whose current `gunId` differs from their
 * initial deterministic `initialGunId`, as a compact `{ [spotId]: gunId }` map.
 * @param {ReturnType<typeof createFoundGunsState> | Record<string, string> | null} foundGuns
 * @returns {Record<string, string>}
 */
export function serializeFoundGunOverrides(foundGuns) {
  const overrides = {};
  if (Array.isArray(foundGuns)) {
    for (const spot of foundGuns) {
      if (!spot || typeof spot.id !== 'string') continue;
      const cur = getGunById(spot.gunId);
      if (!cur) continue;
      if (spot.initialGunId && cur.id === spot.initialGunId) continue;
      overrides[spot.id] = cur.id;
    }
    return overrides;
  }
  return sanitizeFoundGunOverrides(foundGuns);
}

/**
 * Sanitize a raw `foundGunOverrides` object from storage, keeping only
 * string spot IDs mapped to valid Gun catalog IDs.
 * @param {unknown} raw
 * @returns {Record<string, string>}
 */
export function sanitizeFoundGunOverrides(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  for (const [spotId, gunId] of Object.entries(raw)) {
    if (typeof spotId !== 'string' || typeof gunId !== 'string') continue;
    const gun = getGunById(gunId);
    if (gun) clean[spotId] = gun.id;
  }
  return clean;
}
