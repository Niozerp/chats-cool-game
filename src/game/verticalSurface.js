// Logic layer: pure elevation query for Story 2 elevated expressways, merge ramps,
// Story 2->3 sky-ramps, and Story 3 rooftop pads (ticket #118). Zero three.js imports.

import { PLANET_RADIUS, dot, localFrame, withinChordDistance } from './sphere.js';

/**
 * Query elevated drivable surface height above local terrain for a point on the sphere.
 * Returns `{ onStructure, surfaceKind, heightOffset, slope, landmarkId }`.
 * @param {{ verticalLandmarks?: Array<any> } | null} layout
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} [currentAltitude] current height above local terrain in meters
 * @param {number} [radius]
 */
export function sampleVerticalSurfaceHeight(
  layout,
  pos,
  currentAltitude = 0,
  radius = PLANET_RADIUS,
) {
  const vls = layout?.verticalLandmarks;
  if (!pos || !Array.isArray(vls) || vls.length === 0) {
    return { onStructure: false, surfaceKind: 'ground', heightOffset: 0, slope: 0, landmarkId: null };
  }

  let best = null;
  const consider = (cand) => {
    if (!best || cand.heightOffset > best.heightOffset) {
      best = cand;
    }
  };

  for (let i = 0; i < vls.length; i++) {
    const vl = vls[i];
    if (!vl?.center || dot(pos, vl.center) <= 0) continue;
    if (!withinChordDistance(pos, vl.center, (vl.exclusionRadius ?? 32) + 6, radius)) continue;

    const frame = localFrame(vl.center, vl.forward);
    const dx = pos.x - vl.center.x;
    const dy = pos.y - vl.center.y;
    const dz = pos.z - vl.center.z;
    const lx = (dx * frame.right.x + dy * frame.right.y + dz * frame.right.z) * radius;
    const lz = (dx * frame.forward.x + dy * frame.forward.y + dz * frame.forward.z) * radius;

    // 1. Parallel merge ramp (climbs smoothly from 0 m at startX to 5.6 m at endX).
    const r = vl.ramp;
    if (r && Math.abs(lz - r.z) <= r.width * 0.55 && lx >= r.endX && lx <= r.startX) {
      const run = Math.max(0.01, r.startX - r.endX);
      const t = Math.max(0, Math.min(1, (r.startX - lx) / run));
      const h = r.startHeight + t * (r.endHeight - r.startHeight);
      if (currentAltitude >= h - 2.2) {
        consider({
          onStructure: true,
          surfaceKind: 'ramp',
          heightOffset: h,
          slope: (r.endHeight - r.startHeight) / run,
          landmarkId: vl.id,
        });
      }
    }

    // 2. Story 2 -> Story 3 sky-ramp.
    const sr = vl.skyRamp;
    if (sr && Math.abs(lx - sr.x) <= sr.width * 0.55 && lz >= sr.startZ && lz <= sr.endZ) {
      const run = Math.max(0.01, sr.endZ - sr.startZ);
      const t = Math.max(0, Math.min(1, (lz - sr.startZ) / run));
      const h = sr.startHeight + t * (sr.endHeight - sr.startHeight);
      if (currentAltitude >= h - 2.2) {
        consider({
          onStructure: true,
          surfaceKind: 'ramp',
          heightOffset: h,
          slope: (sr.endHeight - sr.startHeight) / run,
          landmarkId: vl.id,
        });
      }
    }

    // 3. Story 3 rooftop pad (only when elevated near rooftop height).
    const rp = vl.rooftopPad;
    if (
      rp &&
      Math.abs(lx - rp.localX) <= rp.halfWidth &&
      Math.abs(lz - rp.localZ) <= rp.halfDepth &&
      currentAltitude >= rp.heightOffset - 1.8
    ) {
      consider({
        onStructure: true,
        surfaceKind: 'rooftop',
        heightOffset: rp.heightOffset,
        slope: 0,
        landmarkId: vl.id,
      });
    }

    // 4. Story 2 expressway deck + merge landing (only when elevated above underpass).
    const d = vl.deck;
    const onMainDeck = d && lx >= d.minX && lx <= d.maxX && lz >= d.minZ && lz <= d.maxZ;
    const onMergeLanding =
      r && lx >= r.mergeMinX && lx <= r.mergeMaxX && lz >= d.maxZ && lz <= r.z + r.width * 0.55;
    if ((onMainDeck || onMergeLanding) && currentAltitude >= d.heightOffset - 1.8) {
      consider({
        onStructure: true,
        surfaceKind: 'deck',
        heightOffset: d.heightOffset,
        slope: 0,
        landmarkId: vl.id,
      });
    }
  }

  return best ?? { onStructure: false, surfaceKind: 'ground', heightOffset: 0, slope: 0, landmarkId: null };
}
