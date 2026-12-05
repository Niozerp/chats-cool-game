// Mobile render-budget helpers (ticket #6). Pure logic so the phone budget
// is testable headlessly; the shell calls these when configuring the renderer.

/** Hard cap on devicePixelRatio; above this phones burn fill rate for nothing. */
export const MAX_PIXEL_RATIO = 2;

/** Clamp a devicePixelRatio into [1, MAX_PIXEL_RATIO]. */
export function computePixelRatio(dpr) {
  const n = Number(dpr);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_PIXEL_RATIO);
}

/** Portrait means taller than wide; square counts as not portrait. */
export function isPortrait(width, height) {
  return height > width;
}
