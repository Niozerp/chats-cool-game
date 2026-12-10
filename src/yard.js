// Logic layer: Customer fenced Yards, gates, Drop-off zones, and Yard fence
// collision on the spherical Planet (ADR-0004, ticket #46). Pure, zero three.js.

import {
  PLANET_RADIUS,
  dot,
  localFrame,
  moveOnSphere,
  advanceOnSphere,
  rotateInTangentPlane,
  greatCircleDistance,
} from './sphere.js';

export const GATE_TO_DOOR_MIN = 10; // meters inside the gate (ticket #46)
export const GATE_TO_DOOR_MAX = 20; // meters inside the gate (ticket #46)
export const YARD_HALF_WIDTH = 7.6; // meters (15.2 m wide fenced Yard)
export const GATE_WIDTH = 3.2; // meters pedestrian gate opening
export const FENCE_SEGMENT_LENGTH = 4.0; // meters (matches city-kit-suburban/fence.glb)
export const FENCE_HALF_THICKNESS = 0.35; // meters (matches fence.glb 0.63 m thickness)
export const DROP_OFF_RADIUS = 2.4; // meters Drop-off zone radius at the door
export const HOUSE_BACK_OFFSET = 5.0; // meters from doorPos to house center
export const HOUSE_BACK_DEPTH = 9.0; // meters behind back fence occupied by the house
export const CAR_COLLISION_RADIUS = 1.8; // meters Car bounding radius against Yards
export const PLAYER_COLLISION_RADIUS = 0.45; // meters On-foot player bounding radius
export const YARD_BROADPHASE_RADIUS = 42; // meters fast broadphase skip distance

const YARD_BACK_MARGIN = 1.5; // meters from doorPos to back fence line

/**
 * Place a point at local tangent offset `(lx, lz)` from `center` in `frame`
 * with local yaw `localYaw` relative to `frame.forward`.
 */
function placeInYardFrame(center, frame, lx, lz, localYaw, radius) {
  const disp = {
    x: frame.right.x * lx + frame.forward.x * lz,
    y: frame.right.y * lx + frame.forward.y * lz,
    z: frame.right.z * lx + frame.forward.z * lz,
  };
  const facing = localYaw === 0
    ? frame.forward
    : rotateInTangentPlane(frame.forward, frame.up, localYaw);
  const moved = advanceOnSphere(center, disp, [facing], radius);
  return { pos: moved.pos, forward: moved.vectors[0] };
}

/**
 * Build a deterministic fenced Yard + Customer specification anchored at
 * `gatePos` facing `gateForward` (pointing OUT from the door through the gate
 * toward the Road).
 * @param {{
 *   id: string,
 *   location: 'town' | 'farmhouse',
 *   townId?: string | null,
 *   roadId?: string | null,
 *   gatePos: { x: number, y: number, z: number },
 *   gateForward: { x: number, y: number, z: number },
 *   gateToDoor: number,
 *   houseAsset: string,
 *   customerAsset: string,
 *   halfWidth?: number,
 *   gateWidth?: number,
 *   dropOffRadius?: number,
 *   radius?: number,
 * }} opts
 */
