import { describe, it, expect } from 'vitest';
import {
  createRichPuzzleState,
  hitPuzzleNode,
  breakPuzzleCrate,
  stepRichPuzzle,
  updateRichPuzzlePosition,
  richObjectiveText,
} from '../src/puzzleTypes.js';

describe('rich middle-school puzzles', () => {
  it('sequence puzzle solves in order and resets on wrong order', () => {
    const s = createRichPuzzleState({
      kind: 'sequence',
      nodes: [{ x: 0, z: 10 }, { x: 0, z: 20 }, { x: 0, z: 30 }],
    });
    expect(hitPuzzleNode(s, 1).reset).toBe(true);
    expect(s.nextSequenceIndex).toBe(0);
    expect(hitPuzzleNode(s, 0).solved).toBe(false);
    expect(hitPuzzleNode(s, 1).solved).toBe(false);
    expect(hitPuzzleNode(s, 2).solved).toBe(true);
    expect(s.solved).toBe(true);
  });

  it('timed-switches puzzle resets if timer expires and solves when both hit in time', () => {
    const s = createRichPuzzleState({
      kind: 'timed-switches',
      timeLimit: 5,
      nodes: [{ x: -4, z: 10 }, { x: 4, z: 20 }],
    });
    hitPuzzleNode(s, 0);
    expect(s.timerActive).toBe(true);
    stepRichPuzzle(s, 6);
    expect(s.timerActive).toBe(false);
    expect(s.nodes[0].hit).toBe(false);
    hitPuzzleNode(s, 0);
    const res = hitPuzzleNode(s, 1);
    expect(res.solved).toBe(true);
  });

  it('breakable-barrier requires crates smashed before switch activates', () => {
    const s = createRichPuzzleState({
      kind: 'breakable-barrier',
      crates: [{ x: 0, z: 18 }, { x: 2, z: 18 }],
      nodes: [{ x: 0, z: 20 }],
    });
    expect(hitPuzzleNode(s, 0).changed).toBe(false);
    breakPuzzleCrate(s, 0);
    breakPuzzleCrate(s, 1);
    expect(hitPuzzleNode(s, 0).solved).toBe(true);
  });

  it('ramp-jump requires airborne ring pass and target hit', () => {
    const s = createRichPuzzleState({
      kind: 'ramp-jump',
      jumpRing: { x: 0, y: 2.5, z: 24 },
      nodes: [{ x: 0, z: 30 }],
    });
    updateRichPuzzlePosition(s, 0, 2.2, 24, true);
    expect(s.jumpCleared).toBe(true);
    expect(s.solved).toBe(false);
    expect(hitPuzzleNode(s, 0).solved).toBe(true);
  });

  it('food-delivery solves when pickup collected and delivered', () => {
    const s = createRichPuzzleState({
      kind: 'food-delivery',
      pickup: { x: -3, z: 15, asset: 'pizza', label: 'Pizza' },
      dropZone: { x: 3, z: 30 },
      nodes: [],
    });
    expect(richObjectiveText(s)).toContain('Pizza');
    updateRichPuzzlePosition(s, -3, 0, 15, false);
    expect(s.carryingPickup).toBe(true);
    const res = updateRichPuzzlePosition(s, 3, 0, 30, false);
    expect(res.solved).toBe(true);
  });
});
