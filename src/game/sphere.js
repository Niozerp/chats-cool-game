// Logic layer: spherical Planet math (ADR-0004, ticket #42). Pure, zero
// three.js dependencies. Positions are unit directions from the Planet center
// multiplied by PLANET_RADIUS; movement along the surface parallel-transports
// tangent vectors along the exact great-circle rotation so laps have no seam,
// pole singularity, or flip.

/** Radius of the spherical Planet, in meters (ADR-0004). */
export const PLANET_RADIUS = 1500;
/** Full great-circle circumference of the Planet, in meters. */
export const PLANET_CIRCUMFERENCE = 2 * Math.PI * PLANET_RADIUS;

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Return a unit-length copy of vector `v`.
 * @param {{ x: number, y: number, z: number }} v
 * @returns {{ x: number, y: number, z: number }}
 */
export function normalize(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len === 0) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * 3D world-space point on (or above) the Planet surface.
 * @param {{ x: number, y: number, z: number }} pos unit direction from center
 * @param {number} [radius]
 * @param {number} [altitude] meters above the surface
 * @returns {{ x: number, y: number, z: number }}
 */
export function surfacePoint(pos, radius = PLANET_RADIUS, altitude = 0) {
  const u = normalize(pos);
  const r = radius + altitude;
  return { x: u.x * r, y: u.y * r, z: u.z * r };
}

/**
 * Project a vector onto the tangent plane perpendicular to unit `up` and
 * normalize it, or return null if its tangent projection length is <= `minLen`.
 */
export function projectTangent(vec, up, minLen = 1e-9) {
  const d = dot(vec, up);
  const tx = vec.x - up.x * d;
  const ty = vec.y - up.y * d;
  const tz = vec.z - up.z * d;
  const len = Math.hypot(tx, ty, tz);
  if (len <= minLen) return null;
  return { x: tx / len, y: ty / len, z: tz / len };
}

/**
 * Orthonormal local ground frame at `pos` on the Planet.
 * - `up`: outward surface normal (unit)
 * - `forward`: unit tangent aligned with `refForward` (or a deterministic fallback)
 * - `right`: `forward x up`, screen-right when looking along `forward` with head at `up`
 * @param {{ x: number, y: number, z: number }} pos
 * @param {{ x: number, y: number, z: number } | null} [refForward]
 * @returns {{
 *   up: { x: number, y: number, z: number },
 *   forward: { x: number, y: number, z: number },
 *   right: { x: number, y: number, z: number },
 * }}
 */
