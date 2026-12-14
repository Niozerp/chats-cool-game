// Logic layer: Customer fenced Yards, gates, Drop-off zones, and Yard fence
// collision on the spherical Planet (ADR-0004, ticket #46). Pure, zero three.js.

import {
  PLANET_RADIUS,
  dot,
  localFrame,
  advanceOnSphere,
  rotateInTangentPlane,
  greatCircleDistance,
} from './sphere.js';
import { BIOME_YARD_FENCE_ASSETS } from '../assets/biomeAssets.js';
import { slideCarVelocityAlongNormal } from './carModel.js';

export const GATE_TO_DOOR_MIN = 10; // meters inside the gate (ticket #46)
export const GATE_TO_DOOR_MAX = 20; // meters inside the gate (ticket #46)
export const YARD_HALF_WIDTH = 7.6; // meters (15.2 m wide fenced Yard)
export const GATE_WIDTH = 3.2; // meters pedestrian gate opening
export const FENCE_SEGMENT_LENGTH = 4.0; // meters (matches city-kit-suburban/fence.glb)
export const FENCE_HALF_THICKNESS = 0.35; // meters (matches fence.glb 0.63 m thickness)

/**
 * Measured GLB horizontal span (meters at asset-index kit scale) for each
 * Biome-flavored Yard fence model so visual runs normalize cleanly to 4.0 m
 * while keeping Yard AABB collision walls identical across all 5 Biomes.
 */
export const FENCE_ASSET_NATIVE_LENGTHS = Object.freeze({
  fence: 3.99,
  fence_planks: 4.21,
  fence_simple: 4.21,
  fence_simpleHigh: 4.38,
  fenceStraight: 12.0,
});

export function resolveYardFenceAsset(biome) {
  if (biome && BIOME_YARD_FENCE_ASSETS[biome]) {
    return BIOME_YARD_FENCE_ASSETS[biome];
  }
  return 'fence';
}

export function getFenceNormalizedScale(fenceAsset) {
  const nativeLen = FENCE_ASSET_NATIVE_LENGTHS[fenceAsset] ?? FENCE_SEGMENT_LENGTH;
  return Number((FENCE_SEGMENT_LENGTH / nativeLen).toFixed(4));
}
export const DROP_OFF_RADIUS = 2.4; // meters Drop-off zone radius at the door
export const HOUSE_BACK_OFFSET = 5.0; // meters from doorPos to house center
export const HOUSE_BACK_DEPTH = 9.0; // meters behind back fence occupied by the house
export const CAR_COLLISION_RADIUS = 1.8; // meters Car bounding radius against Yards
export const PLAYER_COLLISION_RADIUS = 0.45; // meters On-foot player bounding radius
export const YARD_BROADPHASE_RADIUS = 42; // meters fast broadphase skip distance

const YARD_BACK_MARGIN = 1.5; // meters from doorPos to back fence line

function pushBodyOutOnSphere(body, frame, hit, planetRadius) {
  const push3D = {
    x: frame.right.x * hit.px + frame.forward.x * hit.pz,
    y: frame.right.y * hit.px + frame.forward.y * hit.pz,
    z: frame.right.z * hit.px + frame.forward.z * hit.pz,
  };
  const moved = advanceOnSphere(body.pos, push3D, [body.forward], planetRadius);
  body.pos = moved.pos;
  body.forward = moved.vectors[0];
}

