# Per-chunk deterministic Biome population

The Planet's 28.27 km² surface cannot be densely populated with a single pre-generated global prop list without slowing Run startup and turning per-frame collision checks into O(N) scans. We decided to generate each 130 m cube-sphere chunk's Biome props deterministically on demand from `(seed, chunkId)` as chunks stream in and out, using chunk-local spatial lookup for solid collisions and breakables while excluding Roads, Towns, Yards, and Farmhouses.

## Consequences

- The same Seed still reproduces the exact same Planet everywhere (ADR-0002), while supporting 85 to 155 instanced props per chunk across 5 seeded Biomes without startup stalls.
- Solid collision queries (`querySolidObstacles`) and breakable checks inspect only the active chunks around the Car or Zombies, keeping frame times within Mobile-first budgets.
- Breakable prop destruction tracks cleared prop IDs in a Run-scoped Set so destroyed crates, cones, and barriers stay broken when a chunk streams out and back in.
