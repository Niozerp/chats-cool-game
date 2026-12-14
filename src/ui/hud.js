// In-run HUD renderer: delivery/freshness, wallet, hearts/car health, driver level,
// equipped gun, compass, radar, contextual action/car/found-gun prompts, touch stick
// visuals, and projected reticle (tickets #33, #47, #48, #50, #51, #83, #114).
import * as THREE from 'three';
import {
  DRIFT_BOOST_TIER1_DURATION,
  DRIFT_BOOST_TIER1_TIME,
  DRIFT_BOOST_TIER2_DURATION,
  DRIFT_BOOST_TIER2_TIME,
  ENTER_RADIUS,
  findNearestEnterableCar,
} from '../game/carModel.js';
import {
  STARS_FRESH_THRESHOLD,
  activeDeliveryTarget,
  deliveryHudText,
  formatDeliveryModifierBadge,
  formatHotStreakHud,
} from '../game/delivery.js';
import { findNearbyFoundGun, resolveFoundGunAction } from '../game/foundGuns.js';
import { formatNearbyCarPrompt } from '../game/garage.js';
import { planetDebugLine } from '../game/planet.js';
import { isOnRoad } from '../game/planetGenerator.js';
import { formatLevelHud } from '../game/progression.js';
import { MUZZLE_HEIGHT, muzzleOriginOnSphere } from '../game/runState.js';
import { formatGunHud } from '../game/shop.js';
import { greatCircleDistance } from '../game/sphere.js';
import { formatHealthHud } from '../game/survival.js';
import { terrainSurfacePoint } from '../game/terrain.js';
import { formatBossHud, formatDinnerRushHud } from '../game/runEvents.js';
import { RADAR_RANGE, computeRadarBlips, getZombieSpec } from '../game/zombies.js';
import { resolveGunAimOnSphere } from '../input/aim.js';
import { formatActionHint } from '../input/inputManager.js';
import { getPrimaryKeyLabel } from '../input/keybindings.js';
import { compassScreenPosition, computeCompass, formatDistance } from './navigation.js';
import { evaluateOnboardingHint } from './onboardingHints.js';
import { rayTargetHitOnSphere, reticlePointOnSphere } from './reticle.js';

export const HEART_LOSS_FLASH_DURATION = 0.28;
export const HEART_REFILL_PULSE_DURATION = 0.45;
export const SYNERGY_BANNER_DURATION = 3.6;
export const SHIFT_COMPLETE_BANNER_DURATION = 4.5;
export const RADAR_REDRAW_INTERVAL_MS = 55;

/**
 * Pure formatter for the slim conditional Drift Boost HUD bar (IDENTITY.md).
 * Hidden at rest / On foot / wrecked; Amber for Tier 1, Coral for Tier 2, drains during active boost.
 */
export function formatDriftBoostHud(car, driving = true) {
  if (!driving || !car || car.wrecked) {
    return { visible: false, mode: 'idle', tier: 0, fraction: 0, label: '' };
  }
  const boostTimer = Number(car.boostTimer) || 0;
  if (boostTimer > 0) {
    const tier = (car.boostTier ?? 0) >= 2 ? 2 : 1;
    const duration = Math.max(
      0.01,
      Number(car.boostDuration) ||
        (tier >= 2 ? DRIFT_BOOST_TIER2_DURATION : DRIFT_BOOST_TIER1_DURATION),
    );
    return {
      visible: true,
      mode: 'boost',
      tier,
      fraction: Math.max(0, Math.min(1, boostTimer / duration)),
      label: tier >= 2 ? 'SUPER BOOST' : 'BOOST',
    };
  }
  const charge = Number(car.driftCharge) || 0;
  if (charge > 0) {
    const tier =
      (car.driftBoostTier ?? 0) >= 2 || charge >= DRIFT_BOOST_TIER2_TIME
        ? 2
        : (car.driftBoostTier ?? 0) >= 1 || charge >= DRIFT_BOOST_TIER1_TIME
          ? 1
          : 0;
    return {
      visible: true,
      mode: 'charging',
      tier,
      fraction: Math.max(0, Math.min(1, charge / DRIFT_BOOST_TIER2_TIME)),
      label: tier >= 2 ? 'BOOST MAX' : tier === 1 ? 'BOOST READY' : 'DRIFT',
    };
  }
  return { visible: false, mode: 'idle', tier: 0, fraction: 0, label: '' };
}

/**
 * Pure state container for the non-blocking celebratory Synergy HUD toast banner (ticket #124).
 */
export function createSynergyBannerState() {
  return { active: null, remaining: 0, queue: [] };
}

