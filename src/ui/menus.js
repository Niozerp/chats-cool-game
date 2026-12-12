// Logic layer: menu screen state. `play` and `leavePlay` are the title
// screen's two actions (ticket #38). Pure - no three.js and no DOM, so the
// shell renders whatever this module decides and tests drive it headless.

/**
 * @typedef {{ screen: 'title'|'playing'|'paused'|'settings'|'levelUp'|'shop'|'shiftComplete'|'runOver'|'spendStars', returnTo?: 'title'|'paused'|'runOver' }} MenuState
 */

/**
 * Boot state: the title screen.
 * @returns {MenuState}
 */
export function createMenuState() {
  return { screen: 'title' };
}

/**
 * The title screen's Play action (ticket #38): opens the flat test plain.
 * @returns {MenuState}
 */
export function play() {
  return { screen: 'playing' };
}

/**
 * Leaving the test plain returns to the title screen.
 * @returns {MenuState}
 */
export function leavePlay() {
  return { screen: 'title' };
}

/**
 * Dying On foot ends the Run and opens the Run over screen (ticket #50).
 * @returns {MenuState}
 */
export function endRun() {
  return { screen: 'runOver' };
}

/**
 * Drive Again starts a fresh Run from the Run over screen (ticket #50).
 * @returns {MenuState}
 */
export function driveAgain() {
  return { screen: 'playing' };
}

/**
 * Leveling up pauses the Run to offer Perks (ticket #51).
 * @returns {MenuState}
 */
export function openLevelUp() {
  return { screen: 'levelUp' };
}

/**
 * Resuming after choosing a Perk returns to active play (ticket #51).
 * @returns {MenuState}
 */
export function closeLevelUp() {
  return { screen: 'playing' };
}

/**
 * Stopping in a Town Shop zone pauses the Run and opens the Shop (ticket #52).
 * @returns {MenuState}
 */
export function openShop() {
  return { screen: 'shop' };
}

/**
 * Closing the Shop returns to active play (ticket #52).
 * @returns {MenuState}
 */
export function closeShop() {
  return { screen: 'playing' };
}

/**
 * Pause freezes active play and opens the Pause menu (ticket #56).
 * @param {MenuState} [state]
 * @returns {MenuState}
 */
export function pause(state) {
  if (state && state.screen !== 'playing') return state;
  return { screen: 'paused' };
}

/**
 * Resume returns from Pause to active play (ticket #56).
 * @param {MenuState} [state]
 * @returns {MenuState}
 */
export function resume(state) {
  if (state && state.screen !== 'paused') return state;
  return { screen: 'playing' };
}

/**
 * Abandon Run ends the Run and opens the Run over summary (ticket #56).
 * @returns {MenuState}
 */
export function abandonRun() {
  return { screen: 'runOver' };
}

/**
 * Open Settings from Pause or Title, remembering where to return (ticket #56).
 * @param {MenuState} [state]
 * @returns {MenuState}
 */
export function openSettings(state) {
  const returnTo = state?.screen === 'paused' ? 'paused' : 'title';
  return { screen: 'settings', returnTo };
}

/**
 * Close Settings and return to the screen that opened it (ticket #56).
 * @param {MenuState} [state]
 * @returns {MenuState}
 */
export function closeSettings(state) {
  return { screen: state?.returnTo === 'paused' ? 'paused' : 'title' };
}

/**
 * Opening the Spend Stars screen from the Run over or title screen (ticket #54).
 * @param {MenuState} [state]
 * @returns {MenuState & { returnTo: 'runOver' | 'title' }}
 */
export function openSpendStars(state) {
  const returnTo = state?.screen === 'runOver' ? 'runOver' : 'title';
  return { screen: 'spendStars', returnTo };
}

/**
 * Leaving the Spend Stars screen returns to the screen that opened it (ticket #54).
 * @param {MenuState} [state]
 * @returns {MenuState}
 */
export function closeSpendStars(state) {
  return { screen: state?.returnTo === 'runOver' ? 'runOver' : 'title' };
}

/**
 * Resuming a saved Run checkpoint from the title screen (ticket #55).
 * @returns {MenuState}
 */
export function resumeRun() {
  return { screen: 'playing' };
}

/**
 * Reaching 10 Deliveries or 12:00 opens the Shift Complete modal (ticket #125).
 * @returns {MenuState}
 */
export function openShiftComplete() {
  return { screen: 'shiftComplete' };
}

/**
 * Choosing Enter Overtime closes the Shift Complete modal and resumes play (ticket #125).
 * @returns {MenuState}
 */
export function closeShiftComplete() {
  return { screen: 'playing' };
}