function addFenceRun(fences, center, frame, startX, startZ, endX, endZ, yaw, radius, fenceAsset = 'fence', fenceScale = 1) {
  const span = Math.hypot(endX - startX, endZ - startZ);
  const halfSeg = FENCE_SEGMENT_LENGTH * 0.5;
  const count = Math.max(1, Math.ceil(span / (FENCE_SEGMENT_LENGTH - 0.2)));
  const usable = Math.max(0, span - FENCE_SEGMENT_LENGTH);
  const dirX = span > 1e-6 ? (endX - startX) / span : 0;
  const dirZ = span > 1e-6 ? (endZ - startZ) / span : 0;
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const d = span <= FENCE_SEGMENT_LENGTH ? span * 0.5 : halfSeg + t * usable;
    const lx = startX + dirX * d;
    const lz = startZ + dirZ * d;
    fences.push({ asset: fenceAsset, scale: fenceScale, ...placeInYardFrame(center, frame, lx, lz, yaw, radius) });
  }
}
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
    biome = null,
    fenceAsset: explicitFenceAsset = null,
    halfWidth = YARD_HALF_WIDTH,
    gateWidth = GATE_WIDTH,
    dropOffRadius = DROP_OFF_RADIUS,
    radius = PLANET_RADIUS,
  } = opts;
  const fenceAsset = explicitFenceAsset ?? resolveYardFenceAsset(biome);
  const fenceScale = getFenceNormalizedScale(fenceAsset);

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
  const backFenceZ = -halfDepth - HOUSE_BACK_DEPTH;

  // Build gap-free fence segments enclosing the Yard and house, leaving only
  // the front pedestrian gate open (flanked by visible gate posts).
  const fences = [];
  addFenceRun(fences, center, frame, -halfWidth, halfDepth, -gateHalfWidth, halfDepth, 0, radius, fenceAsset, fenceScale);
  addFenceRun(fences, center, frame, gateHalfWidth, halfDepth, halfWidth, halfDepth, 0, radius, fenceAsset, fenceScale);
  addFenceRun(fences, center, frame, -halfWidth, backFenceZ, halfWidth, backFenceZ, 0, radius, fenceAsset, fenceScale);
  addFenceRun(fences, center, frame, -halfWidth, backFenceZ, -halfWidth, halfDepth, Math.PI / 2, radius, fenceAsset, fenceScale);
  addFenceRun(fences, center, frame, halfWidth, backFenceZ, halfWidth, halfDepth, Math.PI / 2, radius, fenceAsset, fenceScale);

  const gatePosts = [
    placeInYardFrame(center, frame, -gateHalfWidth, halfDepth, 0, radius),
    placeInYardFrame(center, frame, gateHalfWidth, halfDepth, 0, radius),
  ];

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
    biome,
    fenceAsset,
    center,
    forward,
    halfWidth,
    halfDepth,
    backFenceZ,
    gateWidth,
    gateHalfWidth,
    gateToDoor,
    gatePos: exactGatePos,
    gatePosts,
    doorPos,
    dropOffRadius,
    roadApproachPos,
    house: { asset: houseAsset, ...housePose },
    customer: { asset: customerAsset, ...customerPose },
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
  if (dot(pos, yard.center) <= 0) return false;
  const { lx, lz } = toYardLocal(yard, pos, radius);
  return Math.abs(lx) < yard.halfWidth && Math.abs(lz) < yard.halfDepth;
}

/**
 * Return true when `pos` overlaps the fenced Yard or house footprint within `margin` meters.
 */
export function overlapsYardFootprint(yard, pos, margin = 5, radius = PLANET_RADIUS) {
  if (dot(pos, yard.center) <= 0) return false;
  if (greatCircleDistance(pos, yard.housePos, radius) < 15) return true;
  const { lx, lz } = toYardLocal(yard, pos, radius);
  return (
    Math.abs(lx) <= yard.halfWidth + margin &&
    lz >= -yard.halfDepth - HOUSE_BACK_DEPTH - 5 &&
    lz <= yard.halfDepth + 5
  );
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
  if (!car || !yards || yards.length === 0 || (car.elevationOffset ?? 0) > 2.5) {
    return { collided, yardId };
  }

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

    pushBodyOutOnSphere(car, frame, hit, planetRadius);

    // Slide velocity tangentially along the Yard fence normal (ticket #79).
    const normal3D = {
      x: frame.right.x * hit.nx + frame.forward.x * hit.nz,
      y: frame.right.y * hit.nx + frame.forward.y * hit.nz,
      z: frame.right.z * hit.nx + frame.forward.z * hit.nz,
    };
    slideCarVelocityAlongNormal(car, normal3D);

    collided = true;
    yardId = yard.id;
  }

  return { collided, yardId };
}

/**
 * Resolve a circular On-foot body (player or Zombie) against all fenced Yards.
 * Solid fence walls and the house block the body, while the front gate opening
 * passes it cleanly into and out of the Yard. Mutates `body` in place.
 * @param {{ pos: { x: number, y: number, z: number }, forward: { x: number, y: number, z: number } }} body
 * @param {ReturnType<typeof createYardSpec>[]} yards
 * @param {number} [bodyRadius]
 * @param {number} [planetRadius]
 * @returns {{ collided: boolean, yardId: string | null }}
 */
