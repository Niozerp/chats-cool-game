// Logic layer: middle-school-friendly procedural puzzle mechanics.
// Pure state machines, no three.js, no DOM.

export const PUZZLE_KINDS = [
  'sequence',
  'timed-switches',
  'ramp-jump',
  'breakable-barrier',
  'food-delivery',
];

export const TIMED_WINDOW_SECONDS = 12; // generous for middle-schoolers
export const PICKUP_RADIUS = 2.4;
export const DELIVERY_RADIUS = 3.2;
export const JUMP_RING_RADIUS = 3.8;

/**
 * @typedef {{ x: number, z: number, y?: number, label?: string, color?: number, hit?: boolean }} PuzzleNode
 * @typedef {{
 *   kind: 'sequence'|'timed-switches'|'ramp-jump'|'breakable-barrier'|'food-delivery',
 *   nodes?: PuzzleNode[],
 *   crates?: { x: number, z: number, broken?: boolean }[],
 *   ramp?: import('./ramps.js').RampSpec,
 *   jumpRing?: { x: number, y: number, z: number },
 *   pickup?: { x: number, z: number, asset: string, label: string },
 *   dropZone?: { x: number, z: number },
 *   timeLimit?: number,
 * }} AreaPuzzleSpec
 */

/**
 * Create mutable runtime state for an Area's rich puzzle.
 * @param {AreaPuzzleSpec} spec
 */
export function createRichPuzzleState(spec) {
  const kind = spec?.kind ?? 'sequence';
  const nodes = (spec?.nodes ?? []).map((n) => ({ ...n, hit: false }));
  const crates = (spec?.crates ?? []).map((c) => ({ ...c, broken: false }));
  return {
    kind,
    spec,
    nodes,
    crates,
    nextSequenceIndex: 0,
    timer: 0,
    timerActive: false,
    jumpCleared: false,
    carryingPickup: false,
    delivered: false,
    solved: false,
    feedback: '',
  };
}

/**
 * Tick puzzle timers (for timed-switches).
 * @param {ReturnType<typeof createRichPuzzleState>} state
 * @param {number} dt
 */
export function stepRichPuzzle(state, dt) {
  if (state.solved) return state;
  if (state.kind === 'timed-switches' && state.timerActive) {
    state.timer -= dt;
    if (state.timer <= 0) {
      state.timer = 0;
      state.timerActive = false;
      for (const n of state.nodes) n.hit = false;
      state.feedback = 'Time up! Shoot Switch A again!';
    }
  }
  return state;
}

/**
 * Record a blaster hit on node `index`. Returns { changed, solved, reset, feedback }.
 */
export function hitPuzzleNode(state, index) {
  if (state.solved || index < 0 || index >= state.nodes.length) {
    return { changed: false, solved: false, reset: false, feedback: '' };
  }
  const node = state.nodes[index];

  if (state.kind === 'sequence') {
    if (index === state.nextSequenceIndex) {
      node.hit = true;
      state.nextSequenceIndex += 1;
      if (state.nextSequenceIndex >= state.nodes.length) {
        state.solved = true;
        state.feedback = 'Sequence complete! Gate open!';
        return { changed: true, solved: true, reset: false, feedback: state.feedback };
      }
      state.feedback = `Nice! Now shoot #${state.nextSequenceIndex + 1}!`;
      return { changed: true, solved: false, reset: false, feedback: state.feedback };
    }
    // Wrong order: friendly reset
    for (const n of state.nodes) n.hit = false;
    state.nextSequenceIndex = 0;
    state.feedback = 'Oops! Shoot #1 first!';
    return { changed: true, solved: false, reset: true, feedback: state.feedback };
  }

  if (state.kind === 'timed-switches') {
    if (node.hit) return { changed: false, solved: false, reset: false, feedback: '' };
    node.hit = true;
    if (!state.timerActive) {
      state.timerActive = true;
      state.timer = state.spec.timeLimit ?? TIMED_WINDOW_SECONDS;
    }
    if (state.nodes.every((n) => n.hit)) {
      state.solved = true;
      state.timerActive = false;
      state.feedback = 'Both switches hit in time! Gate open!';
      return { changed: true, solved: true, reset: false, feedback: state.feedback };
    }
    state.feedback = `Quick! Hit the other switch (${Math.ceil(state.timer)}s)!`;
    return { changed: true, solved: false, reset: false, feedback: state.feedback };
  }

  if (state.kind === 'breakable-barrier') {
    const remainingCrates = state.crates.filter((c) => !c.broken).length;
    if (remainingCrates > 0) {
      state.feedback = 'Blast the crates blocking the switch first!';
      return { changed: false, solved: false, reset: false, feedback: state.feedback };
    }
    node.hit = true;
    state.solved = true;
    state.feedback = 'Hidden switch activated! Gate open!';
    return { changed: true, solved: true, reset: false, feedback: state.feedback };
  }

  if (state.kind === 'ramp-jump') {
    node.hit = true;
    if (state.jumpCleared) {
      state.solved = true;
      state.feedback = 'Stunt target + jump cleared! Gate open!';
      return { changed: true, solved: true, reset: false, feedback: state.feedback };
    }
    state.feedback = 'Target hit! Now hit the ramp and jump through the ring!';
    return { changed: true, solved: false, reset: false, feedback: state.feedback };
  }

  return { changed: false, solved: false, reset: false, feedback: '' };
}

