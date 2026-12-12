import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createAssetIndex, loadAssetIndex, resolveAssetUrl } from '../src/assets/assetIndex.js';

describe('createAssetIndex', () => {
  const manifest = {
    'city-kit-suburban': [
      { name: 'building-type-a', path: 'assets/city-kit-suburban/building-type-a.a1b2c3d4.glb', hash: 'a1b2c3d4', scale: 3.5 },
      { name: 'tree-large', path: 'assets/city-kit-suburban/tree-large.11223344.glb', hash: '11223344', scale: 3.5 },
    ],
    'blocky-characters': [
      { name: 'character-a', path: 'assets/blocky-characters/character-a.deadbeef.glb', hash: 'deadbeef', scale: 0.2 },
    ],
  };

  it('resolves a logical name to its loadable path, scale, and optional hash', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('building-type-a')).toEqual({
      path: 'assets/city-kit-suburban/building-type-a.a1b2c3d4.glb',
      hash: 'a1b2c3d4',
      scale: 3.5,
    });
  });

  it('resolves across kits by name', () => {
    const index = createAssetIndex(manifest);
    expect(index.resolve('character-a').path).toBe('assets/blocky-characters/character-a.deadbeef.glb');
    expect(index.resolve('character-a').scale).toBe(0.2);
  });

  it('defaults scale to 1 for entries without one', () => {
    const index = createAssetIndex({
      k: [{ name: 'plain', path: 'assets/k/plain.glb' }],
    });
    expect(index.resolve('plain')).toEqual({ path: 'assets/k/plain.glb', scale: 1 });
  });

  it('throws on an unknown logical name', () => {
    const index = createAssetIndex(manifest);
    expect(() => index.resolve('nope')).toThrow(/Unknown asset/);
  });
});

describe('resolveAssetUrl', () => {
  it('joins base paths cleanly without double slashes', () => {
    expect(resolveAssetUrl('assets/toy-car-kit/vehicle-suv.abc12345.glb', '/chats-cool-game/')).toBe(
      '/chats-cool-game/assets/toy-car-kit/vehicle-suv.abc12345.glb'
    );
    expect(resolveAssetUrl('/assets/toy-car-kit/vehicle-suv.glb', '/chats-cool-game')).toBe(
      '/chats-cool-game/assets/toy-car-kit/vehicle-suv.glb'
    );
    expect(resolveAssetUrl('assets/toy-car-kit/vehicle-suv.glb', '/')).toBe(
      '/assets/toy-car-kit/vehicle-suv.glb'
    );
    expect(resolveAssetUrl('assets/toy-car-kit/vehicle-suv.glb', '')).toBe(
      'assets/toy-car-kit/vehicle-suv.glb'
    );
  });

  it('leaves absolute http(s) and data URLs unchanged', () => {
    expect(resolveAssetUrl('https://cdn.example.com/model.glb', '/chats-cool-game/')).toBe(
      'https://cdn.example.com/model.glb'
    );
    expect(resolveAssetUrl('data:application/octet-stream;base64,AAA', '/chats-cool-game/')).toBe(
      'data:application/octet-stream;base64,AAA'
    );
  });
});

describe('loadAssetIndex', () => {
  it('fetches assets/asset-index.json relative to the configured baseUrl', async () => {
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          'toy-car-kit': [
            { name: 'vehicle-suv', path: 'assets/toy-car-kit/vehicle-suv.12345678.glb', hash: '12345678', scale: 2 },
          ],
        }),
      };
    };
    const index = await loadAssetIndex({ baseUrl: '/chats-cool-game/', fetchImpl });
    expect(requested).toEqual(['/chats-cool-game/assets/asset-index.json']);
    expect(index.resolve('vehicle-suv')).toEqual({
      path: 'assets/toy-car-kit/vehicle-suv.12345678.glb',
      hash: '12345678',
      scale: 2,
    });
  });

  it('throws a clear error when asset-index.json returns a non-OK status', async () => {
    const fetchImpl = async () => ({ ok: false, status: 404, json: async () => ({}) });
    await expect(loadAssetIndex({ baseUrl: '/chats-cool-game/', fetchImpl })).rejects.toThrow(/404/);
  });
});

// The manifest is generated (scripts/generate-asset-index.mjs, wired as
// prebuild). Contract: every entry carries a numeric per-kit scale and
// an 8-char content hash so production builds can content-hash filenames.
describe('generated assets-src/asset-index.json', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../assets-src/asset-index.json', import.meta.url), 'utf8')
  );

  it('carries a positive numeric scale and 8-char hex content hash on every entry of every kit', () => {
    const kits = Object.keys(manifest);
    expect(kits.length).toBeGreaterThan(0);
    for (const kit of kits) {
      expect(manifest[kit].length).toBeGreaterThan(0);
      for (const entry of manifest[kit]) {
        expect(entry.path, `${kit}/${entry.name} path`).toMatch(new RegExp(`^assets/${kit}/`));
        expect(typeof entry.scale, `${kit}/${entry.name} scale`).toBe('number');
        expect(entry.scale, `${kit}/${entry.name} scale`).toBeGreaterThan(0);
        expect(entry.hash, `${kit}/${entry.name} hash`).toMatch(/^[0-9a-f]{8}$/);
      }
    }
  });
});
