// Draw-call budget helper (ticket #6): group static layout entries by asset
// name so the shell can merge each group into one mesh per material instead
// of one object per placement. Pure data; no three.js here.

/**
 * One static placement of an asset, defaults filled by groupForMerge.
 * @typedef {{ x: number, y: number, z: number, rotY: number, scale: number }} Placement
 */

/**
 * Group static placement entries into merge batches by asset name.
 * @param {{ name: string, x: number, z: number, y?: number, rotY?: number, scale?: number }[]} entries
 * @returns {{ name: string, placements: Placement[] }[]}
 */
export function groupForMerge(entries) {
  const groups = [];
  const byName = new Map();
  for (const e of entries) {
    let g = byName.get(e.name);
    if (!g) {
      g = { name: e.name, placements: [] };
      byName.set(e.name, g);
      groups.push(g);
    }
    g.placements.push({
      x: e.x,
      y: e.y ?? 0,
      z: e.z,
      rotY: e.rotY ?? 0,
      scale: e.scale ?? 1,
    });
  }
  return groups;
}
