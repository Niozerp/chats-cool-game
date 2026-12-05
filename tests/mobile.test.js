import { describe, it, expect } from 'vitest';
import { computePixelRatio, MAX_PIXEL_RATIO } from '../src/mobile.js';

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

describe('loadAssetIndex standalone branch', () => {
  it('uses the inlined manifest without fetching', async () => {
    const { loadAssetIndex } = await import('../src/assetIndex.js');
    globalThis.__STANDALONE_ASSETS__ = {
      fence: { data: 'data:application/octet-stream;base64,AAA', scale: 2.5 },
      roadStraight: {
        data: 'data:application/octet-stream;base64,BBB',
        scale: 12,
        referenceSizeMeters: 12,
      },
    };
    const assets = await loadAssetIndex();
    expect(assets.resolve('fence')).toEqual({
      path: 'data:application/octet-stream;base64,AAA',
      scale: 2.5,
    });
    expect(assets.resolve('roadStraight').referenceSizeMeters).toBe(12);
    expect(() => assets.resolve('nope')).toThrow(/Unknown asset/);
    delete globalThis.__STANDALONE_ASSETS__;
  });
});
