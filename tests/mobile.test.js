import { describe, it, expect } from 'vitest';
import { computePixelRatio, isPortrait, MAX_PIXEL_RATIO } from '../src/mobile.js';

describe('computePixelRatio', () => {
  it('caps device pixel ratio at MAX_PIXEL_RATIO', () => {
    expect(computePixelRatio(4)).toBe(MAX_PIXEL_RATIO);
    expect(computePixelRatio(3)).toBe(MAX_PIXEL_RATIO);
  });

  it('keeps ratios at or below the cap unchanged', () => {
    expect(computePixelRatio(1.5)).toBe(1.5);
    expect(computePixelRatio(2)).toBe(MAX_PIXEL_RATIO);
    expect(computePixelRatio(1)).toBe(1);
  });

  it('never returns below 1 even for weird inputs', () => {
    expect(computePixelRatio(0)).toBe(1);
    expect(computePixelRatio(undefined)).toBe(1);
  });
});

describe('isPortrait', () => {
  it('is true when height exceeds width', () => {
    expect(isPortrait(390, 844)).toBe(true);
  });
  it('is false for landscape and square', () => {
    expect(isPortrait(844, 390)).toBe(false);
    expect(isPortrait(500, 500)).toBe(false);
  });
});