export function localFrame(pos, refForward = null) {
  const up = normalize(pos);
  let forward = refForward ? projectTangent(refForward, up) : null;
  if (!forward) {
    const fallback = Math.abs(up.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    forward = projectTangent(fallback, up);
  }
  const right = normalize(cross(forward, up));
  return { up, forward, right };
}

/**
 * Rotate a tangent vector `vec` around unit `up` by `angle` radians.
 * Positive turns counter-clockwise (left from above); negative turns right,
 * matching the flat-plain heading convention.
 * @param {{ x: number, y: number, z: number }} vec
 * @param {{ x: number, y: number, z: number }} up
 * @param {number} angle radians
 * @returns {{ x: number, y: number, z: number }}
 */
export function rotateInTangentPlane(vec, up, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kxv = cross(up, vec);
  const rx = vec.x * c + kxv.x * s;
  const ry = vec.y * c + kxv.y * s;
  const rz = vec.z * c + kxv.z * s;
  // Re-orthogonalize against `up` to prevent numerical drift.
  const d = rx * up.x + ry * up.y + rz * up.z;
  return { x: rx - up.x * d, y: ry - up.y * d, z: rz - up.z * d };
}

/**
 * Advance `pos` along the sphere by a tangent `displacement` (in meters) and
 * parallel-transport any tangent `vectors` along the exact same great-circle
 * rotation. Unit vectors stay unit-length and tangent to the new `pos`.
 * @param {{ x: number, y: number, z: number }} pos unit direction
 * @param {{ x: number, y: number, z: number }} displacement meters in tangent plane
 * @param {{ x: number, y: number, z: number }[]} [vectors]
 * @param {number} [radius]
 * @returns {{ pos: { x: number, y: number, z: number }, vectors: { x: number, y: number, z: number }[] }}
 */
export function advanceOnSphere(pos, displacement, vectors = [], radius = PLANET_RADIUS) {
  const u = normalize(pos);
  const dDotU = dot(displacement, u);
  const tx = displacement.x - u.x * dDotU;
  const ty = displacement.y - u.y * dDotU;
  const tz = displacement.z - u.z * dDotU;
  const arc = Math.hypot(tx, ty, tz);
  if (arc < 1e-12) {
    return {
      pos: u,
      vectors: vectors.map((v) => ({ x: v.x, y: v.y, z: v.z })),
    };
  }
  const t = { x: tx / arc, y: ty / arc, z: tz / arc };
  const theta = arc / radius;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const nextPos = normalize({
    x: u.x * c + t.x * s,
    y: u.y * c + t.y * s,
    z: u.z * c + t.z * s,
  });
  const dtx = -u.x * s + t.x * (c - 1);
  const dty = -u.y * s + t.y * (c - 1);
  const dtz = -u.z * s + t.z * (c - 1);

  const transported = vectors.map((v) => {
    const origLen = Math.hypot(v.x, v.y, v.z);
    const proj = dot(v, t);
    const wx = v.x + dtx * proj;
    const wy = v.y + dty * proj;
    const wz = v.z + dtz * proj;
    const nDot = wx * nextPos.x + wy * nextPos.y + wz * nextPos.z;
    const ox = wx - nextPos.x * nDot;
    const oy = wy - nextPos.y * nDot;
    const oz = wz - nextPos.z * nDot;
    const outLen = Math.hypot(ox, oy, oz);
    if (outLen < 1e-12 || origLen < 1e-12) return { x: 0, y: 0, z: 0 };
    const scale = origLen / outLen;
    return { x: ox * scale, y: oy * scale, z: oz * scale };
  });

  return { pos: nextPos, vectors: transported };
}

/**
 * Move a unit position `pos` along the sphere by a tangent `displacement` (in meters).
 * @param {{ x: number, y: number, z: number }} pos
 * @param {{ x: number, y: number, z: number }} displacement
 * @param {number} [radius]
 * @returns {{ x: number, y: number, z: number }}
 */
export function moveOnSphere(pos, displacement, radius = PLANET_RADIUS) {
  return advanceOnSphere(pos, displacement, [], radius).pos;
}

/**
 * Great-circle surface distance between two unit positions on the Planet, in meters.
 * Uses atan2(|a x b|, a . b) for full precision at both tiny and antipodal separations.
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {number} [radius]
 * @returns {number}
 */
export function greatCircleDistance(a, b, radius = PLANET_RADIUS) {
  const ua = normalize(a);
  const ub = normalize(b);
  const c = cross(ua, ub);
  return Math.atan2(Math.hypot(c.x, c.y, c.z), dot(ua, ub)) * radius;
}

/**
 * Shortest great-circle surface distance in meters from unit `pos` to the
 * great-circle segment between `startPos` and `endPos`.
 */
export function distanceToGreatCircleSegment(pos, startPos, endPos, radius = PLANET_RADIUS) {
  const u = normalize(pos);
  const a = normalize(startPos);
  const b = normalize(endPos);
  const nRaw = cross(a, b);
  const nLen = Math.hypot(nRaw.x, nRaw.y, nRaw.z);
  if (nLen < 1e-9) return greatCircleDistance(u, a, radius);
  const n = { x: nRaw.x / nLen, y: nRaw.y / nLen, z: nRaw.z / nLen };
  const tA = cross(n, a);
  const tB = cross(b, n);
  if (dot(u, tA) >= 0 && dot(u, tB) >= 0) {
    return Math.asin(Math.min(1, Math.abs(dot(u, n)))) * radius;
  }
  return Math.min(greatCircleDistance(u, a, radius), greatCircleDistance(u, b, radius));
}

/**
 * Fast squared-chord broadphase distance check between two unit positions on a
 * sphere of `radius`. Conservative for small arcs (`chord <= arc`).
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {number} distMeters
 * @param {number} [radius]
 * @returns {boolean}
 */
export function withinChordDistance(a, b, distMeters, radius = PLANET_RADIUS) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  const maxChord = distMeters / radius;
  return dx * dx + dy * dy + dz * dz <= maxChord * maxChord;
}

/**
 * Unit tangent direction at `from` pointing along the shortest great circle toward `to`.
 * Returns null when `from` and `to` are coincident or antipodal.
 * @param {{ x: number, y: number, z: number }} from
 * @param {{ x: number, y: number, z: number }} to
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function tangentDirection(from, to) {
  const uFrom = normalize(from);
  const uTo = normalize(to);
  return projectTangent(uTo, uFrom);
}

/**
 * Signed angle in [-PI, PI] from tangent vector `fromVec` to `toVec` around unit `up`.
 * Positive is counter-clockwise (left) when viewed from above `up`.
 * @param {{ x: number, y: number, z: number }} fromVec
 * @param {{ x: number, y: number, z: number }} toVec
 * @param {{ x: number, y: number, z: number }} up
 * @returns {number}
 */
export function signedTangentAngle(fromVec, toVec, up) {
  const a = projectTangent(fromVec, up);
  const b = projectTangent(toVec, up);
  if (!a || !b) return 0;
  return Math.atan2(dot(up, cross(a, b)), dot(a, b));
}

/**
 * Geometric line-of-sight distance from altitude `height` above the Planet to its horizon.
 * @param {number} height meters above surface
 * @param {number} [radius]
 * @returns {number}
 */
export function horizonDistance(height, radius = PLANET_RADIUS) {
  const h = Math.max(0, height);
  return Math.sqrt(2 * radius * h + h * h);
}

/**
 * Intersect a 3D ray with the sphere centered at the origin of given `radius`.
 * Returns the nearest hit point in front of the ray origin, or null if missed.
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, y: number, z: number }} dir
 * @param {number} [radius]
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function intersectSphereRay(origin, dir, radius = PLANET_RADIUS) {
  const a = dot(dir, dir);
  if (a < 1e-12) return null;
  const b = 2 * dot(origin, dir);
  const c = dot(origin, origin) - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  const t2 = (-b + sqrtDisc) / (2 * a);
  const t = t1 > 0 ? t1 : t2 > 0 ? t2 : -1;
  if (t <= 0) return null;
  return {
    x: origin.x + dir.x * t,
    y: origin.y + dir.y * t,
    z: origin.z + dir.z * t,
  };
}
