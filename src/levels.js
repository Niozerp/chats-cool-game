// Logic layer: the Level list (ticket #14). Pure, no three.js and no DOM.
// A Level is a self-contained playable chunk: an id, a display title and a
// data-driven config interpreted by the shell's world loader. Level 1 wraps
// the Slice street's Area config.

import { validateAreaConfig } from './puzzle.js';
import { streetLayout, parkLayout, validateLayout } from './levelLayouts.js';
import {
  chainStreetLayout,
  chainParkLayout,
  chainSideLayout,
} from './levelLayouts.js';
import { validateChain } from './levelChains.js';
import { chainAreas, ARCHETYPE_ORDER } from './generationRules.js';
import { carStatsForOwned } from './carModel.js';
import { generateLevel, DEFAULT_WORLD_SEED } from './generator.js';

/**
 * @typedef {{ id: string, title: string, config: import('./puzzle.js').AreaConfig,
 *   layout: import('./levelLayouts.js').LevelLayout }} Level
 * @typedef {{ config: import('./puzzle.js').AreaConfig, layout: import('./levelLayouts.js').LevelLayout }} ChainArea
 * @typedef {{ spine: ChainArea[], sideArea: ChainArea|null }} LevelChain
 * @typedef {Level & { spine: ChainArea[], sideArea: ChainArea|null }} ChainLevel
 * @type {Level[]}
 */

/**
 * How many Levels the shipped game flow serves: replaced in ticket #25 by
 * on-demand generation - the chain grows one Level at a time from the
 * persisted world seed instead of an eager build.
 */

/** The hand-authored Levels. Level 1 (the tutorial Slice) is never
 * generated; generation starts at Level 2 (spec #19). The hand-authored
 * park and chain layouts stay in levelLayouts.js as reference content. */
export const HAND_LEVELS = [
  {
    id: 'level-1',
    title: 'The Street',
    config: streetLayout.areaConfig,
    layout: streetLayout,
  },
];

/**
 * The generated chain is built on demand (ticket #25) - levelById /
 * generatedLevel produce each Level from the persisted world seed when the
 * player reaches it, so no eager list exists.
 */

/**
 * World state (ticket #25): Seed plus owned Cars plus solved Gates - the
 * whole world persists across sessions and reloads exactly where the player
 * left off. `completedGenerated` is the continuation position: how many
 * generated Levels (chain indexes 1..n) the player has solved; the next one
 * is generated on demand from the seed with the grown car set, so the same
 * world always replays identically.
 * @typedef {{ seed: string|number, ownedCars: number, completedGenerated: number }} WorldState
 */

/**
 * A fresh world: the default seed, no Cars, no generated Levels solved.
 * @param {string|number} [seed]
 * @returns {WorldState}
 */
export function createWorldState(seed = DEFAULT_WORLD_SEED) {
  return { seed, ownedCars: 0, completedGenerated: 0 };
}

/** Generation cache: one Level per (seed, chain index, car set) actually
 * generated - entries are deterministic and shared between replay and the
 * grid, so the map grows only with the Levels the player reaches. */
const generatedCache = new Map();

/**
 * The Cars owned entering a chain Level: the gate-reward Cars earned by all
 * earlier chain Levels. Deriving it from the chain keeps replays stable -
 * a previously generated Level always regenerates with the same car set,
 * no matter how many Cars the player owns now.
 * @param {WorldState} world
 * @param {number} levelIndex
 * @returns {number}
 */
function ownedCarsEntering(world, levelIndex) {
  let cars = 0;
  for (let i = 1; i < levelIndex; i++) {
    cars += generatedLevel(world, i).spine.filter((area) => area.gateReward).length;
  }
  return cars;
}

/**
 * The generated Level at a chain index, built on demand from the world's
 * seed with the Cars owned entering it. Cached; deterministic.
 * @param {WorldState} world
 * @param {number} levelIndex chain index (>= 1; Level 1 stays hand-authored)
 * @returns {ChainLevel}
 */
export function generatedLevel(world, levelIndex) {
  if (!Number.isInteger(levelIndex) || levelIndex < 1) {
    throw new RangeError(`generatedLevel: chain index must be >= 1, got ${levelIndex}`);
  }
  const key = `${world.seed}|${levelIndex}|${ownedCarsEntering(world, levelIndex)}`;
  if (!generatedCache.has(key)) {
    generatedCache.set(key, generateLevel(world.seed, levelIndex, ownedCarsEntering(world, levelIndex)));
  }
  return generatedCache.get(key);
}

/**
 * The next chain index to play: one past everything solved.
 * @param {WorldState} world
 * @returns {number}
 */
export function nextWorldLevelIndex(world) {
  return world.completedGenerated + 1;
}

