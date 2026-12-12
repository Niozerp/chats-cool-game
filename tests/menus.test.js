import { describe, it, expect } from 'vitest';
import {
  createMenuState,
  play,
  leavePlay,
  endRun,
  driveAgain,
  openLevelUp,
  closeLevelUp,
  openShop,
  closeShop,
} from '../src/ui/menus.js';

describe('menu screen state', () => {
  it('boots on the title screen', () => {
    expect(createMenuState()).toEqual({ screen: 'title' });
  });

  it('Play opens the test plain (ticket #38)', () => {
    expect(play(createMenuState())).toEqual({ screen: 'playing' });
  });

  it('leaving the test plain returns to the title screen (ticket #38)', () => {
    expect(leavePlay(play(createMenuState()))).toEqual({ screen: 'title' });
  });

  it('state transitions are pure - inputs are untouched', () => {
    const s = createMenuState();
    play(s);
    expect(s.screen).toBe('title');
    const playing = play(s);
    leavePlay(playing);
    expect(playing.screen).toBe('playing');
  });

  it('dying On foot transitions to the Run over screen, and Drive Again starts a fresh Run (ticket #50)', () => {
    const playing = play(createMenuState());
    const over = endRun(playing);
    expect(over).toEqual({ screen: 'runOver' });
    expect(playing.screen).toBe('playing');
    const restarted = driveAgain(over);
    expect(restarted).toEqual({ screen: 'playing' });
    expect(over.screen).toBe('runOver');
  });

  it('leveling up pauses into the levelUp screen and choosing a Perk resumes playing (ticket #51)', () => {
    const playing = play(createMenuState());
    const paused = openLevelUp(playing);
    expect(paused).toEqual({ screen: 'levelUp' });
    expect(playing.screen).toBe('playing');
    const resumed = closeLevelUp(paused);
    expect(resumed).toEqual({ screen: 'playing' });
  });

  it('opening a Shop pauses into the shop screen and closing resumes playing (ticket #52)', () => {
    const playing = play(createMenuState());
    const paused = openShop(playing);
    expect(paused).toEqual({ screen: 'shop' });
    expect(playing.screen).toBe('playing');
    const resumed = closeShop(paused);
    expect(resumed).toEqual({ screen: 'playing' });
  });
});
