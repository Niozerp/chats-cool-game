import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  startLevel,
  leaveLevel,
  levelEntryStatus,
  gridEntries,
} from '../src/menus.js';
import { LEVELS, createProgress, recordLevelFinished } from '../src/levels.js';
import { areaConfig } from '../src/streetLayout.js';

const TWO_LEVELS = [
  { id: 'a', title: 'A', config: { spine: [areaConfig] } },
  { id: 'b', title: 'B', config: { spine: [areaConfig] } },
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

  it('the shipped level list shows level 1 playable and level 2 locked on a fresh record', () => {
    expect(gridEntries(LEVELS, createProgress(LEVELS))).toEqual([
      { id: 'level-1', title: LEVELS[0].title, status: 'unlocked', startable: true },
      { id: 'level-2', title: LEVELS[1].title, status: 'locked', startable: false },
    ]);
  });
});
