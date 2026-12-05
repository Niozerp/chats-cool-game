// Logic layer: the Level list (ticket #14). Pure, no three.js and no DOM.
// A Level is a self-contained playable chunk: an id, a display title and a
// data-driven config interpreted by the shell's world loader. Level 1 wraps
// the Slice street's Area config.

import { validateAreaConfig, validateSideAreaConfig, boundsTouch } from './puzzle.js';
import { areaConfig, twoBlocksConfig } from './streetLayout.js';

/**
 * @typedef {import('./puzzle.js').AreaConfig} AreaConfig
 * @typedef {{ spine: AreaConfig[], sideArea?: import('./puzzle.js').SideAreaConfig | null }} LevelConfig
 *   The required path is the Spine: Areas joined end to end along z by their
 *   Gates (Area 1's Gate opens into Area 2, ...). sideArea is the one
 *   optional bonus branch; the Spine alone is always completable.
 * @typedef {{ id: string, title: string, config: LevelConfig }} Level
 * @type {Level[]}
 */
export const LEVELS = [
  {
    id: 'level-1',
    title: 'The Street',
    config: { spine: [areaConfig] },
  },
  {
    // Hand-authored chain proof (ticket #20); #22 serves generated
    // content from Level 2 on through this same slot.
    id: 'level-2',
    title: 'Two Blocks',
    config: twoBlocksConfig,
  },
];

/**
 * Validate a Level's shape and content. Returns named error strings; an
 * empty array means the level is loadable. Content follows the existing
 * area-config validation pattern.
 * @param {Level} level
 * @returns {string[]}
 */
export function validateLevel(level) {
  const errors = [];
  if (!level || typeof level !== 'object') return ['level: not an object'];
  if (typeof level.id !== 'string' || level.id === '') errors.push('id: missing');
  if (typeof level.title !== 'string' || level.title === '') errors.push('title: missing');
  const configErrors = validateLevelConfig(level.config);
  if (configErrors.length > 0) {
    errors.push(...configErrors.map((e) => `config: ${e}`));
  }
  return errors;
}

/**
 * Validate a Level config: a Spine of Areas plus an optional Side Area.
 * Returns named error strings; an empty array means the Level is loadable.
 * Spine Areas are numbered from 1 in error text, as in the design docs.
 * @param {LevelConfig} config
 * @returns {string[]}
 */
export function validateLevelConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object') return ['level config: config is not an object'];
  if (!Array.isArray(config.spine) || config.spine.length === 0) {
    errors.push('spine: must be a non-empty array');
    return errors;
  }
  config.spine.forEach((area, i) => {
    for (const e of validateAreaConfig(area)) errors.push(`spine area ${i + 1}: ${e}`);
  });
  // The Spine is walked: every Area must continue from the previous one's
  // far edge, with a shared width, or the chain has a hole the player can
  // never cross even with every Gate open.
  config.spine.forEach((area, i) => {
    const prev = config.spine[i - 1];
    if (!prev || !area?.bounds || !prev.bounds) return;
    const n = i + 1;
    if (area.bounds.minZ !== prev.bounds.maxZ) errors.push(`spine area ${n}: bounds minZ must equal area ${n - 1} maxZ`);
    if (area.bounds.minX > prev.bounds.maxX || prev.bounds.minX > area.bounds.maxX) {
      errors.push(`spine area ${n}: bounds must overlap area ${n - 1} along x`);
    }
  });
  const side = config.sideArea;
  if (side !== undefined && side !== null) {
    if (side === null || typeof side !== 'object') errors.push('side area: config is not an object');
    else {
      for (const e of validateSideAreaConfig(side)) errors.push(`side area: ${e}`);
      if (side.bounds && !config.spine.some((a) => a?.bounds && boundsTouch(side.bounds, a.bounds))) {
        errors.push('side area: bounds must connect to a spine area');
      }
    }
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
  return createProgress(LEVELS);
}
