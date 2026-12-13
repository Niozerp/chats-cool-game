import { describe, it, expect } from 'vitest';
import {
  PLANET_RADIUS,
  PLANET_CIRCUMFERENCE,
  normalize,
  surfacePoint,
  localFrame,
  rotateInTangentPlane,
  moveOnSphere,
  advanceOnSphere,
  greatCircleDistance,
  tangentDirection,
  signedTangentAngle,
  horizonDistance,
  intersectSphereRay,
} from '../src/game/sphere.js';

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.hypot(a.x, a.y, a.z);
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

describe('sphere constants and surfacePoint', () => {
  it('defines a 1,500 m Planet radius and matching circumference', () => {
    expect(PLANET_RADIUS).toBe(1500);
    expect(PLANET_CIRCUMFERENCE).toBeCloseTo(2 * Math.PI * 1500, 6);
  });

  it('places a unit direction at radius + altitude from the Planet center', () => {
    const p = surfacePoint({ x: 0, y: 1, z: 0 });
    expect(p).toEqual({ x: 0, y: 1500, z: 0 });

    const raised = surfacePoint({ x: 0, y: 0, z: -2 }, 1500, 5);
    expect(raised.x).toBeCloseTo(0, 10);
    expect(raised.y).toBeCloseTo(0, 10);
    expect(raised.z).toBeCloseTo(-1505, 10);
  });
});

describe('localFrame orthonormality', () => {
  const samplePositions = [
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -1, z: 0 },
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
    normalize({ x: 1, y: 1, z: 1 }),
    normalize({ x: -3, y: 2, z: -5 }),
    normalize({ x: 0.001, y: 0.9999, z: -0.002 }),
    normalize({ x: 0.7, y: -0.2, z: 0.68 }),
  ];

  it('produces an orthonormal right-handed ground frame at many positions', () => {
    for (const pos of samplePositions) {
      const { up, forward, right } = localFrame(pos);
      expect(len(up)).toBeCloseTo(1, 10);
      expect(len(forward)).toBeCloseTo(1, 10);
      expect(len(right)).toBeCloseTo(1, 10);
      expect(dot(up, forward)).toBeCloseTo(0, 10);
      expect(dot(up, right)).toBeCloseTo(0, 10);
      expect(dot(forward, right)).toBeCloseTo(0, 10);
      // right = forward x up (screen-right when looking along forward with head at up)
      const fxu = cross(forward, up);
      expect(dot(fxu, right)).toBeCloseTo(1, 10);
    }
  });

  it('matches the flat-plain convention at the north pole (up=+y, forward=+z, right=-x)', () => {
    const { up, forward, right } = localFrame({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    expect(up).toEqual({ x: 0, y: 1, z: 0 });
    expect(forward).toEqual({ x: 0, y: 0, z: 1 });
    expect(right.x).toBeCloseTo(-1, 10);
    expect(right.y).toBeCloseTo(0, 10);
    expect(right.z).toBeCloseTo(0, 10);
  });

  it('projects a non-tangent reference forward cleanly and falls back if collinear with up', () => {
    const f1 = localFrame({ x: 0, y: 1, z: 0 }, { x: 1, y: 5, z: 0 });
    expect(f1.forward.x).toBeCloseTo(1, 10);
    expect(f1.forward.y).toBeCloseTo(0, 10);

    const f2 = localFrame({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 });
    expect(len(f2.forward)).toBeCloseTo(1, 10);
    expect(dot(f2.up, f2.forward)).toBeCloseTo(0, 10);
  });
});

describe('greatCircleDistance', () => {
  it('returns 0 for identical points, quarter circumference for orthogonal, half for antipodal', () => {
    const north = { x: 0, y: 1, z: 0 };
    const south = { x: 0, y: -1, z: 0 };
    const eq = { x: 1, y: 0, z: 0 };

    expect(greatCircleDistance(north, north)).toBeCloseTo(0, 10);
    expect(greatCircleDistance(north, eq)).toBeCloseTo((Math.PI / 2) * PLANET_RADIUS, 6);
    expect(greatCircleDistance(north, south)).toBeCloseTo(Math.PI * PLANET_RADIUS, 6);
  });

  it('is accurate at small meter-scale distances', () => {
    const start = { x: 0, y: 1, z: 0 };
    const moved = moveOnSphere(start, { x: 0, y: 0, z: 7.5 });
    expect(greatCircleDistance(start, moved)).toBeCloseTo(7.5, 6);
  });
});

describe('movement along the surface and full circumference laps', () => {
  it('traveling one circumference in a single step returns to the start', () => {
    const start = { x: 0, y: 1, z: 0 };
    const end = moveOnSphere(start, { x: 0, y: 0, z: PLANET_CIRCUMFERENCE });
    expect(greatCircleDistance(start, end)).toBeLessThan(1e-6);
  });

  it('traveling one circumference in small steps over the poles and diagonally returns to the start with preserved forward', () => {
    const cases = [
      { pos: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 } },
      { pos: { x: 1, y: 0, z: 0 }, forward: { x: 0, y: 1, z: 0 } },
      { pos: normalize({ x: 1, y: 2, z: -3 }), forward: localFrame(normalize({ x: 1, y: 2, z: -3 })).forward },
    ];
    const steps = 1000;
    const stepDist = PLANET_CIRCUMFERENCE / steps;
    for (const c of cases) {
      let pos = c.pos;
      let forward = c.forward;
      for (let i = 0; i < steps; i++) {
        const next = advanceOnSphere(
          pos,
          { x: forward.x * stepDist, y: forward.y * stepDist, z: forward.z * stepDist },
          [forward],
        );
        pos = next.pos;
        forward = next.vectors[0];
      }
      expect(greatCircleDistance(c.pos, pos)).toBeLessThan(1e-4);
      expect(dot(c.forward, forward)).toBeCloseTo(1, 6);
      expect(len(pos)).toBeCloseTo(1, 10);
      expect(dot(pos, forward)).toBeCloseTo(0, 10);
    }
  });
});

