// Logic layer: Town garage stock, Car swapping, mechanic repairs, and
// nearby Found Car prompt formatting (ticket #53).
// Pure, zero three.js or DOM dependencies.

import { PLANET_RADIUS, greatCircleDistance } from './sphere.js';
import { CAR_VARIANTS, ENTER_RADIUS, createCarOnSphere, findNearestEnterableCar } from './carModel.js';

/**
 * The three Cars sold at Town garages beyond the Starter Car (spec #37, ticket #53).
 * Prices: 800, 1,500, and 3,000 Cash.
 */
export const GARAGE_CARS = [
  {
    archetype: 'fast',
    name: CAR_VARIANTS.fast.label,
    price: 800,
    stats: CAR_VARIANTS.fast,
    description: 'High top speed and acceleration (80 health)',
  },
  {
    archetype: 'heavy',
    name: CAR_VARIANTS.heavy.label,
    price: 1500,
    stats: CAR_VARIANTS.heavy,
    description: 'Armored frame with strong brakes (150 health)',
  },
  {
    archetype: 'drifty',
    name: CAR_VARIANTS.drifty.label,
    price: 3000,
    stats: CAR_VARIANTS.drifty,
    description: 'Sharp steering and loose drift grip (90 health)',
  },
];

/**
 * Build the garage offer list for the current Car and Cash.
 * @param {{ archetype?: string | null } | null} activeCar
 * @param {number} [cash]
 */
export function getGarageOffers(activeCar, cash = 0) {
  const currentArchetype = activeCar?.archetype ?? null;
  return GARAGE_CARS.map((entry) => {
    const owned = currentArchetype === entry.archetype;
    return {
      key: `car:${entry.archetype}`,
      kind: 'car',
      archetype: entry.archetype,
      name: entry.name,
      tierLabel: owned ? 'Current Car' : 'Swap Car',
      price: entry.price,
      description: entry.description,
      owned,
      affordable: !owned && cash >= entry.price,
    };
  });
}

const GARAGE_BY_ARCHETYPE = new Map(GARAGE_CARS.map((c) => [c.archetype, c]));
let boughtCarSeq = 0;

/**
 * Buy a Car at the garage: deducts Cash, creates the new Car on the spot,
 * leaves the previous Car parked in place inside `cars`, and returns the new Car.
 * @param {string} archetype
 * @param {{ cash: number }} deliveryState
 * @param {{ activeCar: any, cars: Array<any> }} carContext
 * @param {{ carHealthMultiplier?: number }} [opts]
 */
export function buyGarageCar(archetype, deliveryState, carContext, opts = {}) {
  const entry = GARAGE_BY_ARCHETYPE.get(archetype);
  if (!entry || !carContext?.activeCar) {
    return { bought: false, reason: 'unavailable' };
  }
  const { activeCar, cars } = carContext;
  if (activeCar.archetype === entry.archetype) {
    return { bought: false, reason: 'already-driving' };
  }
  const cash = deliveryState?.cash ?? 0;
  if (cash < entry.price) {
    return { bought: false, reason: 'insufficient-cash' };
  }

  deliveryState.cash -= entry.price;
  activeCar.vf = 0;
  activeCar.vl = 0;
  activeCar.drifting = false;

  const healthMult = opts.carHealthMultiplier ?? 1;
  const scaledMaxHealth = Math.round(entry.stats.maxHealth * healthMult);
  const base = createCarOnSphere({ ...activeCar.pos }, { ...activeCar.forward }, entry.stats);
  const newCar = {
    ...base,
    id: `garage-car-${entry.archetype}-${++boughtCarSeq}`,
    archetype: entry.archetype,
    stats: entry.stats,
    health: scaledMaxHealth,
    maxHealth: scaledMaxHealth,
  };
  if (Array.isArray(cars)) {
    cars.push(newCar);
  }
  return {
    bought: true,
    kind: 'car',
    archetype: entry.archetype,
    name: entry.name,
    price: entry.price,
    car: newCar,
    previousCar: activeCar,
    remainingCash: deliveryState.cash,
  };
}