export function createYardSpec(opts) {
  const {
    id,
    location,
    townId = null,
    roadId = null,
    gatePos,
    gateForward,
    gateToDoor,
    houseAsset,
    customerAsset,
    halfWidth = YARD_HALF_WIDTH,
    gateWidth = GATE_WIDTH,
    dropOffRadius = DROP_OFF_RADIUS,
    radius = PLANET_RADIUS,
  } = opts;

  if (gateToDoor < GATE_TO_DOOR_MIN || gateToDoor > GATE_TO_DOOR_MAX) {
    throw new RangeError(`gateToDoor (${gateToDoor}) must be between ${GATE_TO_DOOR_MIN} and ${GATE_TO_DOOR_MAX} m`);
  }

  const gateHalfWidth = gateWidth * 0.5;
  const yardDepth = gateToDoor + YARD_BACK_MARGIN;
  const halfDepth = yardDepth * 0.5;

  const gFrame = localFrame(gatePos, gateForward);
  const centerMoved = advanceOnSphere(
    gFrame.up,
    {
      x: -gFrame.forward.x * halfDepth,
      y: -gFrame.forward.y * halfDepth,
      z: -gFrame.forward.z * halfDepth,
    },
    [gFrame.forward],
    radius,
  );
  const center = centerMoved.pos;
  const forward = centerMoved.vectors[0];
  const frame = localFrame(center, forward);

  const exactGatePos = placeInYardFrame(center, frame, 0, halfDepth, 0, radius).pos;
  const doorZ = halfDepth - gateToDoor;
  const doorPos = placeInYardFrame(center, frame, 0, doorZ, 0, radius).pos;
  const housePose = placeInYardFrame(center, frame, 0, doorZ - HOUSE_BACK_OFFSET, 0, radius);
  const customerPose = placeInYardFrame(center, frame, 1.7, doorZ - 0.6, 0, radius);
  const roadApproachPos = placeInYardFrame(center, frame, 0, halfDepth + 3.5, 0, radius).pos;

  // Build gap-free fence segments along all 4 sides, leaving the front gate open.
  const fences = [];
  const halfSeg = FENCE_SEGMENT_LENGTH * 0.5;

  // Front-left and front-right wings spanning [-halfWidth, -gateHalfWidth] and [+gateHalfWidth, +halfWidth].
  const wingSpan = halfWidth - gateHalfWidth;
  const wingCount = Math.max(1, Math.ceil(wingSpan / (FENCE_SEGMENT_LENGTH - 0.2)));
  for (let i = 0; i < wingCount; i++) {
    const t = wingCount === 1 ? 0.5 : i / (wingCount - 1);
    const cx = gateHalfWidth + halfSeg + t * Math.max(0, wingSpan - FENCE_SEGMENT_LENGTH);
    const clampedX = Math.min(halfWidth - halfSeg, Math.max(gateHalfWidth + halfSeg, cx));
    const leftPose = placeInYardFrame(center, frame, -clampedX, halfDepth, 0, radius);
    const rightPose = placeInYardFrame(center, frame, clampedX, halfDepth, 0, radius);
    fences.push({ asset: 'fence', ...leftPose });
    fences.push({ asset: 'fence', ...rightPose });
  }

  // Back fence spanning [-halfWidth, +halfWidth].
  const backSpan = halfWidth * 2;
  const backCount = Math.max(2, Math.ceil(backSpan / (FENCE_SEGMENT_LENGTH - 0.2)));
  for (let i = 0; i < backCount; i++) {
    const t = i / (backCount - 1);
    const cx = -halfWidth + halfSeg + t * Math.max(0, backSpan - FENCE_SEGMENT_LENGTH);
    const pose = placeInYardFrame(center, frame, cx, -halfDepth, 0, radius);
    fences.push({ asset: 'fence', ...pose });
  }

  // Left and right side fences spanning [-halfDepth, +halfDepth].
  const sideCount = Math.max(2, Math.ceil(yardDepth / (FENCE_SEGMENT_LENGTH - 0.2)));
  for (let i = 0; i < sideCount; i++) {
    const t = i / (sideCount - 1);
    const cz = -halfDepth + halfSeg + t * Math.max(0, yardDepth - FENCE_SEGMENT_LENGTH);
    const leftPose = placeInYardFrame(center, frame, -halfWidth, cz, Math.PI / 2, radius);
    const rightPose = placeInYardFrame(center, frame, halfWidth, cz, Math.PI / 2, radius);
    fences.push({ asset: 'fence', ...leftPose });
    fences.push({ asset: 'fence', ...rightPose });
  }

  // Walkway tiles leading straight from the gate to the door's Drop-off zone.
  const paths = [];
  const pathStep = 3.2;
  const pathCount = Math.max(2, Math.floor(gateToDoor / pathStep));
  for (let i = 0; i < pathCount; i++) {
    const z = halfDepth - 1.4 - i * ((gateToDoor - 2.4) / Math.max(1, pathCount - 1));
    const pose = placeInYardFrame(center, frame, 0, z, 0, radius);
    paths.push({ asset: 'path-long', ...pose });
  }

  return {
    id,
    location,
    townId,
    roadId,
    center,
    forward,
    halfWidth,
    halfDepth,
    gateWidth,
    gateHalfWidth,
    gateToDoor,
    gatePos: exactGatePos,
    doorPos,
    dropOffRadius,
    roadApproachPos,
    housePos: housePose.pos,
    houseForward: housePose.forward,
    houseAsset,
    customerPos: customerPose.pos,
    customerForward: customerPose.forward,
    customerAsset,
    fences,
    paths,
  };
}

