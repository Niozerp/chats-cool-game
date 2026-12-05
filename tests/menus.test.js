import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  startLevel,
  leaveLevel,
  completeLevel,
  nextLevelId,
  levelEntryStatus,
  openLevelSelect,
  gridEntries,
} from '../src/menus.js';
import {
  HAND_LEVELS,
  createWorldState,
  generatedLevel,
  advanceWorld,
  nextWorldLevelIndex,
  knownLevels,
  createProgress,
  recordLevelFinished,
} from '../src/levels.js';
import { areaConfig } from '../src/streetLayout.js';

const TWO_LEVELS = [
  { id: 'a', title: 'A', config: areaConfig },
  { id: 'b', title: 'B', config: areaConfig },
];

describe('menu screen state', () => {
  it('boots on the title screen with no level', () => {
    expect(createMenuState()).toEqual({ screen: 'title', levelId: null });
  });

  it('Play starts the continuation level - no menu fiddling (ticket #25)', () => {
    expect(play(createMenuState(), 'level-2')).toEqual({ screen: 'playing', levelId: 'level-2' });
  });

  it('openLevelSelect shows the Level Select grid', () => {
    expect(openLevelSelect(createMenuState())).toEqual({ screen: 'select', levelId: null });
  });

  it('selecting a level starts it', () => {
    expect(startLevel(openLevelSelect(createMenuState()), 'a')).toEqual({ screen: 'playing', levelId: 'a' });
  });

  it('leaving a level returns to the grid with no level held', () => {
    const playing = startLevel(openLevelSelect(createMenuState()), 'a');
    expect(leaveLevel(playing)).toEqual({ screen: 'select', levelId: null });
  });

  it('state transitions are pure - inputs are untouched', () => {
    const s = createMenuState();
    play(s, 'level-2');
    expect(s.screen).toBe('title');
    const sel = openLevelSelect(s);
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
    expect(completeLevel(TWO_LEVELS, 'a')).toEqual({
      screen: 'complete',
      levelId: 'a',
      nextLevelId: 'b',
    });
  });

  it('the last level completes straight back to the grid', () => {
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

  it('the world level list shows level 1 playable, later generated levels locked on a fresh record', () => {
    let world = createWorldState();
    for (let i = 0; i < 3; i++) {
      const idx = nextWorldLevelIndex(world);
      world = advanceWorld(world, idx, generatedLevel(world, idx));
    }
    const levels = knownLevels(world);
    expect(levels.length).toBeGreaterThan(1);
    const entries = gridEntries(levels, createProgress(levels));
    expect(entries).toHaveLength(levels.length);
    expect(entries[0]).toEqual({
      id: 'level-1',
      title: levels[0].title,
      status: 'unlocked',
      startable: true,
    });
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]).toEqual({
        id: levels[i].id,
        title: levels[i].title,
        status: 'locked',
        startable: false,
      });
    }
  });

  it('Level Select lists previously generated levels for replay (ticket #25)', () => {
    const w0 = createWorldState();
    expect(knownLevels(w0)).toEqual(HAND_LEVELS);
    const w1 = advanceWorld(w0, 1, generatedLevel(w0, 1));
    const w2 = advanceWorld(w1, 2, generatedLevel(w1, 2));
    const entries = gridEntries(knownLevels(w2), createProgress(knownLevels(w2)));
    expect(entries.map((e) => e.id)).toEqual(['level-1', 'level-2', 'level-3']);
    expect(entries[0].startable).toBe(true);
    expect(entries[1].startable).toBe(false); // locked until its predecessor finishes
  });
});