describe('tangent rotation, direction, and signed angle', () => {
  it('rotates a tangent vector around up: negative turns right, positive turns left', () => {
    const up = { x: 0, y: 1, z: 0 };
    const fwd = { x: 0, y: 0, z: 1 };
    const right = rotateInTangentPlane(fwd, up, -Math.PI / 2);
    expect(right.x).toBeCloseTo(-1, 10);
    expect(right.y).toBeCloseTo(0, 10);
    expect(right.z).toBeCloseTo(0, 10);
    expect(signedTangentAngle(fwd, right, up)).toBeCloseTo(-Math.PI / 2, 10);
  });

  it('computes tangentDirection along the shortest great circle', () => {
    const start = { x: 0, y: 1, z: 0 };
    const target = moveOnSphere(start, { x: -10, y: 0, z: 10 });
    const dir = tangentDirection(start, target);
    expect(dir.x).toBeCloseTo(-Math.SQRT1_2, 6);
    expect(dir.y).toBeCloseTo(0, 10);
    expect(dir.z).toBeCloseTo(Math.SQRT1_2, 6);
  });
});

describe('horizonDistance and intersectSphereRay', () => {
  it('computes geometric horizon distance sqrt(2Rh + h^2)', () => {
    expect(horizonDistance(8, 1500)).toBeCloseTo(Math.sqrt(2 * 1500 * 8 + 64), 6);
    expect(horizonDistance(0, 1500)).toBe(0);
  });

  it('intersects a downward ray with the sphere surface and returns null on miss', () => {
    const hit = intersectSphereRay({ x: 0, y: 1510, z: 0 }, { x: 0, y: -1, z: 0 }, 1500);
    expect(hit).not.toBeNull();
    expect(hit.x).toBeCloseTo(0, 8);
    expect(hit.y).toBeCloseTo(1500, 8);
    expect(hit.z).toBeCloseTo(0, 8);

    const miss = intersectSphereRay({ x: 0, y: 1510, z: 0 }, { x: 0, y: 1, z: 0 }, 1500);
    expect(miss).toBeNull();
  });
});