/**
 * Break a crate in a breakable-barrier puzzle (by shooting or ramming with a car).
 */
export function breakPuzzleCrate(state, crateIndex) {
  if (state.solved || crateIndex < 0 || crateIndex >= state.crates.length) return false;
  if (state.crates[crateIndex].broken) return false;
  state.crates[crateIndex].broken = true;
  const left = state.crates.filter((c) => !c.broken).length;
  state.feedback = left === 0
    ? 'Path clear! Shoot the revealed switch!'
    : `Crate smashed! ${left} left`;
  return true;
}

/**
 * Update spatial puzzle checks (ramp jump ring, food pickup & delivery).
 */
export function updateRichPuzzlePosition(state, x, y, z, airborne) {
  if (state.solved) return { changed: false, solved: false };

  if (state.kind === 'ramp-jump' && !state.jumpCleared && state.spec.jumpRing) {
    const r = state.spec.jumpRing;
    const dist = Math.hypot(x - r.x, z - r.z);
    if (dist <= JUMP_RING_RADIUS && (airborne || y >= 0.8)) {
      state.jumpCleared = true;
      if (state.nodes.length === 0 || state.nodes.every((n) => n.hit)) {
        state.solved = true;
        state.feedback = 'Awesome jump! Gate open!';
        return { changed: true, solved: true };
      }
      state.feedback = 'Great jump! Now shoot the stunt target!';
      return { changed: true, solved: false };
    }
  }

  if (state.kind === 'food-delivery') {
    if (!state.carryingPickup && state.spec.pickup) {
      const p = state.spec.pickup;
      if (Math.hypot(x - p.x, z - p.z) <= PICKUP_RADIUS) {
        state.carryingPickup = true;
        state.feedback = `Got the ${p.label}! Bring it to the glowing drop zone!`;
        return { changed: true, solved: false };
      }
    } else if (state.carryingPickup && state.spec.dropZone) {
      const d = state.spec.dropZone;
      if (Math.hypot(x - d.x, z - d.z) <= DELIVERY_RADIUS) {
        state.delivered = true;
        state.solved = true;
        state.feedback = 'Snack delivered! Gate open!';
        return { changed: true, solved: true };
      }
    }
  }

  return { changed: false, solved: false };
}

/**
 * Short, middle-school-clear objective line for the HUD.
 */
export function richObjectiveText(state) {
  if (!state) return 'Reach the gate';
  if (state.solved) return 'Gate open! Drive or walk through!';
  switch (state.kind) {
    case 'sequence':
      return `Shoot targets in order: #${state.nextSequenceIndex + 1} of ${state.nodes.length}`;
    case 'timed-switches': {
      const hit = state.nodes.filter((n) => n.hit).length;
      if (state.timerActive) return `Hit Switch 2 fast! (${Math.ceil(state.timer)}s left)`;
      return `Shoot both relay switches (${hit}/${state.nodes.length})`;
    }
    case 'ramp-jump': {
      const targetDone = state.nodes.every((n) => n.hit);
      if (!state.jumpCleared && !targetDone) return 'Hit the ramp jump ring & shoot the stunt target';
      if (!state.jumpCleared) return 'Drive up the ramp & jump through the gold ring!';
      return 'Shoot the stunt target to open the gate!';
    }
    case 'breakable-barrier': {
      const left = state.crates.filter((c) => !c.broken).length;
      if (left > 0) return `Smash ${left} crate${left === 1 ? '' : 's'} blocking the switch`;
      return 'Shoot the revealed switch!';
    }
    case 'food-delivery': {
      const label = state.spec?.pickup?.label ?? 'snack';
      if (!state.carryingPickup) return `Pick up the ${label} on the street`;
      return `Deliver the ${label} to the glowing green zone!`;
    }
    default:
      return 'Solve the puzzle to open the gate';
  }
}