/** Cash cost per missing Car health point at the mechanic (spec #37, ticket #53). */
export const REPAIR_COST_PER_HEALTH = 1;

/**
 * Compute the Cash cost to repair a Car to full health (1 Cash per missing health point).
 * Returns 0 when the Car is already full, missing, or wrecked.
 * @param {{ health?: number, maxHealth?: number, wrecked?: boolean } | null} car
 */
export function getRepairCost(car) {
  if (!car || car.wrecked) return 0;
  const max = Math.max(0, car.maxHealth ?? 0);
  const current = Math.max(0, Math.min(max, car.health ?? 0));
  const missing = Math.max(0, Math.ceil(max - current));
  return missing * REPAIR_COST_PER_HEALTH;
}

/**
 * Build the mechanic's offer list for the current Car and Cash.
 * @param {{ health?: number, maxHealth?: number, wrecked?: boolean } | null} car
 * @param {number} [cash]
 */
export function getMechanicOffers(car, cash = 0) {
  const cost = getRepairCost(car);
  if (cost <= 0) return [];
  return [
    {
      key: 'repair:full',
      kind: 'repair',
      name: 'Full Repair',
      tierLabel: `Restore ${cost} health`,
      price: cost,
      description: 'Repair Car to full health (1 Cash / health)',
      affordable: cash >= cost,
    },
  ];
}

/**
 * Repair a Car to full health at the mechanic, spending Cash from `deliveryState`.
 * @param {{ health?: number, maxHealth?: number, wrecked?: boolean } | null} car
 * @param {{ cash: number }} deliveryState
 */
export function repairCar(car, deliveryState) {
  if (!car || car.wrecked) {
    return { repaired: false, reason: 'unavailable' };
  }
  const cost = getRepairCost(car);
  if (cost <= 0) {
    return { repaired: false, reason: 'full-health' };
  }
  const cash = deliveryState?.cash ?? 0;
  if (cash < cost) {
    return { repaired: false, reason: 'insufficient-cash', cost };
  }
  deliveryState.cash -= cost;
  car.health = car.maxHealth;
  return {
    repaired: true,
    cost,
    health: car.health,
    maxHealth: car.maxHealth,
    remainingCash: deliveryState.cash,
  };
}

/** Great-circle radius (meters) within which a nearby Car shows its type and damage. */
export const FOUND_CAR_PROMPT_RADIUS = 6;

/**
 * Format a nearby Car's type and damage when the player is On foot near it (ticket #53).
 * Returns null when no non-wrecked Car is within `radius`.
 * @param {{ pos: { x: number, y: number, z: number } } | null} player
 * @param {Array<any>} cars
 * @param {{ radius?: number, planetRadius?: number }} [opts]
 */
export function formatNearbyCarPrompt(player, cars, opts = {}) {
  if (!player || !Array.isArray(cars) || cars.length === 0) return null;
  const radius = opts.radius ?? FOUND_CAR_PROMPT_RADIUS;
  const planetRadius = opts.planetRadius ?? PLANET_RADIUS;
  const car = findNearestEnterableCar(player, cars, radius, planetRadius);
  if (!car) return null;
  const dist = greatCircleDistance(player.pos, car.pos, planetRadius);
  const type = car.stats?.label ?? 'Starter';
  const maxHealth = Math.max(1, Math.round(car.maxHealth ?? 100));
  const health = Math.ceil(Math.max(0, Math.min(maxHealth, car.health ?? 0)));
  const damagePct = Math.round((1 - health / maxHealth) * 100);
  const damageLabel = damagePct === 0 ? 'No damage' : `${damagePct}% damaged`;
  return {
    car,
    type,
    health,
    maxHealth,
    damagePct,
    damageLabel,
    canEnter: dist <= ENTER_RADIUS,
    text: `${type} · ${damageLabel} (${health}/${maxHealth} health)`,
  };
}
