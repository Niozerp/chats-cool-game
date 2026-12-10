// Logic layer: menu screen state. `play` and `leavePlay` are the title
// screen's two actions (ticket #38). Everything after them derives the
// puzzle game's Level Select grid (ticket #15). That path is unreachable
// since Play opened the test plain and stays only until ticket #39 deletes
// the puzzle chain. Pure - no three.js and no DOM, so the shell renders
// whatever this module decides and tests drive it headless.

/**
 * @typedef {{ screen: 'title'|'select'|'playing'|'complete', levelId: string|null, nextLevelId?: string|null }} MenuState
 */

/**
 * Boot state: the title screen, no level held.
 * @returns {MenuState}
 */
export function createMenuState() {
  return { screen: 'title', levelId: null };
}

/**
 * The title screen's Play action (ticket #38): opens the flat test plain.
 * No Level is held - the plain is not a Level.
 * @param {MenuState} state
 * @returns {MenuState}
 */
export function play(state) {
  return { screen: 'playing', levelId: null };
}

/**
 * Leaving the test plain returns to the title screen; nothing stays held.
 * @param {MenuState} state
 * @returns {MenuState}
 */
export function leavePlay(state) {
  return { screen: 'title', levelId: null };
}

// ---- Retired puzzle Level path (ADR-0003): unreachable, deleted by ticket #39 ----

/**
 * Opening the Level Select grid (its own button): lists previously
 * generated Levels for replay.
 * @param {MenuState} state
 * @returns {MenuState}
 */
export function openLevelSelect(state) {
  return { screen: 'select', levelId: null };
}

/**
 * Selecting a level in the grid starts it.
 * @param {MenuState} state
 * @param {string} levelId
 * @returns {MenuState}
 */
export function startLevel(state, levelId) {
  return { screen: 'playing', levelId };
}

/**
 * The id of the level after levelId in LEVELS order, or null when levelId
 * is the last level (or unknown).
 * @param {import('./levels.js').Level[]} levels
 * @param {string} levelId
 * @returns {string|null}
 */
export function nextLevelId(levels, levelId) {
  const index = levels.findIndex((lvl) => lvl.id === levelId);
  if (index === -1) return null;
  return levels[index + 1]?.id ?? null;
}

/**
 * A Level's finish condition fired (ticket #17). A mid-chain level shows
 * the complete screen with the next level's id held for the Next button;
 * finishing the last level returns straight to the Level Select grid,
 * which now shows the completed marker from the persisted record.
 * @param {import('./levels.js').Level[]} levels
 * @param {string} levelId
 * @returns {MenuState}
 */
export function completeLevel(levels, levelId) {
  const next = nextLevelId(levels, levelId);
  if (!next) return { screen: 'select', levelId: null };
  return { screen: 'complete', levelId, nextLevelId: next };
}

/**
 * Grid status for one level from a progress record: completed beats
 * unlocked, anything else (unknown id included) is locked.
 * @param {import('./levels.js').ProgressRecord} record
 * @param {string} levelId
 * @returns {'completed'|'unlocked'|'locked'}
 */
export function levelEntryStatus(record, levelId) {
  if (record.completed.includes(levelId)) return 'completed';
  if (record.unlocked.includes(levelId)) return 'unlocked';
  return 'locked';
}

/**
 * One entry per level, in order, with its grid status. Locked entries are
 * not startable; unlocked and completed are.
 * @param {import('./levels.js').Level[]} levels
 * @param {import('./levels.js').ProgressRecord} record
 * @returns {Array<{id: string, title: string, status: 'completed'|'unlocked'|'locked', startable: boolean}>}
 */
export function gridEntries(levels, record) {
  return levels.map((level) => {
    const status = levelEntryStatus(record, level.id);
    return { id: level.id, title: level.title, status, startable: status !== 'locked' };
  });
}
