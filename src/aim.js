// Logic layer: Gun aim resolution (ticket #41). Pure and headless.
// Supports cursor ground aim, full-360 touch aim stick (no forward arc clamp),
// and the nearest-target fallback when no aim is active.

/**
 * Signed shortest angular difference from `from` to `to` in [-PI, PI].
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function shortestAngle(from, to) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Find the target closest to `origin` in the XZ plane, or null if none.
 * @param {{ x: number, z: number }} origin
 * @param {{ x: number, z: number }[]} targets
 * @returns {{ x: number, z: number } | null}
 */
export function nearestTarget(origin, targets) {
  if (!targets || targets.length === 0) return null;
  let best = null;
  let bestDistSq = Infinity;
  for (const t of targets) {
    const dx = t.x - origin.x;
    const dz = t.z - origin.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = t;
    }
  }
  return best;
}

/**
 * Resolve the Gun's world yaw, full-360 turret offset, fire flag, and target
 * point from shared GameCommands.
 * - Cursor aim (cmd.aimPoint): aims at the ground point.
 * - Active aim stick (cmd.aimActive && cmd.aimYaw !== null): full 360 degrees
 *   relative to viewYaw, with no forward arc clamp.
 * - No active aim: hands the Gun to the nearest target (firing to defend), or
 *   falls back to body heading when no targets exist.
 * @param {Pick<import('./input.js').GameCommands, 'aimPoint' | 'aimYaw' | 'aimActive' | 'fire'>} cmd
 * @param {{ heading: number }} body
 * @param {{ x: number, z: number }} origin
 * @param {{ x: number, z: number }[]} [targets]
 * @param {number} [viewYaw]
 * @returns {{
 *   yaw: number,
 *   turretYawOffset: number,
 *   fire: boolean,
 *   source: 'cursor' | 'stick' | 'nearest' | 'heading',
 *   targetPoint: { x: number, z: number } | null,
 * }}
 */
export function resolveGunAim(cmd, body, origin, targets = [], viewYaw = 0) {
  if (cmd.aimPoint) {
    const yaw = Math.atan2(cmd.aimPoint.x - origin.x, cmd.aimPoint.z - origin.z);
    return {
      yaw,
      turretYawOffset: shortestAngle(body.heading, yaw),
      fire: Boolean(cmd.fire),
      source: 'cursor',
      targetPoint: { x: cmd.aimPoint.x, z: cmd.aimPoint.z },
    };
  }
  if (cmd.aimActive && cmd.aimYaw !== null) {
    // Screen-space aimYaw: 0 = screen up (+viewYaw), +PI/2 = screen right (viewYaw - PI/2).
    const yaw = viewYaw - cmd.aimYaw;
    return {
      yaw,
      turretYawOffset: shortestAngle(body.heading, yaw),
      fire: Boolean(cmd.fire),
      source: 'stick',
      targetPoint: null,
    };
  }
  const target = nearestTarget(origin, targets);
  if (target) {
    const yaw = Math.atan2(target.x - origin.x, target.z - origin.z);
    return {
      yaw,
      turretYawOffset: shortestAngle(body.heading, yaw),
      fire: true,
      source: 'nearest',
      targetPoint: { x: target.x, z: target.z },
    };
  }
  return {
    yaw: body.heading,
    turretYawOffset: 0,
    fire: Boolean(cmd.fire),
    source: 'heading',
    targetPoint: null,
  };
}
