import { describe, expect, it } from 'vitest';
import {
  CHUNK_PROP_MIN,
  generateChunkProps,
} from '../src/game/chunkProps.js';
import {
  collectActiveChunkProps,
  createChunkPropStream,
  updateChunkPropStreamForPos,
} from '../src/game/chunkPropStream.js';
import {
  ROAD_BUILDING_CLEARANCE,
  ROAD_WIDTH,
  distanceToRoadSegment,
  generatePlanetLayout,
} from '../src/game/planetGenerator.js';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  normalize,
} from '../src/game/sphere.js';
import {
  CHUNKS_PER_FACE,
  createTerrain,
  updateChunkRing,
} from '../src/game/terrain.js';

// Real GLB half-diagonal extents (verified from public/assets/*/*.glb * scale):
// suburban building-type-a..t: up to 9.46 m; industrial building-a..t: up to 8.57 m.
const SUBURBAN_BUILDING_MIN_ROAD_DIST = ROAD_WIDTH * 0.5 + 10.0; // 16.0 m
const INDUSTRIAL_BUILDING_MIN_ROAD_DIST = ROAD_WIDTH * 0.5 + 9.0; // 15.0 m

describe('Road clearance for all buildings and world density', () => {
  it('keeps every Town Restaurant, Shop, House, Customer house, and Farmhouse clear of inter-Town Roads across 10 seeds', () => {
    expect(ROAD_BUILDING_CLEARANCE).toBeGreaterThanOrEqual(SUBURBAN_BUILDING_MIN_ROAD_DIST);

    for (let seed = 1; seed <= 10; seed++) {
      const terrain = createTerrain(seed, PLANET_RADIUS);
      const layout = generatePlanetLayout(seed, terrain, PLANET_RADIUS);

      const assertClear = (label, pos) => {
        for (const road of layout.roads) {
          const d = distanceToRoadSegment(pos, road.startPos, road.endPos, PLANET_RADIUS);
          expect(
            d,
            `seed ${seed} ${label} vs ${road.id}`,
          ).toBeGreaterThanOrEqual(SUBURBAN_BUILDING_MIN_ROAD_DIST);
        }
      };

      for (const town of layout.towns) {
        assertClear(`${town.id} restaurant`, town.restaurant.pos);
        for (const shop of town.shops) {
          assertClear(`${town.id} ${shop.kind}`, shop.pos);
        }
        for (const house of town.houses) {
          assertClear(`${town.id} house`, house.pos);
        }
        for (const customer of town.customers) {
          assertClear(`${town.id} ${customer.id} house`, customer.housePos);
        }
      }
      for (const fh of layout.farmhouses) {
        assertClear(`${fh.id} farmhouse`, fh.housePos);
      }
    }
  }, 25000);

  it('keeps every chunk-generated suburban and industrial building clear of inter-Town Roads', () => {
    for (let seed = 1; seed <= 2; seed++) {
      const terrain = createTerrain(seed, PLANET_RADIUS);
      const layout = generatePlanetLayout(seed, terrain, PLANET_RADIUS);
      const seenChunks = new Set();

      for (const road of layout.roads) {
        const steps = Math.max(4, Math.ceil(road.length / 120));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const p = normalize({
            x: road.startPos.x * (1 - t) + road.endPos.x * t,
            y: road.startPos.y * (1 - t) + road.endPos.y * t,
            z: road.startPos.z * (1 - t) + road.endPos.z * t,
          });
          const ring = updateChunkRing(new Set(), p, PLANET_RADIUS);
          for (const cid of ring.active) seenChunks.add(cid);
        }
      }

      for (const cid of seenChunks) {
        const rec = generateChunkProps(seed, cid, layout, terrain);
        for (const prop of rec.solidProps) {
          const isSuburbanBuilding = prop.asset.startsWith('building-type-');
          const isIndustrialBuilding =
            !isSuburbanBuilding && prop.asset.startsWith('building-');
          if (!isSuburbanBuilding && !isIndustrialBuilding) continue;

          const minAllowed = isSuburbanBuilding
            ? SUBURBAN_BUILDING_MIN_ROAD_DIST
            : INDUSTRIAL_BUILDING_MIN_ROAD_DIST;
          for (const road of layout.roads) {
            const d = distanceToRoadSegment(prop.pos, road.startPos, road.endPos, PLANET_RADIUS);
            expect(
              d,
              `seed ${seed} chunk ${cid} ${prop.asset} vs ${road.id}`,
            ).toBeGreaterThanOrEqual(minAllowed);
          }
        }
      }
    }
  }, 25000);

  it('populates open chunks and road corridors densely enough that the Planet does not feel empty', () => {
    expect(CHUNK_PROP_MIN).toBeGreaterThanOrEqual(80);

    const terrain = createTerrain(1, PLANET_RADIUS);
    const layout = generatePlanetLayout(1, terrain, PLANET_RADIUS);

    let sampled = 0;
    let totalProps = 0;
    let totalSolids = 0;
    for (let f = 0; f < 6; f++) {
      for (let u = 0; u < CHUNKS_PER_FACE; u += 4) {
        for (let v = 0; v < CHUNKS_PER_FACE; v += 4) {
          const rec = generateChunkProps(1, `${f}:${u}:${v}`, layout, terrain);
          if (rec.props.length === 0) continue;
          sampled++;
          totalProps += rec.props.length;
          totalSolids += rec.solidProps.length;
        }
      }
    }
    expect(totalProps / sampled).toBeGreaterThanOrEqual(85);
    expect(totalSolids / sampled).toBeGreaterThanOrEqual(24);

    // Check immediate 50 m surroundings at midpoints of the first 5 Roads
    const stream = createChunkPropStream({ seed: 1, layout, terrain });
    let roadMidTotal = 0;
    let roadMidSolids = 0;
    const roadSampleCount = Math.min(5, layout.roads.length);
    for (let i = 0; i < roadSampleCount; i++) {
      const road = layout.roads[i];
      const mid = normalize({
        x: road.startPos.x + road.endPos.x,
        y: road.startPos.y + road.endPos.y,
        z: road.startPos.z + road.endPos.z,
      });
      updateChunkPropStreamForPos(stream, mid);
      const { solidProps, clutterProps, breakableProps } = collectActiveChunkProps(stream);
      const chunkNear50 = [...solidProps, ...clutterProps, ...breakableProps].filter(
        (p) => greatCircleDistance(p.pos, mid, PLANET_RADIUS) <= 50,
      );
      const solidNear50 = solidProps.filter(
        (p) => greatCircleDistance(p.pos, mid, PLANET_RADIUS) <= 50,
      );
      const shoulderNear50 = (road.shoulderProps ?? []).filter(
        (p) => greatCircleDistance(p.pos, mid, PLANET_RADIUS) <= 50,
      );
      roadMidTotal += chunkNear50.length + shoulderNear50.length;
      roadMidSolids += solidNear50.length;
    }
    expect(roadMidTotal / roadSampleCount).toBeGreaterThanOrEqual(18);
    expect(roadMidSolids / roadSampleCount).toBeGreaterThanOrEqual(5);
  });
});
