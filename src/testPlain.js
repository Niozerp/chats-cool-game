// Logic layer: the flat, empty test plain Play opens (ticket #38). Pure -
// no three.js and no DOM. The plain is a flat square with nothing on it:
// the player spawns On foot, the Car waits a short walk away, and today's
// movement, Car physics and enter/exit rules run on it unchanged. The
// spherical Planet (ADR-0004) replaces it in later tickets.

/** Half the width of the plain, in meters: the plain is 300 m across. */
export const PLAIN_HALF_SIZE = 150;

/**
 * A fresh test plain: its bounds and where the player and the Car start.
 * @returns {{
 *   bounds: { minX: number, maxX: number, minZ: number, maxZ: number },
 *   playerSpawn: { x: number, z: number },
 *   carSpawn: { x: number, z: number },
 * }}
 */
export function createTestPlain() {
  return {
    bounds: {
      minX: -PLAIN_HALF_SIZE,
      maxX: PLAIN_HALF_SIZE,
      minZ: -PLAIN_HALF_SIZE,
      maxZ: PLAIN_HALF_SIZE,
    },
    // The chase camera starts behind the player looking along +z, so the
    // Car waits ahead, on screen-right (world -x at camera yaw 0).
    playerSpawn: { x: 0, z: 0 },
    carSpawn: { x: -3, z: 7 },
    // Placeholder targets stand in until Zombies exist (ticket #41), placed
    // around all four quadrants so nearest-target switching and 360 aim are
    // easy to test from both On foot and the Car.
    targets: [
      { x: 8, z: 12 },
      { x: -12, z: 14 },
      { x: -14, z: -6 },
      { x: 10, z: -10 },
    ],
  };
}

/**
 * The plain's whole HUD: one small debug line naming the mode, the
 * position and, while driving, the speed.
 * @param {{ driving: boolean, x: number, z: number, speed?: number }} pose
 * @returns {string}
 */
export function plainDebugLine({ driving, x, z, speed }) {
  const parts = [driving ? 'Driving' : 'On foot', `x ${oneDecimal(x)}`, `z ${oneDecimal(z)}`];
  if (driving) parts.push(`${oneDecimal(speed ?? 0)} m/s`);
  return parts.join(' · ');
}

/** One decimal place, with -0 shown as 0. */
function oneDecimal(n) {
  const rounded = Math.round(n * 10) / 10;
  return (rounded === 0 ? 0 : rounded).toFixed(1);
}