export function resolveCircleYardCollision(
  body,
  yards,
  bodyRadius = PLAYER_COLLISION_RADIUS,
  planetRadius = PLANET_RADIUS,
) {
  let collided = false;
  let yardId = null;
  if (!body || !yards || yards.length === 0) return { collided, yardId };
  const t = FENCE_HALF_THICKNESS;

  for (let i = 0; i < yards.length; i++) {
    const yard = yards[i];
    if (!yard || !yard.center || typeof yard.halfWidth !== 'number') continue;
    if (exceedsBroadphase(body.pos, yard.center, planetRadius)) continue;

    const hw = yard.halfWidth;
    const hd = yard.halfDepth;
    const ghw = yard.gateHalfWidth;
    const backZ = yard.backFenceZ ?? (-hd - HOUSE_BACK_DEPTH);
    const walls = [
      // Left fence wall (runs from behind house to front gate line)
      [-hw - t, -hw + t, backZ - t, hd + t],
      // Right fence wall
      [hw - t, hw + t, backZ - t, hd + t],
      // House + back yard footprint (behind the door's Drop-off zone)
      [-hw - t, hw + t, backZ - t, -hd + t],
      // Front-left fence wing (stops at gate jamb -ghw)
      [-hw - t, -ghw, hd - t, hd + t],
      // Front-right fence wing (starts at gate jamb +ghw)
      [ghw, hw + t, hd - t, hd + t],
    ];

    for (let w = 0; w < walls.length; w++) {
      const { lx, lz, frame } = toYardLocal(yard, body.pos, planetRadius);
      const [minX, maxX, minZ, maxZ] = walls[w];
      const hit = circleVsBox(lx, lz, bodyRadius, minX, maxX, minZ, maxZ);
      if (!hit) continue;
      pushBodyOutOnSphere(body, frame, hit, planetRadius);
      collided = true;
      yardId = yard.id;
    }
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
  return resolveCircleYardCollision(player, yards, PLAYER_COLLISION_RADIUS, planetRadius);
}

/**
 * Keep optional Boss Zombies strictly outside every fenced Yard footprint AND
 * clear of every Yard front gate so Bosses can never block Yard gates or lock
 * Deliveries (ticket #125). Mutates `boss` in place.
 * @param {{ pos: { x: number, y: number, z: number }, forward: { x: number, y: number, z: number }, bossState?: string }} boss
 * @param {ReturnType<typeof createYardSpec>[]} yards
 * @param {number} [bossRadius]
 * @param {number} [gateClearance]
 * @param {number} [planetRadius]
 * @returns {{ collided: boolean, yardId: string | null }}
 */
export function resolveBossYardExclusion(
  boss,
  yards,
  bossRadius = 1.08,
  gateClearance = 7.0,
  planetRadius = PLANET_RADIUS,
) {
  let collided = false;
  let yardId = null;
  if (!boss || !yards || yards.length === 0) return { collided, yardId };

  for (let i = 0; i < yards.length; i++) {
    const yard = yards[i];
    if (!yard || !yard.center || typeof yard.halfWidth !== 'number') continue;
    if (exceedsBroadphase(boss.pos, yard.center, planetRadius)) continue;

    const backZ = yard.backFenceZ ?? (-yard.halfDepth - HOUSE_BACK_DEPTH);
    // 1) Block the entire Yard + house box (including across the front gate line).
    const { lx, lz, frame } = toYardLocal(yard, boss.pos, planetRadius);
    const boxHit = circleVsBox(
      lx,
      lz,
      bossRadius + FENCE_HALF_THICKNESS,
      -yard.halfWidth,
      yard.halfWidth,
      backZ,
      yard.halfDepth,
    );
    if (boxHit) {
      pushBodyOutOnSphere(boss, frame, boxHit, planetRadius);
      collided = true;
      yardId = yard.id;
    }

    // 2) Repulse Boss outside `gateClearance` meters of the front gate opening.
    if (yard.gatePos && gateClearance > 0) {
      const gateDist = greatCircleDistance(boss.pos, yard.gatePos, planetRadius);
      if (gateDist < gateClearance) {
        const gLoc = toYardLocal(yard, boss.pos, planetRadius);
        const dx = gLoc.lx;
        const dz = gLoc.lz - yard.halfDepth;
        const len = Math.hypot(dx, dz);
        // Default push outward along the Yard's front normal (+z) so Boss never
        // gets shoved into the Yard interior.
        const nx = len > 1e-4 ? dx / len : 0;
        const nz = len > 1e-4 ? Math.max(0.25, dz / len) : 1;
        const nLen = Math.hypot(nx, nz) || 1;
        const push = gateClearance - gateDist + 0.05;
        pushBodyOutOnSphere(
          boss,
          gLoc.frame,
          { px: (nx / nLen) * push, pz: (nz / nLen) * push },
          planetRadius,
        );
        collided = true;
        yardId = yard.id;
      }
    }
  }

  if (collided && boss.bossState === 'charging') {
    boss.bossState = 'chase';
    boss.bossChargeDir = null;
    boss.bossTimer = 0;
  }
  return { collided, yardId };
}