export function triggerSynergyBanner(bannerState, synergy) {
  if (!bannerState || !synergy) return bannerState;
  const entry = {
    id: synergy.id ?? '',
    name: synergy.name ?? 'Synergy',
    description: synergy.description ?? '',
  };
  if (!bannerState.active) {
    bannerState.active = entry;
    bannerState.remaining = SYNERGY_BANNER_DURATION;
  } else {
    bannerState.queue.push(entry);
  }
  return bannerState;
}

export function resetSynergyBanner(bannerState) {
  if (!bannerState) return bannerState;
  bannerState.active = null;
  bannerState.remaining = 0;
  bannerState.queue.length = 0;
  return bannerState;
}

export function stepSynergyBanner(bannerState, dt = 0) {
  if (!bannerState) return { active: null, remaining: 0 };
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (bannerState.active && safeDt > 0) {
    bannerState.remaining = Math.max(0, bannerState.remaining - safeDt);
    if (bannerState.remaining <= 0) {
      bannerState.active = bannerState.queue.shift() ?? null;
      bannerState.remaining = bannerState.active ? SYNERGY_BANNER_DURATION : 0;
    }
  }
  return { active: bannerState.active, remaining: bannerState.remaining };
}

/**
 * Create a fresh pure state container for On-foot Heart-loss flash,
 * 1-Heart low-health coral vignette, and Car Heart-refill mint pulse (ticket #120).
 */
export function createHeartCueState() {
  return {
    flashKind: null,
    flashTimer: 0,
    flashDuration: 0,
    lowHealthActive: false,
    reducedMotion: false,
  };
}

export function triggerHeartLossCue(cueState) {
  if (!cueState) return cueState;
  cueState.flashKind = 'loss';
  cueState.flashTimer = HEART_LOSS_FLASH_DURATION;
  cueState.flashDuration = HEART_LOSS_FLASH_DURATION;
  return cueState;
}

export function triggerHeartRefillCue(cueState) {
  if (!cueState) return cueState;
  cueState.flashKind = 'refill';
  cueState.flashTimer = HEART_REFILL_PULSE_DURATION;
  cueState.flashDuration = HEART_REFILL_PULSE_DURATION;
  return cueState;
}

export function resetHeartCues(cueState) {
  if (!cueState) return cueState;
  cueState.flashKind = null;
  cueState.flashTimer = 0;
  cueState.flashDuration = 0;
  cueState.lowHealthActive = false;
  return cueState;
}

/**
 * Advance Heart cue timers and resolve Reduced Motion-aware visual intensities.
 * @param {ReturnType<typeof createHeartCueState>} cueState
 * @param {number} dt seconds
 * @param {{ screen?: string, driving?: boolean, hearts?: number, reducedMotion?: boolean }} [ctx]
 */