/**
 * Project unit sphere position `pos` into `yard`'s local tangent coordinates
 * `(lx, lz)` in meters (`lx` along right, `lz` along forward toward gate).
 */
export function toYardLocal(yard, pos, radius = PLANET_RADIUS) {
  const frame = localFrame(yard.center, yard.forward);
  const dx = pos.x - yard.center.x;
  const dy = pos.y - yard.center.y;
  const dz = pos.z - yard.center.z;
  return {
    lx: (dx * frame.right.x + dy * frame.right.y + dz * frame.right.z) * radius,
    lz: (dx * frame.forward.x + dy * frame.forward.y + dz * frame.forward.z) * radius,
    frame,
  };
}

/**
 * Return true when `pos` lies inside the fenced Yard rectangle.
 */
export function isInsideYard(yard, pos, radius = PLANET_RADIUS) {
  const { lx, lz } = toYardLocal(yard, pos, radius);
  return Math.abs(lx) < yard.halfWidth && Math.abs(lz) < yard.halfDepth;
}

/**
 * Return true when `pos` is inside the Customer's Drop-off zone at the door.
 */
export function isInDropOffZone(pos, customer, radius = PLANET_RADIUS) {
  return greatCircleDistance(pos, customer.doorPos, radius) <= (customer.dropOffRadius ?? DROP_OFF_RADIUS);
}

/**
 * Circle-vs-AABB push-out in 2D local Yard coordinates.
 * Returns `{ px, pz, nx, nz }` push vector + unit outward normal, or `null` if clear.
 */
function circleVsBox(lx, lz, r, minX, maxX, minZ, maxZ) {
  const cx = Math.max(minX, Math.min(maxX, lx));
  const cz = Math.max(minZ, Math.min(maxZ, lz));
  const dx = lx - cx;
  const dz = lz - cz;
  const distSq = dx * dx + dz * dz;
  if (distSq >= r * r) return null;

  if (distSq > 1e-12) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const push = r - dist;
    return { px: nx * push, pz: nz * push, nx, nz };
  }

  // Circle center is inside the box: push out through the nearest face.
  const dLeft = lx - minX;
  const dRight = maxX - lx;
  const dBack = lz - minZ;
  const dFront = maxZ - lz;
  const minD = Math.min(dLeft, dRight, dBack, dFront);
  if (minD === dFront) return { px: 0, pz: dFront + r, nx: 0, nz: 1 };
  if (minD === dBack) return { px: 0, pz: -(dBack + r), nx: 0, nz: -1 };
  if (minD === dRight) return { px: dRight + r, pz: 0, nx: 1, nz: 0 };
  return { px: -(dLeft + r), pz: 0, nx: -1, nz: 0 };
}

function exceedsBroadphase(a, b, planetRadius) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  const maxChord = YARD_BROADPHASE_RADIUS / planetRadius;
  return dx * dx + dy * dy + dz * dz > maxChord * maxChord;
}

/**
 * Resolve Car collision against all fenced Yards (including across every gate
 * and house footprint). Blocks the Car outside the Yard and kills inward
 * velocity so the Car slides smoothly along the fence.
 * Mutates `car` in place.
 * @param {ReturnType<import('./carModel.js').createCarOnSphere>} car
 * @param {ReturnType<typeof createYardSpec>[]} yards
 * @param {number} [planetRadius]
 * @returns {{ collided: boolean, yardId: string | null }}
 */
