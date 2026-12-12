// In-run HUD renderer: delivery/freshness, wallet, hearts/car health, driver level,
// equipped gun, compass, radar, contextual action/car/found-gun prompts, touch stick
// visuals, and projected reticle (tickets #33, #47, #48, #50, #51, #83, #114).
import * as THREE from 'three';
import { ENTER_RADIUS, findNearestEnterableCar } from '../game/carModel.js';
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
import { RADAR_RANGE, ZOMBIE_TYPES, computeRadarBlips } from '../game/zombies.js';
import { resolveGunAimOnSphere } from '../input/aim.js';
import { formatActionHint } from '../input/inputManager.js';
import { getPrimaryKeyLabel } from '../input/keybindings.js';
import { compassScreenPosition, computeCompass, formatDistance } from './navigation.js';
import { rayTargetHitOnSphere, reticlePointOnSphere } from './reticle.js';

export function createHud({ doc = document, win = globalThis } = {}) {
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
  const heartsRowEl = doc.getElementById('hearts-row');
  let heartEls = Array.from(doc.querySelectorAll('#hearts-row .heart'));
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
  const foundCarPromptEl = doc.getElementById('found-car-prompt');
  const foundGunPromptEl = doc.getElementById('found-gun-prompt');
  const stickKnobEl = doc.getElementById('stick-knob');
  const driftEl = doc.getElementById('drift');
  const jumpEl = doc.getElementById('jump');
  const reticleEl = doc.getElementById('reticle');

  let latestCompass = null;
  let latestRadarBlips = [];
  const _reticleVec = new THREE.Vector3();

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
      const spec = ZOMBIE_TYPES[b.type];
      const bx = cx + b.nx * r;
      const by = cy + b.ny * r;
      radarCtx.fillStyle = spec?.radarColor ?? '#f87171';
      radarCtx.beginPath();
      radarCtx.arc(bx, by, spec?.radarRadius ?? 2.8, 0, Math.PI * 2);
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

  function updateHud(state) {
    const activePos = state.driving ? state.activeCar.pos : state.player.pos;
    if (debugLineEl) {
      debugLineEl.textContent = planetDebugLine({
        driving: state.driving,
        distFromStart: greatCircleDistance(state.planet.startPos, activePos, state.planet.radius),
        speed: state.driving ? Math.hypot(state.activeCar.vf, state.activeCar.vl) : 0,
        onRoad: state.driving
          ? isOnRoad(state.planet.layout, state.activeCar.pos, state.planet.radius)
          : undefined,
      });
    }
    if (deliveryHudEl && state.deliveryState?.current) {
      const d = state.deliveryState.current;
      deliveryHudEl.dataset.phase = d.phase;
      deliveryHudEl.dataset.modifier = d.modifier ?? 'plain';
      if (deliveryPhaseEl) deliveryPhaseEl.textContent = d.phase === 'pickup' ? 'PICK UP' : 'DELIVER';
      if (deliveryTextEl) deliveryTextEl.textContent = deliveryHudText(d);
      const badge = formatDeliveryModifierBadge(d);
      const streakHud = formatHotStreakHud(state.deliveryState.hotStreak ?? 0);
      if (deliveryBadgesEl) {
        deliveryBadgesEl.hidden = !badge && !streakHud;
      }
      if (deliveryModifierBadgeEl) {
        if (badge) {
          deliveryModifierBadgeEl.hidden = false;
          deliveryModifierBadgeEl.dataset.modifier = badge.modifier;
          deliveryModifierBadgeEl.textContent = badge.text;
        } else {
          deliveryModifierBadgeEl.hidden = true;
          deliveryModifierBadgeEl.dataset.modifier = '';
          deliveryModifierBadgeEl.textContent = '';
        }
      }
      if (hotStreakPillEl) {
        if (streakHud) {
          hotStreakPillEl.hidden = false;
          hotStreakPillEl.textContent = streakHud.text;
        } else {
          hotStreakPillEl.hidden = true;
          hotStreakPillEl.textContent = '';
        }
      }
      if (d.phase === 'dropoff') {
        const freshness = d.freshness ?? 1;
        const pct = Math.round(freshness * 100);
        if (freshnessFillEl) {
          freshnessFillEl.style.width = `${pct}%`;
          freshnessFillEl.dataset.level =
            freshness > STARS_FRESH_THRESHOLD ? 'high' : freshness > 0.4 ? 'mid' : 'low';
        }
        if (freshnessPctEl) freshnessPctEl.textContent = `${pct}%`;
      }
    }
    if (state.deliveryState) {
      if (cashReadoutEl) cashReadoutEl.textContent = `$${state.deliveryState.cash}`;
      if (starsReadoutEl) starsReadoutEl.textContent = `★ ${state.metaState.stars}`;
    }
    if (healthHudEl) {
      const healthHud = formatHealthHud({
        driving: state.driving,
        player: state.player,
        car: state.activeCar,
      });
      healthHudEl.dataset.mode = healthHud.mode;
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
        }
        for (let i = 0; i < heartEls.length; i++) {
          heartEls[i].classList.toggle('filled', i < healthHud.current);
        }
      } else {
        const pct = Math.round(healthHud.fraction * 100);
        if (carHealthFillEl) {
          carHealthFillEl.style.width = `${pct}%`;
          carHealthFillEl.dataset.level =
            healthHud.fraction > 0.5 ? 'high' : healthHud.fraction > 0.25 ? 'mid' : 'low';
        }
        if (carHealthTextEl) carHealthTextEl.textContent = healthHud.text;
      }
    }
    if (state.progression) {
      const lvlHud = formatLevelHud(state.progression);
      if (levelLabelEl) levelLabelEl.textContent = lvlHud.label;
      if (levelFillEl) levelFillEl.style.width = `${Math.round(lvlHud.fraction * 100)}%`;
      if (levelTextEl) levelTextEl.textContent = lvlHud.text;
    }
    if (gunNameEl) {
      gunNameEl.textContent = formatGunHud(state.shopState).text;
    }
    const target = activeDeliveryTarget(state.deliveryState?.current ?? null);
    if (target) {
      const compass = computeCompass(activePos, state.viewForward, target.pos, state.planet.radius);
      const screen = compassScreenPosition(compass.bearing, win.innerWidth, win.innerHeight);
      const distanceText = formatDistance(compass.distance);
      latestCompass = { ...compass, distanceText, screen };
      if (compassHudEl) {
        compassHudEl.dataset.phase = target.kind;
        compassHudEl.dataset.modifier = target.modifier ?? 'plain';
        compassHudEl.style.left = `${screen.x}px`;
        compassHudEl.style.top = `${screen.y}px`;
      }
      if (compassArrowEl) {
        compassArrowEl.style.transform = `rotate(${screen.angleRad}rad)`;
      }
      if (compassDistEl) {
        compassDistEl.textContent = distanceText;
      }
    } else {
      latestCompass = null;
    }
    latestRadarBlips = computeRadarBlips(activePos, state.viewForward, state.zombieSwarm.zombies, {
      range: RADAR_RANGE,
      radius: state.planet.radius,
    });
    renderRadar(latestRadarBlips);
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
    if (driftEl) driftEl.style.display = state.driving ? 'block' : 'none';
    if (jumpEl) jumpEl.style.display = state.driving ? 'none' : 'block';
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
    getLatestCompass() {
      return latestCompass;
    },
    getLatestRadarBlips() {
      return latestRadarBlips;
    },
  };
}
