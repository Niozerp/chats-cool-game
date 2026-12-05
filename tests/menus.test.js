import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  startLevel,
  leaveLevel,
  completeLevel,
  nextLevelId,
  levelEntryStatus,
  gridEntries,
} from '../src/menus.js';
import { LEVELS, createProgress, recordLevelFinished } from '../src/levels.js';
import { areaConfig } from '../src/streetLayout.js';

const TWO_LEVELS = [
  { id: 'a', title: 'A', config: areaConfig },
  { id: 'b', title: 'B', config: areaConfig },
];

describe('menu screen state', () => {
  it('boots on the title screen with no level', () => {
    expect(createMenuState()).toEqual({ screen: 'title', levelId: null });
  });

  it('Play opens the Level Select grid', () => {
    expect(play(createMenuState())).toEqual({ screen: 'select', levelId: null });
  });

  it('selecting a level starts it', () => {
    expect(startLevel(play(createMenuState()), 'a')).toEqual({ screen: 'playing', levelId: 'a' });
  });

  it('leaving a level returns to the grid with no level held', () => {
    const playing = startLevel(play(createMenuState()), 'a');
    expect(leaveLevel(playing)).toEqual({ screen: 'select', levelId: null });
  });

  it('state transitions are pure - inputs are untouched', () => {
    const s = createMenuState();
    play(s);
    expect(s.screen).toBe('title');
    const sel = play(s);
    startLevel(sel, 'a');
    expect(sel.screen).toBe('select');
  });
});

describe('levelEntryStatus', () => {
  it('marks a completed level completed', () => {
    const rec = recordLevelFinished(createProgress(TWO_LEVELS), TWO_LEVELS, 'a');
    expect(levelEntryStatus(rec, 'a')).toBe('completed');
  });

  it('marks an unlocked-but-not-completed level unlocked', () => {
    expect(levelEntryStatus(createProgress(TWO_LEVELS), 'a')).toBe('unlocked');
  });

  it('marks an unknown or not-unlocked level locked', () => {
    const rec = createProgress(TWO_LEVELS);
    expect(levelEntryStatus(rec, 'b')).toBe('locked');
    expect(levelEntryStatus(rec, 'nope')).toBe('locked');
  });
});

describe('nextLevelId (ticket #17)', () => {
  it('returns the next level in order', () => {
    expect(nextLevelId(TWO_LEVELS, 'a')).toBe('b');
  });

  it('returns null for the last level', () => {
    expect(nextLevelId(TWO_LEVELS, 'b')).toBeNull();
  });

  it('returns null for an unknown level', () => {
    expect(nextLevelId(TWO_LEVELS, 'nope')).toBeNull();
  });
});

describe('completeLevel (ticket #17)', () => {
  it('a mid-chain level shows the complete screen with the next level held', () => {
    const playing = startLevel(play(createMenuState()), 'a');
    expect(completeLevel(TWO_LEVELS, 'a')).toEqual({
      screen: 'complete',
      levelId: 'a',
      nextLevelId: 'b',
    });
  });

  it('the last level completes straight back to the grid', () => {
    const playing = startLevel(play(createMenuState()), 'b');
    expect(completeLevel(TWO_LEVELS, 'b')).toEqual({
      screen: 'select',
      levelId: null,
    });
  });
});

describe('gridEntries', () => {
  it('lists every level in order with id, title and status', () => {
    const rec = createProgress(TWO_LEVELS);
    expect(gridEntries(TWO_LEVELS, rec)).toEqual([
      { id: 'a', title: 'A', status: 'unlocked', startable: true },
      { id: 'b', title: 'B', status: 'locked', startable: false },
    ]);
  });

  it('completed levels stay startable', () => {
    const rec = recordLevelFinished(createProgress(TWO_LEVELS), TWO_LEVELS, 'a');
    expect(gridEntries(TWO_LEVELS, rec)[0]).toEqual({
      id: 'a',
      title: 'A',
      status: 'completed',
      startable: true,
    });
  });

  it('the shipped level list shows level 1 playable, later levels locked on a fresh record', () => {
    expect(LEVELS.length).toBeGreaterThan(1);
    const entries = gridEntries(LEVELS, createProgress(LEVELS));
    expect(entries).toHaveLength(LEVELS.length);
    expect(entries[0]).toEqual({
      id: 'level-1',
      title: LEVELS[0].title,
      status: 'unlocked',
      startable: true,
    });
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]).toEqual({
        id: LEVELS[i].id,
        title: LEVELS[i].title,
        status: 'locked',
        startable: false,
      });
    }
  });
});
