import { describe, it, expect } from 'vitest';
import { createPlayerOnSphere, stepPlayerOnSphere, WALK_SPEED } from '../src/game/player.js';
import { createCarOnSphere, stepCarOnSphere, nearCarOnSphere, ENTER_RADIUS, MAX_SPEED } from '../src/game/carModel.js';
import { createSmoothPlanet, createPlanet, planetDebugLine } from '../src/game/planet.js';
import { isOnRoad, TOWN_COUNT } from '../src/game/planetGenerator.js';
import { sampleTerrainHeight, updateChunkRing } from '../src/game/terrain.js';
import { resolveGunAimOnSphere } from '../src/input/aim.js';
import { createGunState, tryFireOnSphere, stepProjectilesOnSphere, detectHitsOnSphere } from '../src/game/gun.js';
import { reticlePointOnSphere, rayTargetHitOnSphere, RETICLE_DISTANCE } from '../src/ui/reticle.js';
import { PLANET_RADIUS, greatCircleDistance, moveOnSphere, surfacePoint } from '../src/game/sphere.js';

const len = (v) => Math.hypot(v.x, v.y, v.z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('On-foot player on the sphere', () => {
  it('walks on the sphere surface in the local ground frame relative to viewForward', () => {
    const start = { x: 0, y: 1, z: 0 };
    const p = createPlayerOnSphere(start, { x: 0, y: 0, z: 1 });
    stepPlayerOnSphere(p, { moveX: 0, moveZ: 1 }, 1, { x: 0, y: 0, z: 1 });
    expect(len(p.pos)).toBeCloseTo(1, 9);
    expect(dot(p.pos, p.forward)).toBeCloseTo(0, 9);
    expect(greatCircleDistance(start, p.pos)).toBeCloseTo(WALK_SPEED, 4);
    expect(p.pos.z).toBeGreaterThan(0);
  });

  it('strafing right (moveX=+1) moves toward screen-right (-x at north pole facing +z)', () => {
    const p = createPlayerOnSphere({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    stepPlayerOnSphere(p, { moveX: 1, moveZ: 0 }, 1, { x: 0, y: 0, z: 1 });
    expect(p.pos.x).toBeLessThan(0);
    expect(greatCircleDistance({ x: 0, y: 1, z: 0 }, p.pos)).toBeCloseTo(WALK_SPEED, 4);
  });
});

describe('createSmoothPlanet and planetDebugLine', () => {
  it('spawns player, Car, and targets on the sphere surface', () => {
    const planet = createSmoothPlanet();
    expect(planet.radius).toBe(PLANET_RADIUS);
    expect(len(planet.playerSpawn.pos)).toBeCloseTo(1, 9);
    expect(len(planet.carSpawn.pos)).toBeCloseTo(1, 9);
    const walk = greatCircleDistance(planet.playerSpawn.pos, planet.carSpawn.pos);
    expect(walk).toBeGreaterThan(ENTER_RADIUS);
    expect(walk).toBeLessThan(10);
    const p = createPlayerOnSphere(planet.playerSpawn.pos, planet.playerSpawn.forward);
    const c = createCarOnSphere(planet.carSpawn.pos, planet.carSpawn.forward);
    expect(nearCarOnSphere(p, c)).toBe(false);
    expect(planet.targets.length).toBeGreaterThanOrEqual(3);
    for (const t of planet.targets) {
      expect(len(t.pos)).toBeCloseTo(1, 9);
      expect(greatCircleDistance(planet.playerSpawn.pos, t.pos)).toBeGreaterThan(5);
    }
  });

  it('formats On foot and Driving debug lines without negative zero', () => {
    expect(planetDebugLine({ driving: false, distFromStart: 12.34 })).toBe('On foot · 12.3 m from start');
    expect(planetDebugLine({ driving: true, distFromStart: 120.56, speed: 18.44 })).toBe(
      'Driving · 120.6 m from start · 18.4 m/s',
    );
    expect(planetDebugLine({ driving: true, distFromStart: -0.001, speed: -0.001 })).toBe(
      'Driving · 0.0 m from start · 0.0 m/s',
    );
  });
});

describe('Gun, aim, and reticle on the sphere', () => {
  it('resolves cursor aim, 360 touch aim, and nearest target on the sphere', () => {
    const body = { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 } };
    const viewFwd = { x: 0, y: 0, z: 1 };
    const rightTarget = { pos: moveOnSphere(body.pos, { x: -10, y: 0, z: 0 }) };

    const cursorPt = surfacePoint(rightTarget.pos, PLANET_RADIUS);
    const cursorAim = resolveGunAimOnSphere(
      { aimPoint: cursorPt, aimYaw: null, aimActive: true, fire: true },
      body,
      body.pos,
      [],
      viewFwd,
    );
    expect(cursorAim.source).toBe('cursor');
    expect(cursorAim.turretYawOffset).toBeCloseTo(-Math.PI / 2, 4);

    const stickAim = resolveGunAimOnSphere(
      { aimPoint: null, aimYaw: Math.PI, aimActive: true, fire: true },
      body,
      body.pos,
      [],
      viewFwd,
    );
    expect(stickAim.source).toBe('stick');
    expect(Math.abs(stickAim.turretYawOffset)).toBeCloseTo(Math.PI, 4);

    const nearestAim = resolveGunAimOnSphere(
      { aimPoint: null, aimYaw: null, aimActive: false, fire: false },
      body,
      body.pos,
      [rightTarget],
      viewFwd,
    );
    expect(nearestAim.source).toBe('nearest');
    expect(nearestAim.fire).toBe(true);
    expect(nearestAim.turretYawOffset).toBeCloseTo(-Math.PI / 2, 4);
  });

  it('steps projectiles along great circles and detects hits on the sphere', () => {
    const gun = createGunState();
    const origin = { x: 0, y: 1, z: 0 };
    const dir = { x: 0, y: 0, z: 1 };
    const target = { pos: moveOnSphere(origin, { x: 0, y: 0, z: 35 }) };
    const shot = tryFireOnSphere(gun, origin, dir);
    expect(shot).not.toBeNull();
    const shots = [shot];
    for (let i = 0; i < 30; i++) stepProjectilesOnSphere(shots, 1 / 60);
    const { hits, remaining } = detectHitsOnSphere(shots, [target]);
    expect(hits).toEqual([target]);
    expect(remaining).toHaveLength(0);
  });

  it('projects reticlePointOnSphere and checks rayTargetHitOnSphere', () => {
    const origin = { x: 0, y: 1, z: 0 };
    const dir = { x: 0, y: 0, z: 1 };
    const pt = reticlePointOnSphere(origin, dir);
    expect(greatCircleDistance(origin, pt)).toBeCloseTo(RETICLE_DISTANCE, 4);
    const onRay = { pos: moveOnSphere(origin, { x: 0, y: 0, z: 10 }) };
    const offRay = { pos: moveOnSphere(origin, { x: 5, y: 0, z: 10 }) };
    expect(rayTargetHitOnSphere(origin, dir, [onRay])).toBe(true);
    expect(rayTargetHitOnSphere(origin, dir, [offRay])).toBe(false);
  });
});

describe('Seeded hilly Planet (ticket #43)', () => {
  it('creates a deterministic hilly Planet from a Seed and lets the Car lap over hills without getting stuck', () => {
    const p1 = createPlanet({ seed: 101 });
    const p2 = createPlanet({ seed: 101 });
    const p3 = createPlanet({ seed: 202 });
    expect(p1.seed).toBe(101);
    expect(sampleTerrainHeight(p1.terrain, p1.startPos)).toBe(sampleTerrainHeight(p2.terrain, p2.startPos));
    expect(sampleTerrainHeight(p1.terrain, p1.startPos)).not.toBe(sampleTerrainHeight(p3.terrain, p3.startPos));

    // Drive a full circumference over hills: Car keeps moving at speed and returns to start.
    const car = createCarOnSphere(p1.carSpawn.pos, p1.carSpawn.forward);
    const start = { ...car.pos };
    let activeChunks = new Set();
    let minH = Infinity;
    let maxH = -Infinity;
    let maxDist = 0;
    const dt = 1 / 60;
    const ticks = Math.round(((2 * Math.PI * PLANET_RADIUS) / MAX_SPEED) * 60) + 300;
    let returnedNearStart = false;
    let minCruiseSpeed = Infinity;
    for (let i = 0; i < ticks; i++) {
      stepCarOnSphere(car, { throttle: 1, steer: 0 }, dt, undefined, PLANET_RADIUS, p1.terrain);
      if (i > 240 && car.vf < minCruiseSpeed) minCruiseSpeed = car.vf;
      if (i % 60 === 0) {
        const h = sampleTerrainHeight(p1.terrain, car.pos);
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        activeChunks = updateChunkRing(activeChunks, car.pos).active;
        expect(activeChunks.size).toBeGreaterThan(10);
        expect(activeChunks.size).toBeLessThan(80);
      }
      const d = greatCircleDistance(start, car.pos, PLANET_RADIUS);
      if (d > maxDist) maxDist = d;
      if (maxDist > 2000 && d < 30) {
        returnedNearStart = true;
        break;
      }
    }
    expect(maxH - minH).toBeGreaterThan(15);
    // Gentle hills never stall the Car: cruise speed stays well above half top speed.
    expect(minCruiseSpeed).toBeGreaterThan(MAX_SPEED * 0.5);
    expect(returnedNearStart).toBe(true);
  });

  it('attaches generated Towns, Roads, Found Cars, and flat pads to createPlanet (ticket #45)', () => {
    const p1 = createPlanet({ seed: 4545 });
    const p2 = createPlanet({ seed: 4545 });
    expect(p1.layout).toEqual(p2.layout);
    expect(p1.layout.towns).toHaveLength(TOWN_COUNT);
    expect(p1.layout.roads.length).toBeGreaterThanOrEqual(TOWN_COUNT);
    expect(p1.layout.foundCars.length).toBeGreaterThan(TOWN_COUNT);
    expect(isOnRoad(p1.layout, p1.carSpawn.pos)).toBe(true);
    // Town 0 pad is flattened on the planet terrain.
    const t0 = p1.layout.towns[0];
    expect(sampleTerrainHeight(p1.terrain, p1.carSpawn.pos)).toBeCloseTo(t0.padHeight, 5);
    expect(planetDebugLine({ driving: true, distFromStart: 12, speed: 14, onRoad: false })).toBe(
      'Driving · 12.0 m from start · 14.0 m/s · Off-road',
    );
    expect(planetDebugLine({ driving: true, distFromStart: 12, speed: 20, onRoad: true })).toBe(
      'Driving · 12.0 m from start · 20.0 m/s · Road',
    );
  });
});