/**
 * Record a solved generated Level (its final Gate solved): the continuation
 * position moves forward and the Level's gate-reward Cars join the world.
 * Pure: returns a new world (the input is untouched).
 * @param {WorldState} world
 * @param {number} levelIndex
 * @param {ChainLevel} level the solved level (its gateRewards are counted)
 * @returns {WorldState}
 */
export function advanceWorld(world, levelIndex, level) {
  const rewards = Array.isArray(level?.spine)
    ? level.spine.filter((area) => area.gateReward).length
    : 0;
  return {
    seed: world.seed,
    ownedCars: world.ownedCars + rewards,
    completedGenerated: Math.max(world.completedGenerated, levelIndex),
  };
}

/**
 * Soft failure (spec #19): respawning at the Area spawn costs nothing -
 * all owned Cars stay, the continuation position stays, and the chain
 * state's solved Gates stay open forever. Returns fresh copies so callers
 * can't mutate the persisted state by accident.
 * @param {WorldState} world
 * @param {import('./levelChains.js').ChainState} chainState
 * @returns {{ world: WorldState, chainState: import('./levelChains.js').ChainState }}
 */
export function respawnAfterFailure(world, chainState) {
  return {
    world: { ...world },
    chainState: { current: chainState.current, solved: [...chainState.solved] },
  };
}

/**
 * Where a soft-failed player respawns: the spawn of the Spine Area they are
 * currently in (the shell drops the player and car there; cars and solved
 * Gates are untouched by respawnAfterFailure above).
 * @param {Level} level
 * @param {number} areaIndex the chain position the failure happened in
 * @returns {{ x: number, z: number }} the Area's playerSpawn
 */
export function respawnSpawn(level, areaIndex) {
  const areas = levelAreas(level);
  // Respawn is a Spine concern: clamp into the Spine, never into the Side
  // Area (a chain Level's last entry is bonus content).
  const max = Array.isArray(level?.spine) ? level.spine.length - 1 : areas.length - 1;
  const i = Math.min(Math.max(0, areaIndex), max);
  return { ...areas[i].config.playerSpawn };
}

/**
 * The Car-earn step for a solved Gate (ticket #23), kept next to
 * advanceWorld so the shell only renders: a Spine Gate's `gateReward`
 * grants its archetype exactly when the player doesn't already drive it -
 * a replayed reward Level is a no-op, never a double-earn.
 * @param {string|null} reward the Area's gateReward archetype
 * @param {number} ownedCars the count held before the earn
 * @returns {number} the count after the earn attempt
 */
export function applyGateReward(reward, ownedCars) {
  if (!reward || ownedCars >= ARCHETYPE_ORDER.length) return ownedCars;
  if (carStatsForOwned(ownedCars).archetype === reward) return ownedCars;
  return ownedCars + 1;
}

/**
 * Every Level known so far: the hand-authored tutorial plus the previously
 * generated Levels (for Level Select replay). The next, unsolved Level is
 * NOT here - it is reached through the one Play action and generated on
 * demand via levelById.
 * @param {WorldState} world
 * @returns {Level[]}
 */
export function knownLevels(world) {
  const levels = [...HAND_LEVELS];
  for (let i = 1; i <= world.completedGenerated; i++) {
    levels.push(generatedLevel(world, i));
  }
  return levels;
}

/**
 * Look a Level up by id, generating it on demand when it is the next chain
 * step. Returns null for unknown ids.
 * @param {WorldState} world
 * @param {string} id
 * @returns {Level|null}
 */
export function levelById(world, id) {
  const hand = HAND_LEVELS.find((lvl) => lvl.id === id);
  if (hand) return hand;
  // Generated ids are `level-${index + 1}` for chain indexes 1..n+1.
  for (let i = 1; i <= world.completedGenerated + 1; i++) {
    if (`level-${i + 1}` === id) return generatedLevel(world, i);
  }
  return null;
}

/**
 * The one Play action's target: the tutorial until it is finished, then the
 * next generated Level in the infinite chain.
 * @param {WorldState} world
 * @param {ProgressRecord} progress
 * @returns {string} a level id
 */
export function continuationLevelId(world, progress) {
  if (!progress.completed.includes('level-1')) return 'level-1';
  return `level-${world.completedGenerated + 2}`;
}

/**
 * Serialize the world state to the string stored in local storage.
 * @param {WorldState} world
 * @returns {string}
 */
export function serializeWorld(world) {
  return JSON.stringify(world);
}

/**
 * Parse a stored string back into a world state. Any malformed or
 * shape-wrong input falls back to a fresh world so a corrupt save never
 * bricks the game.
 * @param {string} stored
 * @returns {WorldState}
 */
