// Logic layer: Run checkpoint save and resume at Delivery start (ticket #55).
// Pure, zero three.js or DOM dependencies; storage is injected for headless tests.

import { PLANET_RADIUS } from './sphere.js';
import { mulberry32 } from './terrain.js';
import { CAR_VARIANTS, createCarOnSphere } from './carModel.js';
import { resolveGunId } from './shop.js';
import { serializeFoundGunOverrides, sanitizeFoundGunOverrides } from './foundGuns.js';
import { serializeRunEvents } from './runEvents.js';
import {
  PICKUP_RADIUS,
  DELIVERY_FOODS,
  DELIVERY_MODIFIERS,
  DELIVERY_MODIFIER_START_SEQUENCE,
  assignDelivery,
  restaurantLabel,
  customerLabel,
  freshnessDurationForDistance,
} from './delivery.js';

export const CHECKPOINT_STORAGE_KEY = 'orbit_eats_checkpoint_v2';
export const LEGACY_CHECKPOINT_STORAGE_KEY = 'blink-run-checkpoint';
export const CHECKPOINT_SCHEMA_VERSION = 2;
export const CHECKPOINT_VERSION = 2;

function cloneVec3(v) {
  if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: Number(v.x), y: Number(v.y), z: Number(v.z) };
}

function isValidVec3(v) {
  return Boolean(v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
}

function sanitizeStringArray(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Build a serializable checkpoint snapshot of a Run at the start of a Delivery.
 * Captures Planet Seed, player, Car, money (Cash & Stars), clock, Delivery,
 * progression, and Shop state.
 */
export function createCheckpointSnapshot({
  seed,
  runTime = 0,
  killedCount = 0,
  runDistanceDriven = 0,
  runCashEarned = 0,
  driving = true,
  player,
  car,
  delivery,
  progression = null,
  shop = null,
  foundGuns = null,
  foundGunOverrides = null,
  runEvents = null,
}) {
  const cur = delivery?.current ?? null;
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    version: CHECKPOINT_VERSION,
    seed: (Math.trunc(Number(seed)) >>> 0),
    runTime: Math.max(0, Number(runTime) || 0),
    killedCount: Math.max(0, Math.trunc(Number(killedCount) || 0)),
    runDistanceDriven: Math.max(0, Number(runDistanceDriven) || 0),
    runCashEarned: Math.max(0, Number(runCashEarned) || 0),
    driving: Boolean(driving),
    player: {
      pos: cloneVec3(player?.pos),
      forward: cloneVec3(player?.forward),
      y: Math.max(0, Number(player?.y) || 0),
      hearts: Number(player?.hearts ?? 5),
      maxHearts: Number(player?.maxHearts ?? 5),
    },
    car: {
      id: String(car?.id ?? 'starter'),
      archetype: car?.archetype ?? null,
      pos: cloneVec3(car?.pos),
      forward: cloneVec3(car?.forward),
      elevationOffset: Math.max(0, Number(car?.elevationOffset) || 0),
      health: Number(car?.health ?? 100),
      maxHealth: Number(car?.maxHealth ?? 100),
      wrecked: Boolean(car?.wrecked),
    },
    delivery: {
      sequence: Math.max(1, Math.trunc(Number(delivery?.sequence) || 1)),
      completedCount: Math.max(0, Math.trunc(Number(delivery?.completedCount) || 0)),
      cash: Math.max(0, Number(delivery?.cash) || 0),
      stars: Math.max(0, Number(delivery?.stars) || 0),
      xp: Math.max(0, Number(delivery?.xp) || 0),
      hotStreak: Math.max(0, Math.trunc(Number(delivery?.hotStreak) || 0)),
      bestHotStreak: Math.max(
        Math.max(0, Math.trunc(Number(delivery?.hotStreak) || 0)),
        Math.max(0, Math.trunc(Number(delivery?.bestHotStreak) || 0)),
      ),
      current: cur
        ? {
            id: Math.max(1, Math.trunc(Number(cur.id) || 1)),
            phase: 'pickup',
            modifier: cur.modifier && DELIVERY_MODIFIERS[cur.modifier] ? cur.modifier : 'plain',
            food: cur.food ? { id: cur.food.id, name: cur.food.name, asset: cur.food.asset } : null,
            restaurantId: cur.restaurant?.id ?? cur.restaurantId ?? null,
            townId: cur.restaurant?.townId ?? cur.townId ?? null,
            customerId: cur.stops?.[0]?.id ?? cur.customer?.id ?? cur.customerId ?? null,
            stopCustomerIds: Array.isArray(cur.stops)
              ? cur.stops.map((s) => s?.id).filter(Boolean)
              : cur.customer?.id
                ? [cur.customer.id]
                : cur.customerId
                  ? [cur.customerId]
                  : [],
            legDistances: Array.isArray(cur.legDistances)
              ? cur.legDistances.map((v) => Number(v) || 0)
              : [Number(cur.distance) || 0],
            distance: Number(cur.distance) || 0,
            tip: Number(cur.tip) || 0,
            freshness: 1,
            freshnessDuration: Number(cur.freshnessDuration) || 0,
            dropoffElapsed: 0,
          }
        : null,
    },
    progression: progression
      ? {
          level: Math.max(1, Math.trunc(Number(progression.level) || 1)),
          xp: Math.max(0, Number(progression.xp) || 0),
          totalXp: Math.max(0, Number(progression.totalXp) || 0),
          xpToNext: Math.max(1, Number(progression.xpToNext) || 100),
          pendingLevels: Math.max(0, Math.trunc(Number(progression.pendingLevels) || 0)),
          perks: { ...(progression.perks ?? {}) },
          rerollsUsedInRun: Math.max(0, Math.trunc(Number(progression.rerollsUsedInRun) || 0)),
          announcedSynergies: sanitizeStringArray(progression.announcedSynergies),
        }
      : null,
    shop: shop
      ? {
          gunId: resolveGunId(shop),
          gear: {
            engine: Math.max(0, Math.trunc(Number(shop.gear?.engine) || 0)),
            tires: Math.max(0, Math.trunc(Number(shop.gear?.tires) || 0)),
            armor: Math.max(0, Math.trunc(Number(shop.gear?.armor) || 0)),
            cateringBag: Math.max(0, Math.trunc(Number(shop.gear?.cateringBag) || 0)),
            bumper: Math.max(0, Math.trunc(Number(shop.gear?.bumper) || 0)),
          },
        }
      : null,
    foundGunOverrides: foundGuns
      ? serializeFoundGunOverrides(foundGuns)
      : sanitizeFoundGunOverrides(foundGunOverrides),
    runEvents: runEvents ? serializeRunEvents(runEvents) : null,
  };
}

function hasSupportedCheckpointVersion(data) {
  const isV2 =
    (data.schemaVersion === CHECKPOINT_SCHEMA_VERSION &&
      (data.version === undefined || data.version === CHECKPOINT_VERSION)) ||
    (data.version === CHECKPOINT_VERSION && data.schemaVersion === undefined);
  const isLegacyV1 = data.version === 1 && data.schemaVersion === undefined;
  return isV2 || isLegacyV1;
}

export function isValidCheckpoint(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (!hasSupportedCheckpointVersion(data)) return false;
  if (!Number.isFinite(data.seed)) return false;
  if (!Number.isFinite(data.runTime) || data.runTime < 0) return false;
  if (!isValidVec3(data.player?.pos) || !isValidVec3(data.player?.forward)) return false;
  if (!isValidVec3(data.car?.pos) || !isValidVec3(data.car?.forward)) return false;
  if (!data.delivery || typeof data.delivery !== 'object' || Array.isArray(data.delivery)) {
    return false;
  }
  return true;
}

/**
 * Validate and normalize a v1 or v2 checkpoint snapshot into schemaVersion 2.
 * Migrates legacy numeric `shop.gunIndex` to string `shop.gunId` (ticket #81).
 */
export function normalizeCheckpoint(data) {
  if (!isValidCheckpoint(data)) return null;
  const normalized = {
    ...data,
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    version: CHECKPOINT_VERSION,
    player: {
      ...data.player,
      y: Math.max(0, Number(data.player?.y) || 0),
    },
    car: {
      ...data.car,
      elevationOffset: Math.max(0, Number(data.car?.elevationOffset) || 0),
    },
  };
  if (normalized.shop && typeof normalized.shop === 'object') {
    const { gunIndex: _legacyGunIndex, ...restShop } = normalized.shop;
    const rawGear = restShop.gear && typeof restShop.gear === 'object' ? restShop.gear : null;
    normalized.shop = {
      ...restShop,
      gunId: resolveGunId(normalized.shop),
      ...(rawGear
        ? {
            gear: {
              engine: Math.max(0, Math.trunc(Number(rawGear.engine) || 0)),
              tires: Math.max(0, Math.trunc(Number(rawGear.tires) || 0)),
              armor: Math.max(0, Math.trunc(Number(rawGear.armor) || 0)),
              cateringBag: Math.max(0, Math.trunc(Number(rawGear.cateringBag) || 0)),
              bumper: Math.max(0, Math.trunc(Number(rawGear.bumper) || 0)),
            },
          }
        : {}),
    };
  }
  if (normalized.progression && typeof normalized.progression === 'object') {
    normalized.progression = {
      ...normalized.progression,
      perks: { ...(normalized.progression.perks ?? {}) },
      rerollsUsedInRun: Math.max(0, Math.trunc(Number(normalized.progression.rerollsUsedInRun) || 0)),
      announcedSynergies: sanitizeStringArray(normalized.progression.announcedSynergies),
    };
  }
  normalized.foundGunOverrides = sanitizeFoundGunOverrides(normalized.foundGunOverrides);
  if (normalized.runEvents && typeof normalized.runEvents === 'object') {
    normalized.runEvents = serializeRunEvents(normalized.runEvents);
  } else {
    normalized.runEvents = null;
  }
  return normalized;
}

/**
 * Persist a checkpoint snapshot to storage.
 * @returns {boolean} true if saved
 */
export function saveCheckpoint(snapshot, storage = globalThis.localStorage) {
  const normalized = normalizeCheckpoint(snapshot);
  if (!normalized) return false;
  try {
    if (!storage?.setItem) return false;
    storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

/**
 * Load and validate the saved Run checkpoint, or null when none exists.
 * Migrates legacy numeric `shop.gunIndex` to string `shop.gunId` (ticket #81).
 */
export function loadCheckpoint(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeCheckpoint(parsed);
  } catch {
    return null;
  }
}

/**
 * Return true when a valid Run checkpoint is stored and Resume Run should be offered.
 */
export function hasCheckpoint(storage = globalThis.localStorage) {
  return loadCheckpoint(storage) !== null;
}

/**
 * Remove any saved Run checkpoint (both v2 and legacy v1 keys).
 */
export function clearCheckpoint(storage = globalThis.localStorage) {
  try {
    storage?.removeItem?.(CHECKPOINT_STORAGE_KEY);
    storage?.removeItem?.(LEGACY_CHECKPOINT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Return true when a Delivery step event starts a new Delivery and should
 * save a checkpoint. Only 'completed' (which immediately assigns the next
 * Delivery) saves; mid-Delivery events ('pickup', null) never save.
 */
export function shouldSaveCheckpointForDeliveryEvent(event) {
  return event === 'completed';
}

/**
 * Restore the player's active Car from a checkpoint into `cars`.
 * Matches by `id` first; if not found (e.g. a bought Garage Car) and a known
 * `archetype` was saved, creates and appends that Car instead of falling back
 * to `cars[0]` (Starter Car).
 */
export function restoreCarFromCheckpoint(checkpoint, cars) {
  if (!checkpoint?.car || !Array.isArray(cars)) return null;
  const saved = checkpoint.car;
  let target = cars.find((c) => c.id === saved.id) ?? null;
  if (!target && saved.archetype && CAR_VARIANTS[saved.archetype]) {
    const stats = CAR_VARIANTS[saved.archetype];
    const base = createCarOnSphere({ ...saved.pos }, { ...saved.forward }, stats);
    target = {
      ...base,
      id: saved.id,
      archetype: saved.archetype,
      stats,
    };
    cars.push(target);
  }
  if (!target) target = cars[0] ?? null;
  if (!target) return null;
  target.pos = { ...saved.pos };
  target.forward = { ...saved.forward };
  target.elevationOffset = Math.max(0, Number(saved.elevationOffset) || 0);
  target.elevationVy = 0;
  target.onVerticalStructure = target.elevationOffset > 0.1;
  target.health = saved.health;
  target.maxHealth = saved.maxHealth;
  target.wrecked = Boolean(saved.wrecked);
  target.speed = 0;
  target.steer = 0;
  return target;
}

/**
 * Reconstruct a live Delivery state from a saved checkpoint and Planet layout.
 * Always resumes at the start of that Delivery (phase: 'pickup', full Freshness,
 * not carrying food).
 */
export function restoreDeliveryFromCheckpoint(checkpoint, layout, radius = layout?.radius ?? PLANET_RADIUS) {
  const d = checkpoint.delivery;
  const sequence = Math.max(1, Math.trunc(Number(d.sequence) || 1));
  const normalizedSeed = (Math.trunc(Number(checkpoint.seed)) >>> 0);
  const rand = mulberry32(((normalizedSeed ^ 0x9e3779b9) + sequence * 0x85ebca6b) >>> 0);

  let current = null;
  const saved = d.current;
  if (saved && layout?.towns && layout?.customers) {
    const town = layout.towns.find(
      (t) => t.restaurant.id === saved.restaurantId || t.id === saved.townId,
    );
    const customer = layout.customers.find((c) => c.id === saved.customerId);
    if (town && customer) {
      const buildStop = (c) => ({
        id: c.id,
        location: c.location,
        townId: c.townId ?? null,
        name: customerLabel(c, layout),
        gatePos: c.gatePos,
        doorPos: c.doorPos,
        dropOffRadius: c.dropOffRadius,
      });
      const food = saved.food && saved.food.id
        ? { id: saved.food.id, name: saved.food.name, asset: saved.food.asset }
        : DELIVERY_FOODS[0];
      const id = Math.max(1, Math.trunc(Number(saved.id) || sequence));
      const distance = Number(saved.distance) || 0;
      let modifier =
        id >= DELIVERY_MODIFIER_START_SEQUENCE &&
        saved.modifier &&
        DELIVERY_MODIFIERS[saved.modifier]
          ? saved.modifier
          : 'plain';
      const rawStopIds = Array.isArray(saved.stopCustomerIds) && saved.stopCustomerIds.length > 0
        ? saved.stopCustomerIds
        : [customer.id];
      const resolvedStops = [];
      for (const sid of rawStopIds) {
        const found = layout.customers.find((c) => c.id === sid);
        if (found && !resolvedStops.some((s) => s.id === found.id)) {
          resolvedStops.push(buildStop(found));
        }
      }
      if (resolvedStops.length === 0) resolvedStops.push(buildStop(customer));
      if (modifier === 'double' && resolvedStops.length < 2) {
        modifier = 'plain';
      }
      const stops = modifier === 'double' ? resolvedStops.slice(0, 2) : [resolvedStops[0]];
      const legDistances =
        Array.isArray(saved.legDistances) && saved.legDistances.length === stops.length
          ? saved.legDistances.map((v) => Number(v) || 0)
          : [distance];
      current = {
        id,
        phase: 'pickup',
        modifier,
        food,
        restaurant: {
          id: town.restaurant.id,
          townId: town.id,
          isHQ: town.isHQ,
          name: restaurantLabel(town),
          pos: town.restaurant.pos,
          pickupPos: town.restaurant.pickupPos,
          pickupRadius: town.restaurant.pickupRadius ?? PICKUP_RADIUS,
        },
        customer: stops[0],
        stops,
        stopIndex: 0,
        legDistances,
        distance,
        tip: Number(saved.tip) || 0,
        freshness: 1,
        freshnessDuration: Number(saved.freshnessDuration) || freshnessDurationForDistance(distance),
        dropoffElapsed: 0,
      };
    }
  }

  if (!current) {
    current = assignDelivery(layout, rand, { sequence, radius });
  }

  const hotStreak = Math.max(0, Math.trunc(Number(d.hotStreak) || 0));
  const bestHotStreak = Math.max(hotStreak, Math.max(0, Math.trunc(Number(d.bestHotStreak) || 0)));

  return {
    current,
    carryingFood: false,
    completedCount: Math.max(0, Math.trunc(Number(d.completedCount) || 0)),
    cash: Math.max(0, Number(d.cash) || 0),
    stars: Math.max(0, Number(d.stars) || 0),
    xp: Math.max(0, Number(d.xp) || 0),
    hotStreak,
    bestHotStreak,
    lastPayout: null,
    sequence,
    _rand: rand,
  };
}
