// Logic layer: menu screen state. `play` and `leavePlay` are the title
// screen's two actions (ticket #38). Pure - no three.js and no DOM, so the
// shell renders whatever this module decides and tests drive it headless.

/**
 * @typedef {{ screen: 'title'|'playing' }} MenuState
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
