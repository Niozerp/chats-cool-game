// Logic layer: Level chains (ticket #20). Pure, no three.js and no DOM.
// A Level may be a chain of Areas instead of a single one: a Spine (a linear
// chain of Areas joined by Gates, always completable) plus at most one
// optional Side Area branching perpendicular on x. Validation returns named
// errors in the validateAreaConfig style, and the chain state machine walks
// the Spine Area by Area - solving a Gate opens the path into the next
// Area, solved Gates stay open forever, and the Level is finished once
// every Spine Gate is solved.

import { validateAreaConfig } from './puzzle.js';
import { validateLayout } from './levelLayouts.js';

/**
 * @typedef {{ config: import('./puzzle.js').AreaConfig, layout: import('./levelLayouts.js').LevelLayout }} ChainArea
 * @typedef {{ spine: ChainArea[], sideArea: ChainArea|null }} LevelChain
 * @typedef {{ current: number, solved: boolean[] }} ChainState
 */

/**
 * Validate one chain area (config + layout). Returns named error strings.
 * @param {ChainArea} chainArea
 * @returns {string[]}
 */
function validateChainArea(chainArea) {
  if (!chainArea || typeof chainArea !== 'object') return ['area: not an object'];
  const errors = [];
  const configErrors = validateAreaConfig(chainArea.config);
  if (configErrors.length > 0) errors.push(...configErrors);
  const layoutErrors = validateLayout(chainArea.layout);
  if (layoutErrors.length > 0) errors.push(...layoutErrors.map((e) => `layout: ${e}`));
  return errors;
}

/**
 * Validate a Level chain. Returns an array of named error strings; an empty
 * array means the chain is playable. Spine errors are index-prefixed so a
 * bad Area fails loudly with its position in the chain.
 * @param {LevelChain} chain
 * @returns {string[]}
 */
export function validateChain(chain) {
  if (!chain || typeof chain !== 'object') return ['chain: not an object'];
  const errors = [];
  const spine = chain.spine;
  if (spine === undefined) {
    errors.push('spine: missing');
  } else if (!Array.isArray(spine)) {
    errors.push('spine: not an array');
  } else if (spine.length === 0) {
    errors.push('spine: must have at least one area');
  } else {
    spine.forEach((chainArea, i) => {
      const areaErrors = validateChainArea(chainArea);
      if (areaErrors.length > 0) errors.push(...areaErrors.map((e) => `spine[${i}]: ${e}`));
    });
  }
  if (chain.sideArea != null) {
    const sideErrors = validateChainArea(chain.sideArea);
    if (sideErrors.length > 0) errors.push(...sideErrors.map((e) => `sideArea: ${e}`));
  }
  return errors;
}

/**
 * A fresh chain state: the player is in the first Spine Area and every
 * Spine Gate is closed.
 * @param {number} spineLength
 * @returns {ChainState}
 */
export function createChainState(spineLength) {
  return { current: 0, solved: Array.from({ length: spineLength }, () => false) };
}

/**
 * Record a solved Gate. Solved Gates stay open forever - solving an
 * already-solved Gate is not an event. Out-of-range indexes are ignored.
 * @param {ChainState} state
 * @param {number} index
 * @returns {boolean} true on the tick the Gate becomes solved
 */
export function solveGate(state, index) {
  if (index < 0 || index >= state.solved.length) return false;
  if (state.solved[index]) return false;
  state.solved[index] = true;
  state.current = Math.min(index + 1, state.solved.length - 1);
  return true;
}

/**
 * A solved Gate never blocks; an unsolved one does.
 * @param {ChainState} state
 * @param {number} index
 * @returns {boolean}
 */
export function isGateOpen(state, index) {
  return state.solved[index] === true;
}

/**
 * The first Spine Area whose Gate is still closed, or -1 once every Spine
 * Gate is solved (the Level is finished). Backtracking is free: earlier
 * areas stay reachable through their open Gates regardless of `current`.
 * @param {ChainState} state
 * @returns {number}
 */
export function nextGateIndex(state) {
  const i = state.solved.indexOf(false);
  return i === -1 ? -1 : i;
}
