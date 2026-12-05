// Logic layer: the Level list (ticket #14). Pure, no three.js and no DOM.
// A Level is a self-contained playable chunk: an id, a display title and a
// data-driven config interpreted by the shell's world loader. Level 1 wraps
// the Slice street's Area config.

import { validateAreaConfig } from './puzzle.js';
import { streetLayout, parkLayout, validateLayout } from './levelLayouts.js';

/**
 * @typedef {{ id: string, title: string, config: import('./puzzle.js').AreaConfig,
 *   layout: import('./levelLayouts.js').LevelLayout }} Level
 * @type {Level[]}
 */
export const LEVELS = [
  {
    id: 'level-1',
    title: 'The Street',
    config: streetLayout.areaConfig,
    layout: streetLayout,
  },
  {
    id: 'level-2',
    title: 'The Park',
    config: parkLayout.areaConfig,
    layout: parkLayout,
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
  return createProgress(LEVELS);
}
