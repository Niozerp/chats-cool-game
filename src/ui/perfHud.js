// Opt-in local Performance HUD (?debug=1 or Settings -> Performance HUD,
// ticket #116). Zero external telemetry; DOM writes throttled to ~4 Hz.
import { getQualityProfile } from '../render/qualityGovernor.js';

const UPDATE_INTERVAL_MS = 250;

function formatTriangles(tris) {
  const n = Math.max(0, Math.round(Number(tris) || 0));
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k tris`;
  return `${n} tris`;
}

/**
 * Pure formatter for the local Performance HUD overlay.
 * @param {{
 *   fps: number,
 *   p50Ms: number,
 *   p90Ms: number,
 *   tier: string,
 *   setting?: string,
 *   drawCalls: number,
 *   triangles: number,
 *   zombies: number,
 *   particles: number,
 * }} metrics
 */
export function formatPerfHudText(metrics) {
  const fps = Math.max(0, Math.round(Number(metrics.fps) || 0));
  const p50 = (Number(metrics.p50Ms) || 0).toFixed(1);
  const p90 = (Number(metrics.p90Ms) || 0).toFixed(1);
  const label = getQualityProfile(metrics.tier).label;
  const tierText = metrics.setting === 'auto' ? `${label} (Auto)` : label;
  const draws = Math.max(0, Math.round(Number(metrics.drawCalls) || 0));
  const tris = formatTriangles(metrics.triangles);
  const zombies = Math.max(0, Math.round(Number(metrics.zombies) || 0));
  const particles = Math.max(0, Math.round(Number(metrics.particles) || 0));
  return `${fps} FPS · p50 ${p50}ms · p90 ${p90}ms · ${tierText}\n${draws} draws · ${tris} · ${zombies} zombies · ${particles} fx`;
}

export function createPerfHud({ doc = document } = {}) {
  const el = doc.getElementById('perf-hud');
  let visible = false;
  let lastUpdateMs = -Infinity;

  function setVisible(nextVisible) {
    visible = Boolean(nextVisible);
    if (el) el.hidden = !visible;
    if (visible) lastUpdateMs = -Infinity;
  }

  function update(nowMs, metrics) {
    if (!visible || !el) return;
    if (nowMs - lastUpdateMs < UPDATE_INTERVAL_MS) return;
    lastUpdateMs = nowMs;
    el.textContent = formatPerfHudText(metrics);
  }

  return {
    setVisible,
    isVisible: () => visible,
    update,
  };
}
