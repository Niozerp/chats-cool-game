# The planet is a real sphere

Every Run takes place on one sphere with no map edges, so "drive anywhere" is literal and driving in one direction brings the player back to the start. We decided on a real sphere rather than a flat disc or a wrapping flat map, because the flat options need an edge or a seam and neither lets the player circle the world. With the camera behind the Car, the curved horizon is also what makes the world read as a planet.

## Considered Options

- Flat disc with a boundary: rejected. It needs an edge, a wall, or an ocean, each of which contradicts "drive anywhere".
- Flat map that wraps at its borders: rejected. It is cheap and easy to chart, but the player never sees a planet, and the seam needs duplicate rendering to hide the jump.
- Curved-world shader over flat physics: rejected. It looks like a planet, but the player never actually comes back around.

## Consequences

- "Up" is local and distances are great-circle distances. The custom arcade car physics from ADR-0001 were written for flat ground and are rebuilt around a local ground frame. ADR-0001's commitment to custom physics is unchanged.
- A flat minimap cannot represent a sphere honestly, so navigation is a compass direction and a distance readout rather than a map.
- Only the near side of the planet can ever be visible, which caps how much terrain has to exist at once and is what keeps the mobile budget finite.