export function deserializeWorld(stored) {
  try {
    const parsed = JSON.parse(stored);
    const seedOk =
      (typeof parsed.seed === 'string' && parsed.seed !== '') ||
      typeof parsed.seed === 'number';
    if (
      seedOk &&
      Number.isInteger(parsed.ownedCars) && parsed.ownedCars >= 0 &&
      Number.isInteger(parsed.completedGenerated) && parsed.completedGenerated >= 0
    ) {
      return {
        seed: parsed.seed,
        ownedCars: parsed.ownedCars,
        completedGenerated: parsed.completedGenerated,
      };
    }
  } catch {
    // fall through to a fresh world
  }
  return createWorldState();
}

/**
 * The Areas of a Level, normalized: a single-Area Level yields itself as a
 * one-entry list; a chain Level yields its Spine Areas in order with the
 * Side Area (if any) appended last. This is the one shape the render shell
 * consumes - no shell code knows whether a Level was authored as a single
 * Area or a chain (ticket #20).
 * @param {Level} level
 * @returns {ChainArea[]}
 */
export function levelAreas(level) {
  if (level && Array.isArray(level.spine)) {
    return chainAreas(level);
  }
  return [{ config: level.config, layout: level.layout }];
}

/**
 * Validate a Level's shape and content. Returns named error strings; an
 * empty array means the level is loadable. Content follows the existing
 * area-config validation pattern; a chain Level (a Spine plus optional
 * Side Area, ticket #20) validates through the chain module instead.
 * @param {Level} level
 * @returns {string[]}
 */
export function validateLevel(level) {
  const errors = [];
  if (!level || typeof level !== 'object') return ['level: not an object'];
  if (typeof level.id !== 'string' || level.id === '') errors.push('id: missing');
  if (typeof level.title !== 'string' || level.title === '') errors.push('title: missing');
  if (level.spine !== undefined || level.sideArea !== undefined) {
    const chainErrors = validateChain({ spine: level.spine, sideArea: level.sideArea ?? null });
    if (chainErrors.length > 0) {
      errors.push(...chainErrors.map((e) => `chain: ${e}`));
    }
    return errors;
  }
  const areaErrors = validateAreaConfig(level.config);
  if (areaErrors.length > 0) {
    errors.push(...areaErrors.map((e) => `config: ${e}`));
  }
  const layoutErrors = validateLayout(level.layout);
  if (layoutErrors.length > 0) {
    errors.push(...layoutErrors.map((e) => `layout: ${e}`));
  }
  return errors;
}

/**
 * @typedef {{ unlocked: string[], completed: string[] }} ProgressRecord
 */

/**
 * A fresh record: the first Level unlocked, nothing completed.
 * @param {Level[]} levels
 * @returns {ProgressRecord}
 */
export function createProgress(levels) {
  return {
    unlocked: levels.length > 0 ? [levels[0].id] : [],
    completed: [],
  };
}

/**
 * Record a finished-Level event. Pure: returns a new record (the input is
 * untouched). Finishing a level marks it complete; if it is the last
 * unlocked step of the chain, the next level in order unlocks. Finishing a
 * level that is locked (its predecessor not completed) or unknown is
 * ignored - locked stays locked.
 * @param {ProgressRecord} record
 * @param {Level[]} levels
 * @param {string} levelId
 * @returns {ProgressRecord}
 */
export function recordLevelFinished(record, levels, levelId) {
  const index = levels.findIndex((lvl) => lvl.id === levelId);
  if (index === -1) return record;
  if (!record.unlocked.includes(levelId)) return record;
  if (record.completed.includes(levelId)) return record;

  const completed = [...record.completed, levelId];
  const unlocked = [...record.unlocked];
  const next = levels[index + 1];
  if (next && !unlocked.includes(next.id)) unlocked.push(next.id);
  return { unlocked, completed };
}

/**
 * Serialize a record to the string stored in local storage.
 * @param {ProgressRecord} record
 * @returns {string}
 */
export function serializeProgress(record) {
  return JSON.stringify(record);
}

/**
 * Parse a stored string back into a record. Any malformed or shape-wrong
 * input falls back to a fresh record so a corrupt save never bricks menus.
 * @param {string} stored
 * @returns {ProgressRecord}
 */
export function deserializeProgress(stored) {
  try {
    const parsed = JSON.parse(stored);
    if (
      parsed &&
      Array.isArray(parsed.unlocked) &&
      Array.isArray(parsed.completed) &&
      parsed.unlocked.every((id) => typeof id === 'string') &&
      parsed.completed.every((id) => typeof id === 'string')
    ) {
      return { unlocked: parsed.unlocked, completed: parsed.completed };
    }
  } catch {
    // fall through to fresh record
  }
  return createProgress(HAND_LEVELS);
}
