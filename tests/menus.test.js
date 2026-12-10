import { describe, it, expect } from 'vitest';
import { createMenuState, play, leavePlay } from '../src/menus.js';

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
});