export function resolveCarYardCollision(car, yards, planetRadius = PLANET_RADIUS) {
  let collided = false;
  let yardId = null;

  for (let i = 0; i < yards.length; i++) {
    const yard = yards[i];
    if (exceedsBroadphase(car.pos, yard.center, planetRadius)) continue;
    const { lx, lz, frame } = toYardLocal(yard, car.pos, planetRadius);
    const hit = circleVsBox(
      lx,
      lz,
      CAR_COLLISION_RADIUS,
      -yard.halfWidth,
      yard.halfWidth,
      -yard.halfDepth - HOUSE_BACK_DEPTH,
      yard.halfDepth,
    );
    if (!hit) continue;

    const push3D = {
      x: frame.right.x * hit.px + frame.forward.x * hit.pz,
      y: frame.right.y * hit.px + frame.forward.y * hit.pz,
      z: frame.right.z * hit.px + frame.forward.z * hit.pz,
    };
    const moved = advanceOnSphere(car.pos, push3D, [car.forward], planetRadius);
    car.pos = moved.pos;
    car.forward = moved.vectors[0];

    // Kill velocity component directed into the Yard; preserve tangential slide.
    const carFrame = localFrame(car.pos, car.forward);
    const normal3D = {
      x: frame.right.x * hit.nx + frame.forward.x * hit.nz,
      y: frame.right.y * hit.nx + frame.forward.y * hit.nz,
      z: frame.right.z * hit.nx + frame.forward.z * hit.nz,
    };
    const vx = carFrame.forward.x * car.vf - carFrame.right.x * car.vl;
    const vy = carFrame.forward.y * car.vf - carFrame.right.y * car.vl;
    const vz = carFrame.forward.z * car.vf - carFrame.right.z * car.vl;
    const vn = vx * normal3D.x + vy * normal3D.y + vz * normal3D.z;
    if (vn < 0) {
      const nx = vx - normal3D.x * vn;
      const ny = vy - normal3D.y * vn;
      const nz = vz - normal3D.z * vn;
      car.vf = nx * carFrame.forward.x + ny * carFrame.forward.y + nz * carFrame.forward.z;
      car.vl = -(nx * carFrame.right.x + ny * carFrame.right.y + nz * carFrame.right.z);
    }

    collided = true;
    yardId = yard.id;
  }

  return { collided, yardId };
}

/**
 * Resolve On-foot player collision against all fenced Yards. Solid fence walls
 * and the house block the player, while the front gate opening passes the
 * player cleanly into and out of the Yard.
 * Mutates `player` in place.
 * @param {ReturnType<import('./player.js').createPlayerOnSphere>} player
 * @param {ReturnType<typeof createYardSpec>[]} yards
 * @param {number} [planetRadius]
 * @returns {{ collided: boolean, yardId: string | null }}
 */
export function resolvePlayerYardCollision(player, yards, planetRadius = PLANET_RADIUS) {
  let collided = false;
  let yardId = null;
  const t = FENCE_HALF_THICKNESS;

  for (let i = 0; i < yards.length; i++) {
    const yard = yards[i];
    if (exceedsBroadphase(player.pos, yard.center, planetRadius)) continue;

    const hw = yard.halfWidth;
    const hd = yard.halfDepth;
    const ghw = yard.gateHalfWidth;
    const walls = [
      // Left fence wall
      [-hw - t, -hw + t, -hd - t, hd + t],
      // Right fence wall
      [hw - t, hw + t, -hd - t, hd + t],
      // Back fence + house footprint
      [-hw - t, hw + t, -hd - HOUSE_BACK_DEPTH, -hd + t],
      // Front-left fence wing (stops at gate jamb -ghw)
      [-hw - t, -ghw, hd - t, hd + t],
      // Front-right fence wing (starts at gate jamb +ghw)
      [ghw, hw + t, hd - t, hd + t],
    ];

    for (let w = 0; w < walls.length; w++) {
      const { lx, lz, frame } = toYardLocal(yard, player.pos, planetRadius);
      const [minX, maxX, minZ, maxZ] = walls[w];
      const hit = circleVsBox(lx, lz, PLAYER_COLLISION_RADIUS, minX, maxX, minZ, maxZ);
      if (!hit) continue;
      const push3D = {
        x: frame.right.x * hit.px + frame.forward.x * hit.pz,
        y: frame.right.y * hit.px + frame.forward.y * hit.pz,
        z: frame.right.z * hit.px + frame.forward.z * hit.pz,
      };
      const moved = advanceOnSphere(player.pos, push3D, [player.forward], planetRadius);
      player.pos = moved.pos;
      player.forward = moved.vectors[0];
      collided = true;
      yardId = yard.id;
    }
  }

  return { collided, yardId };
}
