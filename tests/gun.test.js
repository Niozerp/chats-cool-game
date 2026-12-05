import { describe, it, expect } from 'vitest';
import { fakeWindow } from './helpers.js';
import { createInputState, keyboardBackend } from '../src/input.js';
import {
  createGunState,
  stepGun,
  tryFire,
  stepProjectiles,
  detectHits,
  AMMO_MAX,
  COOLDOWN,
  RELOAD_TIME,
  PROJECTILE_SPEED,
} from '../src/gun.js';

describe('keyboard fire input', () => {
  it('Space sets the fire flag', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'Space' });
    expect(state.fire).toBe(true);
  });

  it('KeyF sets the fire flag', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'KeyF' });
    expect(state.fire).toBe(true);
  });

  it('releasing fire keys clears the flag', () => {
    const state = createInputState();
    const win = fakeWindow();
    keyboardBackend(state, win);
    win.fire('keydown', { code: 'Space' });
    win.fire('keyup', { code: 'Space' });
    expect(state.fire).toBe(false);
  });

  it('fire starts false', () => {
    expect(createInputState().fire).toBe(false);
  });
});

describe('gun state', () => {
  it('starts full and ready', () => {
    const gun = createGunState();
    expect(gun.ammo).toBe(AMMO_MAX);
    expect(gun.cooldown).toBe(0);
    expect(gun.reloadTimer).toBe(0);
  });

  it('stepGun ticks the cooldown down', () => {
    const gun = createGunState();
    gun.cooldown = COOLDOWN;
    stepGun(gun, COOLDOWN);
    expect(gun.cooldown).toBe(0);
  });

  it('stepGun refills ammo when the reload timer finishes', () => {
    const gun = createGunState();
    gun.ammo = 0;
    gun.reloadTimer = RELOAD_TIME;
    stepGun(gun, RELOAD_TIME);
    expect(gun.reloadTimer).toBe(0);
    expect(gun.ammo).toBe(AMMO_MAX);
  });
});

describe('tryFire', () => {
  it('spends ammo and returns a projectile along the direction', () => {
    const gun = createGunState();
    const shot = tryFire(gun, 0, 0, 0, 1); // origin 0,0 facing +z
    expect(shot).not.toBeNull();
    expect(gun.ammo).toBe(AMMO_MAX - 1);
    expect(shot.x).toBe(0);
    expect(shot.z).toBe(0);
    expect(shot.dx).toBe(0);
    expect(shot.dz).toBe(1);
  });

  it('normalizes a non-unit direction', () => {
    const gun = createGunState();
    const shot = tryFire(gun, 0, 0, 3, 4);
    expect(shot.dx).toBeCloseTo(0.6);
    expect(shot.dz).toBeCloseTo(0.8);
  });

  it('respects the cooldown', () => {
    const gun = createGunState();
    expect(tryFire(gun, 0, 0, 0, 1)).not.toBeNull();
    expect(tryFire(gun, 0, 0, 0, 1)).toBeNull();
  });

  it('fires again once the cooldown elapses', () => {
    const gun = createGunState();
    tryFire(gun, 0, 0, 0, 1);
    stepGun(gun, COOLDOWN);
    expect(tryFire(gun, 0, 0, 0, 1)).not.toBeNull();
  });

  it('is dry at zero ammo and starts the reload', () => {
    const gun = createGunState();
    gun.ammo = 0;
    expect(tryFire(gun, 0, 0, 0, 1)).toBeNull();
    expect(gun.reloadTimer).toBe(RELOAD_TIME);
  });

  it('cannot fire mid-reload', () => {
    const gun = createGunState();
    gun.ammo = 0;
    gun.reloadTimer = RELOAD_TIME;
    stepGun(gun, RELOAD_TIME / 2);
    gun.ammo = 1; // player shouldn't be able to cheat the reload
    expect(tryFire(gun, 0, 0, 0, 1)).toBeNull();
  });

  it('a zero-length facing fires straight ahead instead of NaN', () => {
    const gun = createGunState();
    const shot = tryFire(gun, 0, 0, 0, 0);
    expect(shot.dx).toBe(0);
    expect(shot.dz).toBe(1);
    expect(Number.isNaN(shot.dx)).toBe(false);
  });
});

describe('projectiles', () => {
  it('moves along its direction at projectile speed', () => {
    const shots = [{ x: 0, z: 0, dx: 0, dz: 1, ttl: 2 }];
    stepProjectiles(shots, 0.1);
    expect(shots[0].z).toBeCloseTo(PROJECTILE_SPEED * 0.1);
    expect(shots[0].x).toBeCloseTo(0);
  });

  it('dies when its ttl runs out', () => {
    const shots = [{ x: 0, z: 0, dx: 0, dz: 1, ttl: 0.5 }];
    const alive = stepProjectiles(shots, 1);
    expect(alive.length).toBe(0);
  });

  it('survives within its ttl', () => {
    const shots = [{ x: 0, z: 0, dx: 1, dz: 0, ttl: 1 }];
    const alive = stepProjectiles(shots, 0.5);
    expect(alive.length).toBe(1);
  });
});

describe('detectHits', () => {
  const target = { x: 0, z: 10 };

  it('reports a hit when a projectile passes within radius', () => {
    const shots = [{ x: 0, z: 9.5, dx: 0, dz: 1, ttl: 2 }];
    const { hits } = detectHits(shots, [target]);
    expect(hits).toEqual([target]);
  });

  it('misses when the projectile is outside radius', () => {
    const shots = [{ x: 5, z: 9.5, dx: 0, dz: 1, ttl: 2 }];
    const { hits } = detectHits(shots, [target]);
    expect(hits).toEqual([]);
  });

  it('removes spent projectiles from the survivors', () => {
    const hit = { x: 0, z: 9.5, dx: 0, dz: 1, ttl: 2 };
    const miss = { x: 5, z: 9.5, dx: 0, dz: 1, ttl: 2 };
    const { remaining } = detectHits([hit, miss], [target]);
    expect(remaining).toEqual([miss]);
  });

  it('picks the closest target when two overlap', () => {
    const near = { x: 0, z: 8 };
    const far = { x: 0, z: 20 };
    const shots = [{ x: 0, z: 8.5, dx: 0, dz: 1, ttl: 2 }];
    const { hits } = detectHits(shots, [far, near]);
    expect(hits).toEqual([near]);
  });

  it('a target hit once does not hit twice from one projectile', () => {
    const shots = [{ x: 0, z: 9.5, dx: 0, dz: 1, ttl: 2 }];
    const { hits } = detectHits(shots, [target, { x: 0, z: 10.5 }]);
    expect(hits.length).toBe(1);
  });
});