export function stepHeartCues(cueState, dt, ctx = {}) {
  if (!cueState) {
    return { flashKind: null, flashOpacity: 0, vignetteOpacity: 0, lowHealthActive: false, animate: false };
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const reducedMotion = Boolean(ctx.reducedMotion);
  cueState.reducedMotion = reducedMotion;
  if (ctx.screen && ctx.screen !== 'playing') {
    resetHeartCues(cueState);
    return { flashKind: null, flashOpacity: 0, vignetteOpacity: 0, lowHealthActive: false, animate: false };
  }
  if (cueState.flashTimer > 0) {
    cueState.flashTimer = Math.max(0, cueState.flashTimer - safeDt);
    if (cueState.flashTimer === 0) {
      cueState.flashKind = null;
      cueState.flashDuration = 0;
    }
  }
  cueState.lowHealthActive = !ctx.driving && ctx.hearts === 1;
  const ratio = cueState.flashDuration > 0 ? cueState.flashTimer / cueState.flashDuration : 0;
  const maxFlash = cueState.flashKind === 'loss' ? (reducedMotion ? 0.24 : 0.68) : (reducedMotion ? 0.2 : 0.5);
  const flashOpacity = cueState.flashKind ? ratio * maxFlash : 0;
  const vignetteOpacity = cueState.lowHealthActive ? (reducedMotion ? 0.24 : 0.52) : 0;
  return {
    flashKind: cueState.flashKind,
    flashOpacity,
    vignetteOpacity,
    lowHealthActive: cueState.lowHealthActive,
    animate: !reducedMotion,
  };
}

export function createHud({ doc = document, win = globalThis, storage = globalThis.localStorage } = {}) {
  const debugLineEl = doc.getElementById('debug-line');
  const deliveryHudEl = doc.getElementById('delivery-hud');
  const deliveryPhaseEl = doc.getElementById('delivery-phase');
  const deliveryTextEl = doc.getElementById('delivery-text');
  const deliveryBadgesEl = doc.getElementById('delivery-badges');
  const deliveryModifierBadgeEl = doc.getElementById('delivery-modifier-badge');
  const hotStreakPillEl = doc.getElementById('hot-streak-pill');
  const freshnessFillEl = doc.getElementById('freshness-fill');
  const freshnessPctEl = doc.getElementById('freshness-pct');
  const cashReadoutEl = doc.getElementById('cash-readout');
  const starsReadoutEl = doc.getElementById('stars-readout');
  const healthHudEl = doc.getElementById('health-hud');
  const heartVignetteEl = doc.getElementById('heart-vignette');
  const heartsRowEl = doc.getElementById('hearts-row');
  let heartEls =
    typeof doc.querySelectorAll === 'function'
      ? Array.from(doc.querySelectorAll('#hearts-row .heart'))
      : [];
  const carHealthFillEl = doc.getElementById('car-health-fill');
  const carHealthTextEl = doc.getElementById('car-health-text');
  const levelLabelEl = doc.getElementById('level-label');
  const levelFillEl = doc.getElementById('level-fill');
  const levelTextEl = doc.getElementById('level-text');
  const gunNameEl = doc.getElementById('gun-name');
  const compassHudEl = doc.getElementById('compass-hud');
  const compassArrowEl = doc.getElementById('compass-arrow');
  const compassDistEl = doc.getElementById('compass-dist');
  const radarCanvasEl = doc.getElementById('radar-canvas');
  const radarCtx = radarCanvasEl ? radarCanvasEl.getContext('2d') : null;
  const actionEl = doc.getElementById('action');
  const dinnerRushBannerEl = doc.getElementById('dinner-rush-banner');
  const dinnerRushTextEl = doc.getElementById('dinner-rush-text');
  const bossHudEl = doc.getElementById('boss-hud');
  const bossNameEl = doc.getElementById('boss-name');
  const bossHpFillEl = doc.getElementById('boss-hp-fill');
  const bossHpTextEl = doc.getElementById('boss-hp-text');
  const driftBoostHudEl = doc.getElementById('drift-boost-hud');
  const driftBoostFillEl = doc.getElementById('drift-boost-fill');
  const driftBoostLabelEl = doc.getElementById('drift-boost-label');
  const foundCarPromptEl = doc.getElementById('found-car-prompt');
  const foundGunPromptEl = doc.getElementById('found-gun-prompt');
  const onboardingHintEl = doc.getElementById('onboarding-hint');
  const synergyBannerEl = doc.getElementById('synergy-banner');
  const synergyBannerTitleEl = doc.getElementById('synergy-banner-title');
  const synergyBannerDescEl = doc.getElementById('synergy-banner-desc');
  const shiftCompleteBannerEl = doc.getElementById('shift-complete-banner');
  const shiftCompleteBannerTitleEl = doc.getElementById('shift-complete-banner-title');
  const shiftCompleteBannerDescEl = doc.getElementById('shift-complete-banner-desc');
  const stickKnobEl = doc.getElementById('stick-knob');
  const driftEl = doc.getElementById('drift');
  const jumpEl = doc.getElementById('jump');
  const reticleEl = doc.getElementById('reticle');

  let latestCompass = null;
  let latestRadarBlips = [];
  let lastRadarRedrawMs = -Infinity;
  const domCache = Object.create(null);
  const setText = (el, key, val) => {
    if (el && domCache[key] !== val) {
      domCache[key] = val;
      el.textContent = val;
    }
  };
  const setHidden = (el, key, val) => {
    const next = Boolean(val);
    if (el && domCache[key] !== next) {
      domCache[key] = next;
      el.hidden = next;
    }
  };
  const setDataset = (el, key, dataKey, val) => {
    if (el && el.dataset && domCache[key] !== val) {
      domCache[key] = val;
      el.dataset[dataKey] = val;
    }
  };
  const setStyle = (el, key, prop, val) => {
    if (el && el.style && domCache[key] !== val) {
      domCache[key] = val;
      el.style[prop] = val;
    }
  };
  const heartCues = createHeartCueState();
  const synergyBanner = createSynergyBannerState();
  const shiftCompleteBanner = { active: null, remaining: 0 };

  function applySynergyBannerDom() {
    if (!synergyBannerEl) return;
    const active = synergyBanner.active;
    if (!active) {
      synergyBannerEl.hidden = true;
      return;
    }
    synergyBannerEl.hidden = false;
    synergyBannerEl.dataset.synergyId = active.id;
    if (synergyBannerTitleEl) synergyBannerTitleEl.textContent = `SYNERGY: ${active.name}`;
    if (synergyBannerDescEl) synergyBannerDescEl.textContent = active.description;
  }

  function applyShiftCompleteBannerDom() {
    if (!shiftCompleteBannerEl) return;
    const active = shiftCompleteBanner.active;
    if (!active) {
      shiftCompleteBannerEl.hidden = true;
      return;
    }
    shiftCompleteBannerEl.hidden = false;
    if (shiftCompleteBannerTitleEl) shiftCompleteBannerTitleEl.textContent = active.title;
    if (shiftCompleteBannerDescEl) shiftCompleteBannerDescEl.textContent = active.desc;
  }
  const _reticleVec = new THREE.Vector3();

  function applyHeartCueDom(visual) {
    const reduced = heartCues.reducedMotion ? 'true' : 'false';
    const low = visual.lowHealthActive ? 'true' : 'false';
    const flash = visual.flashKind ?? '';
    if (heartVignetteEl) {
      heartVignetteEl.dataset.flash = flash;
      heartVignetteEl.dataset.lowHealth = low;
      heartVignetteEl.dataset.reducedMotion = reduced;
      if (heartVignetteEl.style?.setProperty) {
        heartVignetteEl.style.setProperty('--heart-flash-opacity', visual.flashOpacity.toFixed(3));
        heartVignetteEl.style.setProperty('--heart-vignette-opacity', visual.vignetteOpacity.toFixed(3));
      } else if (heartVignetteEl.style) {
        heartVignetteEl.style['--heart-flash-opacity'] = visual.flashOpacity.toFixed(3);
        heartVignetteEl.style['--heart-vignette-opacity'] = visual.vignetteOpacity.toFixed(3);
      }
    }
    if (healthHudEl) {
      healthHudEl.dataset.heartCue = flash;
      healthHudEl.dataset.lowHealth = low;
      healthHudEl.dataset.reducedMotion = reduced;
    }
  }

  function updateHeartCues(state, dt = 0) {
    const visual = stepHeartCues(heartCues, dt, {
      screen: state?.menu?.screen ?? 'playing',
      driving: Boolean(state?.driving),
      hearts: state?.player?.hearts ?? 0,
      reducedMotion: Boolean(state?.settings?.reducedMotion),
    });
    applyHeartCueDom(visual);
    if ((state?.menu?.screen ?? 'playing') === 'playing') {
      stepSynergyBanner(synergyBanner, dt);
      if (shiftCompleteBanner.active && Number.isFinite(dt) && dt > 0) {
        shiftCompleteBanner.remaining = Math.max(0, shiftCompleteBanner.remaining - dt);
        if (shiftCompleteBanner.remaining <= 0) shiftCompleteBanner.active = null;
      }
    }
    applySynergyBannerDom();
    applyShiftCompleteBannerDom();
    return visual;
  }

  function renderRadar(blips) {
    if (!radarCtx || !radarCanvasEl) return;
    const w = radarCanvasEl.width;
    const h = radarCanvasEl.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(cx, cy) - 6;
    radarCtx.clearRect(0, 0, w, h);
    radarCtx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    radarCtx.lineWidth = 1;
    radarCtx.beginPath();
    radarCtx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    radarCtx.stroke();
    radarCtx.beginPath();
    radarCtx.moveTo(cx - r, cy);
    radarCtx.lineTo(cx + r, cy);
    radarCtx.moveTo(cx, cy - r);
    radarCtx.lineTo(cx, cy + r);
    radarCtx.stroke();
    for (const b of blips) {
      const spec = getZombieSpec(b.type);
      const bx = cx + b.nx * r;
      const by = cy + b.ny * r;
      const rad = spec?.radarRadius ?? 2.8;
      const shape = b.shape ?? spec?.radarShape ?? 'circle';
      radarCtx.fillStyle = b.color ?? spec?.radarColor ?? '#f87171';
      radarCtx.beginPath();
      if (shape === 'crown') {
        // Distinct gold Boss crown silhouette drawn on top of ordinary threat blips.
        radarCtx.moveTo(bx - rad * 1.05, by + rad * 0.72);
        radarCtx.lineTo(bx - rad * 1.15, by - rad * 0.55);
        radarCtx.lineTo(bx - rad * 0.42, by + rad * 0.05);
        radarCtx.lineTo(bx, by - rad * 1.05);
        radarCtx.lineTo(bx + rad * 0.42, by + rad * 0.05);
        radarCtx.lineTo(bx + rad * 1.15, by - rad * 0.55);
        radarCtx.lineTo(bx + rad * 1.05, by + rad * 0.72);
        radarCtx.closePath();
        radarCtx.fill();
        radarCtx.strokeStyle = '#0e1626';
        radarCtx.lineWidth = 1.4;
        radarCtx.stroke();
        continue;
      } else if (shape === 'triangle') {
        radarCtx.moveTo(bx, by - rad * 1.15);
        radarCtx.lineTo(bx + rad, by + rad * 0.9);
        radarCtx.lineTo(bx - rad, by + rad * 0.9);
        radarCtx.closePath();
      } else if (shape === 'diamond') {
        radarCtx.moveTo(bx, by - rad * 1.15);
        radarCtx.lineTo(bx + rad, by);
        radarCtx.lineTo(bx, by + rad * 1.15);
        radarCtx.lineTo(bx - rad, by);
        radarCtx.closePath();
      } else if (shape === 'starburst') {
        const spikes = 8;
        const inner = rad * 0.48;
        for (let s = 0; s < spikes * 2; s++) {
          const ang = (s * Math.PI) / spikes - Math.PI / 2;
          const dist = s % 2 === 0 ? rad * 1.2 : inner;
          const sx = bx + Math.cos(ang) * dist;
          const sy = by + Math.sin(ang) * dist;
          if (s === 0) radarCtx.moveTo(sx, sy);
          else radarCtx.lineTo(sx, sy);
        }
        radarCtx.closePath();
      } else if (shape === 'square') {
        radarCtx.rect(bx - rad * 0.85, by - rad * 0.85, rad * 1.7, rad * 1.7);
      } else {
        radarCtx.arc(bx, by, rad, 0, Math.PI * 2);
      }
      radarCtx.fill();
    }
    radarCtx.fillStyle = '#ffffff';
    radarCtx.beginPath();
    radarCtx.moveTo(cx, cy - 5);
    radarCtx.lineTo(cx + 4, cy + 4);
    radarCtx.lineTo(cx - 4, cy + 4);
    radarCtx.closePath();
    radarCtx.fill();
  }

  function updateHud(state, nowMs = performance.now()) {
    if (state?.menu && state.menu.screen !== 'playing') return;
    const activePos = state.driving ? state.activeCar.pos : state.player.pos;
    if (debugLineEl && !debugLineEl.hidden && debugLineEl.style?.display !== 'none') {
      const carOnRoad = state.driving
        ? (typeof state.activeCar.onRoad === 'boolean'
            ? state.activeCar.onRoad
            : isOnRoad(state.planet.layout, state.activeCar.pos, state.planet.radius))
        : undefined;
      setText(
        debugLineEl,
        'debugLine',
        planetDebugLine({
          driving: state.driving,
          distFromStart: greatCircleDistance(state.planet.startPos, activePos, state.planet.radius),
          speed: state.driving ? Math.hypot(state.activeCar.vf, state.activeCar.vl) : 0,
          onRoad: carOnRoad,
        }),
      );
    }
    if (deliveryHudEl && state.deliveryState?.current) {
      const d = state.deliveryState.current;
      setDataset(deliveryHudEl, 'delPhaseData', 'phase', d.phase);
      setDataset(deliveryHudEl, 'delModData', 'modifier', d.modifier ?? 'plain');
      setText(deliveryPhaseEl, 'delPhaseText', d.phase === 'pickup' ? 'PICK UP' : 'DELIVER');
      setText(deliveryTextEl, 'delText', deliveryHudText(d));
      const badge = formatDeliveryModifierBadge(d);
      const streakHud = formatHotStreakHud(state.deliveryState.hotStreak ?? 0);
      setHidden(deliveryBadgesEl, 'delBadgesHidden', !badge && !streakHud);
      if (deliveryModifierBadgeEl) {
        if (badge) {
          setHidden(deliveryModifierBadgeEl, 'delModHidden', false);
          setDataset(deliveryModifierBadgeEl, 'delModBadgeData', 'modifier', badge.modifier);
          setText(deliveryModifierBadgeEl, 'delModBadgeText', badge.text);
        } else {
          setHidden(deliveryModifierBadgeEl, 'delModHidden', true);
          setDataset(deliveryModifierBadgeEl, 'delModBadgeData', 'modifier', '');
          setText(deliveryModifierBadgeEl, 'delModBadgeText', '');
        }
      }
      if (hotStreakPillEl) {
        if (streakHud) {
          setHidden(hotStreakPillEl, 'streakHidden', false);
          setText(hotStreakPillEl, 'streakText', streakHud.text);
        } else {
          setHidden(hotStreakPillEl, 'streakHidden', true);
          setText(hotStreakPillEl, 'streakText', '');
        }
      }
      if (d.phase === 'dropoff') {
        const freshness = d.freshness ?? 1;
        const pct = Math.round(freshness * 100);
        const pctStr = `${pct}%`;
        setStyle(freshnessFillEl, 'freshWidth', 'width', pctStr);
        setDataset(
          freshnessFillEl,
          'freshLevel',
          'level',
          freshness > STARS_FRESH_THRESHOLD ? 'high' : freshness > 0.4 ? 'mid' : 'low',
        );
        setText(freshnessPctEl, 'freshPct', pctStr);
      }
    }
    if (state.deliveryState) {
      setText(cashReadoutEl, 'cash', `$${state.deliveryState.cash}`);
      setText(starsReadoutEl, 'stars', `★ ${state.metaState.stars}`);
    }
    if (healthHudEl) {
      const healthHud = formatHealthHud({
        driving: state.driving,
        player: state.player,
        car: state.activeCar,
      });
      setDataset(healthHudEl, 'healthMode', 'mode', healthHud.mode);
      if (healthHud.mode === 'hearts') {
        if (heartsRowEl && heartEls.length !== healthHud.max) {
          heartsRowEl.innerHTML = '';
          heartEls = [];
          for (let i = 0; i < healthHud.max; i++) {
            const span = doc.createElement('span');
            span.className = 'heart';
            span.textContent = '♥';
            heartsRowEl.appendChild(span);
            heartEls.push(span);
          }
          domCache.heartsFilled = -1;
        }
        if (domCache.heartsFilled !== healthHud.current) {
          domCache.heartsFilled = healthHud.current;
          for (let i = 0; i < heartEls.length; i++) {
            heartEls[i].classList.toggle('filled', i < healthHud.current);
          }
        }
      } else {
        const pct = Math.round(healthHud.fraction * 100);
        setStyle(carHealthFillEl, 'carHpWidth', 'width', `${pct}%`);
        setDataset(
          carHealthFillEl,
          'carHpLevel',
          'level',
          healthHud.fraction > 0.5 ? 'high' : healthHud.fraction > 0.25 ? 'mid' : 'low',
        );
        setText(carHealthTextEl, 'carHpText', healthHud.text);
      }
    }
    if (state.progression) {
      const lvlHud = formatLevelHud(state.progression);
      setText(levelLabelEl, 'lvlLabel', lvlHud.label);
      setStyle(levelFillEl, 'lvlWidth', 'width', `${Math.round(lvlHud.fraction * 100)}%`);
      setText(levelTextEl, 'lvlText', lvlHud.text);
    }
    if (gunNameEl) {
      setText(gunNameEl, 'gunName', formatGunHud(state.shopState).text);
    }
    const target = activeDeliveryTarget(state.deliveryState?.current ?? null);
    if (target) {
      const compass = computeCompass(activePos, state.viewForward, target.pos, state.planet.radius);
      const screen = compassScreenPosition(compass.bearing, win.innerWidth, win.innerHeight);
      const distanceText = formatDistance(compass.distance);
      latestCompass = { ...compass, distanceText, screen };
      if (compassHudEl) {
        setDataset(compassHudEl, 'compPhase', 'phase', target.kind);
        setDataset(compassHudEl, 'compMod', 'modifier', target.modifier ?? 'plain');
        setStyle(compassHudEl, 'compLeft', 'left', `${screen.x}px`);
        setStyle(compassHudEl, 'compTop', 'top', `${screen.y}px`);
      }
      if (compassArrowEl) {
        setStyle(compassArrowEl, 'compRot', 'transform', `rotate(${screen.angleRad}rad)`);
      }
      setText(compassDistEl, 'compDist', distanceText);
    } else {
      latestCompass = null;
    }
    if (dinnerRushBannerEl) {
      const rushHud = formatDinnerRushHud(state.runEvents);
      setHidden(dinnerRushBannerEl, 'rushHidden', !rushHud.visible);
      setDataset(dinnerRushBannerEl, 'rushMode', 'mode', rushHud.mode);
      setText(dinnerRushTextEl, 'rushText', rushHud.text);
    }
    if (bossHudEl) {
      const bossHud = formatBossHud(state.zombieSwarm, activePos, state.planet.radius);
      setHidden(bossHudEl, 'bossHidden', !bossHud.visible);
      if (bossHud.visible) {
        setText(bossNameEl, 'bossName', bossHud.name);
        setStyle(bossHpFillEl, 'bossHpWidth', 'width', `${Math.round(bossHud.fraction * 100)}%`);
        setText(bossHpTextEl, 'bossHpText', bossHud.text);
      }
    }
    if (driftBoostHudEl) {
      const boostHud = formatDriftBoostHud(state.activeCar, state.driving);
      setHidden(driftBoostHudEl, 'boostHidden', !boostHud.visible);
      setDataset(driftBoostHudEl, 'boostMode', 'mode', boostHud.mode);
      setDataset(driftBoostHudEl, 'boostTier', 'tier', String(boostHud.tier));
      setStyle(driftBoostFillEl, 'boostWidth', 'width', `${Math.round(boostHud.fraction * 100)}%`);
      setText(driftBoostLabelEl, 'boostLabel', boostHud.label);
    }
    if (nowMs - lastRadarRedrawMs >= RADAR_REDRAW_INTERVAL_MS) {
      lastRadarRedrawMs = nowMs;
      latestRadarBlips = computeRadarBlips(activePos, state.viewForward, state.zombieSwarm.zombies, {
        range: RADAR_RANGE,
        radius: state.planet.radius,
      });
      renderRadar(latestRadarBlips);
    }
  }

  function updatePromptsAndTouchHud(state, backend, activeBackend, touchState) {
    const nearbyFoundGun =
      state.menu.screen === 'playing'
        ? findNearbyFoundGun(
            state.foundGunsState,
            { driving: state.driving, player: state.player, car: state.activeCar },
            { planetRadius: state.planet.radius },
          )
        : null;
    const nearEnterableCar = Boolean(
      findNearestEnterableCar(state.player, state.cars, ENTER_RADIUS, state.planet.radius),
    );
    const desktopActionLabel =
      activeBackend === 'desktop'
        ? getPrimaryKeyLabel(state.settings?.keybindings, 'action')
        : undefined;
    const actionDecision = resolveFoundGunAction({
      driving: state.driving,
      nearbyFoundGun,
      shopState: state.shopState,
      nearEnterableCar,
      lastDrivingSwapSpotId: state.lastDrivingSwapSpotId,
      backend: activeBackend,
      actionLabel: desktopActionLabel,
    });
    if (state.menu.screen === 'playing') {
      state.lastDrivingSwapSpotId = actionDecision.nextLastDrivingSwapSpotId;
    }
    const foundGunPrompt = actionDecision.prompt;

    if (actionEl) {
      actionEl.style.display =
        backend.showActionButton && actionDecision.action !== 'none' ? 'block' : 'none';
      actionEl.textContent = actionDecision.label || (state.driving ? 'Exit' : 'Enter');
    }

    if (foundGunPromptEl) {
      if (foundGunPrompt) {
        foundGunPromptEl.hidden = false;
        foundGunPromptEl.textContent = foundGunPrompt.text;
      } else {
        foundGunPromptEl.hidden = true;
      }
    }

    if (foundCarPromptEl) {
      const nearbyPrompt =
        !foundGunPrompt && !state.driving && state.menu.screen === 'playing'
          ? formatNearbyCarPrompt(state.player, state.cars, { planetRadius: state.planet.radius })
          : null;
      if (nearbyPrompt) {
        foundCarPromptEl.hidden = false;
        const hint = nearbyPrompt.canEnter
          ? formatActionHint('enterCar', activeBackend, { keybindings: state.settings?.keybindings })
          : '';
        const enterHint = hint ? ` · ${hint}` : '';
        foundCarPromptEl.textContent = `${nearbyPrompt.text}${enterHint}`;
      } else {
        foundCarPromptEl.hidden = true;
      }
    }

    if (stickKnobEl) {
      const travel = state.settings?.touchSize === 'large' ? 42 : 36;
      stickKnobEl.style.transform = `translate(${touchState.moveX * travel}px, ${-touchState.moveZ * travel}px)`;
    }
    if (driftEl) {
      const hasDash = !state.driving && (state.progression?.perks?.quickDash ?? 0) >= 1;
      driftEl.style.display = state.driving || hasDash ? 'block' : 'none';
      driftEl.textContent = state.driving ? 'DRIFT' : 'DASH';
    }
    if (jumpEl) jumpEl.style.display = state.driving ? 'none' : 'block';

    if (onboardingHintEl) {
      const delivery = state.deliveryState?.current ?? null;
      const activeTarget = activeDeliveryTarget(delivery);
      const activePos = state.driving ? state.activeCar?.pos : state.player?.pos;
      const distanceToTarget =
        activeTarget?.pos && activePos
          ? greatCircleDistance(activePos, activeTarget.pos, state.planet.radius)
          : Infinity;
      const hint = evaluateOnboardingHint(
        {
          screen: state.menu?.screen,
          backend: activeBackend,
          driving: state.driving,
          deliveryPhase: delivery?.phase ?? null,
          deliveriesCompleted: state.deliveryState?.completedCount ?? 0,
          distanceDriven: state.runDistanceDriven ?? 0,
          distanceToTarget,
          driftBoostTriggered:
            Boolean(state.activeCar?.lastBoostTriggered) ||
            (state.activeCar?.boostTimer ?? 0) > 0 ||
            (state.activeCar?.boostTier ?? 0) > 0,
        },
        state.settings,
        { storage },
      );
      onboardingHintEl.hidden = !hint.visible;
      onboardingHintEl.dataset.hintStep = hint.stepId ?? '';
      onboardingHintEl.textContent = hint.visible ? hint.text : '';
    }
  }

  function updateReticle(state, backend, camera, activeBackend = null) {
    if (!reticleEl) return;
    const showReticle = state.menu.screen === 'playing' && state.gun.reloadTimer === 0;
    if (!showReticle) {
      reticleEl.style.display = 'none';
      return;
    }
    const rBody = state.driving ? state.activeCar : state.player;
    const rOrigin = state.driving
      ? state.activeCar.pos
      : muzzleOriginOnSphere(state.player, state.planet.radius);
    const rAim = resolveGunAimOnSphere(
      backend.commands(),
      rBody,
      rBody.pos,
      state.liveTargets,
      state.viewForward,
      state.planet.radius,
      { aimAssist: state.settings?.aimAssist !== false, backend: activeBackend },
    );
    const rSpherePos = rAim.targetPos ?? reticlePointOnSphere(rOrigin, rAim.dir);
    const rAlt = rAim.source === 'cursor' ? 0 : MUZZLE_HEIGHT;
    const rWorld = terrainSurfacePoint(state.planet.terrain, rSpherePos, rAlt);
    _reticleVec.set(rWorld.x, rWorld.y, rWorld.z);
    const v = _reticleVec.project(camera);
    if (v.z < 1) {
      reticleEl.style.left = `${(v.x * 0.5 + 0.5) * win.innerWidth}px`;
      reticleEl.style.top = `${(-v.y * 0.5 + 0.5) * win.innerHeight}px`;
      reticleEl.style.display = 'block';
      reticleEl.classList.toggle('hot', rayTargetHitOnSphere(rOrigin, rAim.dir, state.liveTargets));
    } else {
      reticleEl.style.display = 'none';
    }
  }

  return {
    renderRadar,
    updateHud,
    updatePromptsAndTouchHud,
    updateReticle,
    updateHeartCues,
    triggerHeartLoss() {
      triggerHeartLossCue(heartCues);
    },
    triggerHeartRefill() {
      triggerHeartRefillCue(heartCues);
    },
    resetHeartCues() {
      resetHeartCues(heartCues);
      resetSynergyBanner(synergyBanner);
      shiftCompleteBanner.active = null;
      shiftCompleteBanner.remaining = 0;
      applyHeartCueDom({ flashKind: null, flashOpacity: 0, vignetteOpacity: 0, lowHealthActive: false });
      applySynergyBannerDom();
      applyShiftCompleteBannerDom();
    },
    triggerSynergyBanner(synergy) {
      triggerSynergyBanner(synergyBanner, synergy);
      applySynergyBannerDom();
    },
    triggerShiftCompleteBanner(payload = {}) {
      const bonus = Math.max(0, Math.floor(Number(payload.bonusStars) || 5));
      const reasonText = payload.reason === 'time' ? '12:00 Survived' : '10 Deliveries';
      shiftCompleteBanner.active = {
        title: 'SHIFT COMPLETE!',
        desc: `${reasonText} · +${bonus} ★ Bonus · Entering Overtime!`,
      };
      shiftCompleteBanner.remaining = SHIFT_COMPLETE_BANNER_DURATION;
      applyShiftCompleteBannerDom();
    },
    getSynergyBannerState() {
      return { active: synergyBanner.active, remaining: synergyBanner.remaining, queued: synergyBanner.queue.length };
    },
    getHeartCueState() {
      return { ...heartCues };
    },
    getLatestCompass() {
      return latestCompass;
    },
    getLatestRadarBlips() {
      return latestRadarBlips;
    },
  };
}
