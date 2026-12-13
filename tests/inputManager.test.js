import { describe, expect, it } from 'vitest';
import { formatActionHint } from '../src/input/inputManager.js';

describe('inputManager formatActionHint seam (ticket #114)', () => {
  it('formats Desktop action hints with keyboard labels', () => {
    expect(formatActionHint('enterCar', 'desktop')).toBe('[E] Enter');
    expect(formatActionHint('leaveShop', 'desktop')).toBe('Leave Shop (Esc)');
    expect(formatActionHint('shopChoice', 'desktop', { index: 1, name: 'Pulse Rifle' })).toBe(
      '[1] Pulse Rifle',
    );
  });

  it('formats Touch action hints without keyboard prefixes', () => {
    expect(formatActionHint('enterCar', 'touch')).toBe('');
    expect(formatActionHint('leaveShop', 'touch')).toBe('Leave Shop');
    expect(formatActionHint('shopChoice', 'touch', { index: 2, name: 'Scatter' })).toBe('Scatter');
  });

  it('formats Gamepad action hints with controller glyphs', () => {
    expect(formatActionHint('enterCar', 'gamepad')).toBe('[X] Enter');
    expect(formatActionHint('leaveShop', 'gamepad')).toBe('Leave Shop (B)');
    expect(formatActionHint('shopChoice', 'gamepad', { index: 1, name: 'Sniper' })).toBe('Sniper');
  });
});
