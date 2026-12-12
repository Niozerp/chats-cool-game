import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_CAR_STATS, createCarOnSphere } from '../src/game/carModel.js';
import { createPlayerOnSphere } from '../src/game/player.js';
import {
  SETTINGS_STORAGE_KEY,
  createCameraShake,
  detectSystemReducedMotion,
  loadSettings,
  setReducedMotionEnabled,
} from '../src/game/settings.js';
import { PLANET_RADIUS } from '../src/game/sphere.js';
import { buildRunSummary } from '../src/game/metaProgression.js';
import { createRunState } from '../src/game/runState.js';
import { createCameraRig } from '../src/render/cameraRig.js';
import { createModals } from '../src/ui/modals.js';
import { formatShiftReceipt } from '../src/ui/shiftReceipt.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
  };
}

function makeMatchMediaWin(reducedMatches) {
  return {
    matchMedia: (query) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? Boolean(reducedMatches) : false,
    }),
  };
}

describe('Reduced Motion default and persistence (ticket #131)', () => {
  it('defaults reducedMotion from prefers-reduced-motion when unset and respects explicit saved choice', () => {
    const reduceWin = makeMatchMediaWin(true);
    const normalWin = makeMatchMediaWin(false);

    expect(detectSystemReducedMotion(reduceWin)).toBe(true);
    expect(detectSystemReducedMotion(normalWin)).toBe(false);

    // Unset in storage -> follows system preference
    const emptyStorage = makeMemoryStorage();
    expect(loadSettings(emptyStorage, { win: reduceWin }).reducedMotion).toBe(true);
    expect(loadSettings(emptyStorage, { win: normalWin }).reducedMotion).toBe(false);

    // Stored blob missing reducedMotion field -> follows system preference
    const partialStorage = makeMemoryStorage({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, sound: false }),
    });
    const partialLoaded = loadSettings(partialStorage, { win: reduceWin });
    expect(partialLoaded.reducedMotion).toBe(true);
    expect(partialLoaded.sound).toBe(false);

    // Explicit user override persists in orbit_eats_settings_v2 and wins over OS preference
    const settings = loadSettings(emptyStorage, { win: reduceWin });
    expect(setReducedMotionEnabled(settings, false, emptyStorage)).toBe(false);
    expect(JSON.parse(emptyStorage.getItem(SETTINGS_STORAGE_KEY)).reducedMotion).toBe(false);
    expect(loadSettings(emptyStorage, { win: reduceWin }).reducedMotion).toBe(false);

    expect(setReducedMotionEnabled(settings, true, emptyStorage)).toBe(true);
    expect(loadSettings(emptyStorage, { win: normalWin }).reducedMotion).toBe(true);
  });
});

describe('Title screen live 3D Planet diorama camera (ticket #131)', () => {
  const ORIGIN = { x: 0, y: 1, z: 0 };
  const FORWARD = { x: 0, y: 0, z: 1 };

  function makeDioramaRig(reducedMotion = false) {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
    const scene = { fog: { near: 10, far: 100 } };
    const rig = createCameraRig({ camera, scene });
    const car = createCarOnSphere(ORIGIN, FORWARD, BASE_CAR_STATS);
    const player = createPlayerOnSphere(ORIGIN, FORWARD);
    const state = {
      driving: true,
      activeCar: car,
      player,
      viewForward: { ...FORWARD },
      planet: { radius: PLANET_RADIUS, terrain: null },
      cameraShake: createCameraShake(),
      settings: { cameraShake: true, reducedMotion },
      menu: { screen: 'title' },
    };
    return { camera, rig, state };
  }

  it('orbits gently around the live Planet on title screen and eases into chase on play', () => {
    const { camera, rig, state } = makeDioramaRig(false);
    rig.updateCamera(state, 'desktop', 1 / 60);
    const firstPos = camera.position.clone();
    const firstState = rig.getCameraState();
    expect(firstState.mode).toBe('titleDiorama');
    expect(firstState.dist).toBeGreaterThan(15);
    expect(firstState.height).toBeGreaterThan(10);

    for (let i = 0; i < 60; i++) rig.updateCamera(state, 'desktop', 1 / 60);
    const afterPos = camera.position.clone();
    const afterState = rig.getCameraState();
    expect(afterState.titleOrbitAngle).toBeGreaterThan(firstState.titleOrbitAngle);
    expect(afterPos.distanceTo(firstPos)).toBeGreaterThan(1.0);

    // Switching to playing eases smoothly from diorama offset into chase offset
    state.menu.screen = 'playing';
    rig.updateCamera(state, 'desktop', 0.05);
    const mid = rig.getCameraState();
    expect(mid.mode).toBe('chase');
    expect(mid.dist).toBeLessThan(afterState.dist);
    expect(mid.dist).toBeGreaterThan(12);
  });

  it('holds a static heroic vantage on title screen when Reduced Motion is enabled', () => {
    const { camera, rig, state } = makeDioramaRig(true);
    rig.updateCamera(state, 'desktop', 1 / 60);
    const firstPos = camera.position.clone();
    const firstAngle = rig.getCameraState().titleOrbitAngle;

    for (let i = 0; i < 90; i++) rig.updateCamera(state, 'desktop', 1 / 60);
    expect(rig.getCameraState().mode).toBe('titleDiorama');
    expect(rig.getCameraState().titleOrbitAngle).toBeCloseTo(firstAngle, 6);
    expect(camera.position.distanceTo(firstPos)).toBeLessThan(1e-5);
  });
});

describe('Shift Receipt formatting (ticket #131)', () => {
  it('formats Shift Complete victory, Overtime, and Run Ended receipts with Milestones', () => {
    const victorySummary = buildRunSummary({
      deliveriesCompleted: 10,
      bestHotStreak: 5,
      distanceDriven: 4250,
      zombiesDestroyed: 88,
      bossesDefeated: 2,
      cashEarned: 1350,
      driverLevel: 8,
      starsEarned: 22,
      milestoneStarsEarned: 5,
      newlyUnlockedMilestones: [
        { id: 'shiftVeteran', name: 'Shift Veteran', stars: 5, callout: 'Shift Veteran (+5 ★)' },
      ],
      causeOfDeath: 'shiftComplete',
      victory: true,
      shiftCompleted: true,
      overtimeTime: 0,
    });
    expect(victorySummary.items).toHaveLength(7);
    expect(victorySummary.bestHotStreak).toBe(5);

    const victoryReceipt = formatShiftReceipt(victorySummary);
    expect(victoryReceipt.title).toBe('Shift Complete!');
    expect(victoryReceipt.stamp).toBe('SHIFT COMPLETE');
    expect(victoryReceipt.statusVariant).toBe('victory');
    expect(victoryReceipt.rows.find((r) => r.key === 'deliveriesCompleted')?.value).toBe('10');
    expect(victoryReceipt.rows.find((r) => r.key === 'bestHotStreak')?.value).toBe('5x');
    expect(victoryReceipt.rows.find((r) => r.key === 'bossesDefeated')?.value).toBe('2');
    expect(victoryReceipt.rows.find((r) => r.key === 'cashEarned')?.value).toBe('$1350');
    expect(victoryReceipt.rows.find((r) => r.key === 'starsEarned')?.value).toBe('★ 22');
    expect(victoryReceipt.milestones).toHaveLength(1);
    expect(victoryReceipt.milestones[0].text).toContain('Shift Veteran');

    const overtimeSummary = buildRunSummary({
      deliveriesCompleted: 14,
      bestHotStreak: 3,
      bossesDefeated: 1,
      overtimeTime: 125,
      shiftCompleted: true,
      causeOfDeath: 'brute',
      starsEarned: 18,
    });
    const otReceipt = formatShiftReceipt(overtimeSummary);
    expect(otReceipt.stamp).toBe('OVERTIME +2:05');
    expect(otReceipt.statusVariant).toBe('overtime');
    expect(otReceipt.rows.find((r) => r.key === 'overtimeTime')?.value).toBe('2:05');

    const lossSummary = buildRunSummary({
      deliveriesCompleted: 2,
      bestHotStreak: 0,
      zombiesDestroyed: 12,
      cashEarned: 90,
      starsEarned: 1,
      causeOfDeath: 'runner',
    });
    const lossReceipt = formatShiftReceipt(lossSummary);
    expect(lossReceipt.title).toBe('Run Over');
    expect(lossReceipt.stamp).toBe('RUN ENDED');
    expect(lossReceipt.statusVariant).toBe('ended');
    expect(lossReceipt.rows.find((r) => r.key === 'causeOfDeath')?.value).toBe('Caught by a Runner');
    expect(lossReceipt.milestones).toEqual([]);
  });
});

function createFakeEl(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName: 'DIV',
    type: '',
    hidden: false,
    disabled: false,
    textContent: '',
    className: '',
    value: '',
    dataset: {},
    style: {},
    children: [],
    focused: 0,
    blurred: 0,
    classList: {
      add(...ks) {
        for (const k of ks) classes.add(k);
      },
      remove(...ks) {
        for (const k of ks) classes.delete(k);
      },
      toggle(k, force) {
        if (force === undefined) {
          if (classes.has(k)) classes.delete(k);
          else classes.add(k);
        } else if (force) classes.add(k);
        else classes.delete(k);
      },
      contains(k) {
        return classes.has(k);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    click() {
      this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    focus() {
      this.focused += 1;
    },
    blur() {
      this.blurred += 1;
    },
  };
  Object.defineProperty(el, 'innerHTML', {
    get: () => '',
    set: (v) => {
      if (v === '') el.children = [];
    },
  });
  return el;
}

function collectText(node) {
  if (!node) return '';
  return [node.textContent || '', ...(node.children || []).map(collectText)].join(' ').trim();
}

describe('4-tab Settings modal, Reduced Motion DOM sync & Shift Receipt UI (ticket #131)', () => {
  it('switches 4 Settings tabs with ARIA state, toggles Reduced Motion with body dataset sync, and renders Shift Receipt', () => {
    const storage = makeMemoryStorage();
    const els = new Map();
    for (const id of [
      'title-screen',
      'settings-screen',
      'settings-tabs',
      'settings-tab-audio',
      'settings-tab-graphics',
      'settings-tab-controls',
      'settings-tab-data',
      'settings-panel-audio',
      'settings-panel-graphics',
      'settings-panel-controls',
      'settings-panel-data',
      'setting-reduced-motion',
      'setting-shake',
      'run-over-screen',
      'shift-receipt',
      'run-over-stamp',
      'run-over-title',
      'run-over-list',
      'run-over-milestones',
      'run-over-title-btn',
    ]) {
      els.set(id, createFakeEl(id));
    }
    els.get('settings-tab-audio').dataset.settingsTab = 'audio';
    els.get('settings-tab-graphics').dataset.settingsTab = 'graphics';
    els.get('settings-tab-controls').dataset.settingsTab = 'controls';
    els.get('settings-tab-data').dataset.settingsTab = 'data';

    const tabEls = [
      els.get('settings-tab-audio'),
      els.get('settings-tab-graphics'),
      els.get('settings-tab-controls'),
      els.get('settings-tab-data'),
    ];
    const fakeDoc = {
      body: { dataset: {} },
      getElementById: (id) => els.get(id) ?? null,
      querySelectorAll: (sel) => (sel === '[data-settings-tab]' ? tabEls : []),
      createElement: (tag) => {
        const node = createFakeEl();
        node.tagName = String(tag || 'div').toUpperCase();
        return node;
      },
    };
    const fakeWin = { addEventListener() {} };
    const state = createRunState({
      seed: 13101,
      settings: loadSettings(storage, { win: makeMatchMediaWin(false) }),
    });
    let leftToTitle = 0;
    const actions = {
      leaveToTitle() {
        leftToTitle += 1;
      },
    };
    const modals = createModals({
      state,
      getActions: () => actions,
      getActiveBackend: () => 'desktop',
      sfx: { applySettings() {}, setMuted() {} },
      onPwaReload: () => {},
      storage,
      doc: fakeDoc,
      win: fakeWin,
    });

    // Default tab is audio
    expect(modals.getSettingsTab()).toBe('audio');
    expect(els.get('settings-tab-audio').getAttribute('aria-selected')).toBe('true');
    expect(els.get('settings-tab-graphics').getAttribute('aria-selected')).toBe('false');
    expect(els.get('settings-panel-audio').hidden).toBe(false);
    expect(els.get('settings-panel-graphics').hidden).toBe(true);
    expect(els.get('settings-panel-controls').hidden).toBe(true);
    expect(els.get('settings-panel-data').hidden).toBe(true);

    // Click Graphics tab
    els.get('settings-tab-graphics').click();
    expect(modals.getSettingsTab()).toBe('graphics');
    expect(els.get('settings-tab-graphics').getAttribute('aria-selected')).toBe('true');
    expect(els.get('settings-tab-audio').getAttribute('aria-selected')).toBe('false');
    expect(els.get('settings-panel-graphics').hidden).toBe(false);
    expect(els.get('settings-panel-audio').hidden).toBe(true);

    // ArrowRight on tablist moves graphics -> controls -> data -> audio
    els.get('settings-tabs').dispatchEvent({
      type: 'keydown',
      key: 'ArrowRight',
      preventDefault() {},
    });
    expect(modals.getSettingsTab()).toBe('controls');
    expect(els.get('settings-panel-controls').hidden).toBe(false);

    els.get('settings-tabs').dispatchEvent({
      type: 'keydown',
      key: 'ArrowLeft',
      preventDefault() {},
    });
    expect(modals.getSettingsTab()).toBe('graphics');

    // Reduced Motion toggle syncs body.dataset.reducedMotion and persists
    expect(fakeDoc.body.dataset.reducedMotion).toBe('false');
    expect(els.get('setting-reduced-motion').getAttribute('aria-pressed')).toBe('false');
    els.get('setting-reduced-motion').click();
    expect(state.settings.reducedMotion).toBe(true);
    expect(fakeDoc.body.dataset.reducedMotion).toBe('true');
    expect(els.get('setting-reduced-motion').getAttribute('aria-pressed')).toBe('true');
    expect(els.get('setting-reduced-motion').textContent).toBe('On');
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)).reducedMotion).toBe(true);

    // Shift Receipt DOM rendering (victory + Milestones) and Title button
    modals.renderRunOverSummary(
      buildRunSummary({
        deliveriesCompleted: 10,
        bestHotStreak: 4,
        bossesDefeated: 1,
        cashEarned: 900,
        starsEarned: 19,
        victory: true,
        shiftCompleted: true,
        causeOfDeath: 'shiftComplete',
        newlyUnlockedMilestones: [
          { id: 'firstRoute', name: 'First Route', stars: 5, callout: 'First Route (+5 ★)' },
        ],
      }),
    );
    expect(els.get('run-over-title').textContent).toBe('Shift Complete!');
    expect(els.get('run-over-stamp').textContent).toBe('SHIFT COMPLETE');
    expect(els.get('run-over-stamp').dataset.status).toBe('victory');
    expect(collectText(els.get('run-over-list'))).toContain('4x');
    expect(collectText(els.get('run-over-milestones'))).toContain('First Route');
    expect(els.get('run-over-milestones').hidden).toBe(false);

    els.get('run-over-title-btn').click();
    expect(leftToTitle).toBe(1);
  });
});

function readPngDimensions(filePath) {
  const buf = readFileSync(filePath);
  // PNG signature + IHDR chunk width/height at bytes 16..23 (big-endian uint32)
  const isPng =
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  if (!isPng) return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
  };
}

describe('Brand CSS, Title/Settings/Receipt HTML, HUD >= 14px & OG/PWA assets (ticket #131)', () => {
  it('vendors self-hosted Fredoka + Plus Jakarta Sans fonts and Orbit Eats brand CSS', () => {
    const fontsDir = resolve('src/assets/fonts');
    expect(existsSync(resolve(fontsDir, 'fredoka-latin-wght-normal.woff2'))).toBe(true);
    expect(existsSync(resolve(fontsDir, 'plus-jakarta-sans-latin-wght-normal.woff2'))).toBe(true);
    expect(existsSync(resolve(fontsDir, 'OFL.txt'))).toBe(true);

    const brandCss = readFileSync(resolve('src/ui/brand.css'), 'utf8');
    expect(brandCss).toContain("'Fredoka'");
    expect(brandCss).toContain("'Plus Jakarta Sans'");
    expect(brandCss).toContain('fredoka-latin-wght-normal.woff2');
    expect(brandCss).toContain('plus-jakarta-sans-latin-wght-normal.woff2');
    expect(brandCss).toContain('#fbbf24');
    expect(brandCss).toContain('#ff5757');
    expect(brandCss).toContain(':focus-visible');
    expect(brandCss).toContain('data-reduced-motion="true"');
  });

  it('renders Orbit Eats title lockup without duplicate controls picker, 4-tab Settings, and Shift Receipt in index.html', () => {
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(html).toContain('/src/ui/brand.css');

    // Title screen block checks
    const titleMatch = html.match(/<div id="title-screen"[\s\S]*?<div id="pause-screen"/);
    expect(titleMatch).not.toBeNull();
    const titleBlock = titleMatch[0];
    expect(titleBlock).toContain('id="brand-emblem"');
    expect(titleBlock).toContain('<h1>Orbit Eats</h1>');
    expect(titleBlock).toContain('Hot food. Small planet. Too many zombies.');
    expect(titleBlock).toContain('id="resume-run"');
    expect(titleBlock).toContain('id="play"');
    expect(titleBlock).toContain('id="title-spend-stars"');
    expect(titleBlock).toContain('id="title-settings"');
    expect(titleBlock).toContain('id="title-install-app"');
    expect(titleBlock).not.toContain('controls-picker');
    expect(titleBlock).not.toContain('data-controls-mode');

    // 4-tab Settings modal checks
    for (const token of [
      'id="settings-tabs"',
      'role="tablist"',
      'data-settings-tab="audio"',
      'data-settings-tab="graphics"',
      'data-settings-tab="controls"',
      'data-settings-tab="data"',
      'id="settings-panel-audio"',
      'id="settings-panel-graphics"',
      'id="settings-panel-controls"',
      'id="settings-panel-data"',
      'id="setting-reduced-motion"',
      'id="setting-shake"',
      'id="setting-perf-hud"',
      'id="setting-graphics-quality"',
      'id="setting-master-volume"',
      'id="setting-deadzone"',
      'id="keybindings-list"',
      'id="settings-hints-slot"',
      'id="setting-export-save"',
      'id="setting-import-save"',
      'id="setting-reset"',
    ]) {
      expect(html).toContain(token);
    }

    // Shift Receipt Run Over checks
    expect(html).toMatch(/<div id="run-over-screen"[^>]*role="dialog"[^>]*aria-modal="true"/);
    expect(html).toContain('id="shift-receipt"');
    expect(html).toContain('id="run-over-stamp"');
    expect(html).toContain('id="run-over-title-btn"');

    // Keep src/main.js thin (< 400 lines)
    const mainLines = readFileSync(resolve('src/main.js'), 'utf8').split('\n').length;
    expect(mainLines).toBeLessThan(400);
  });

  it('keeps all HUD typography >= 14px in index.html and src/ui/brand.css', () => {
    const html = readFileSync(resolve('index.html'), 'utf8');
    const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
    expect(styleMatch).not.toBeNull();
    const css = `${styleMatch[1]}
${readFileSync(resolve('src/ui/brand.css'), 'utf8')}`;
    const hudSelectors = [
      '#drift',
      '#debug-line',
      '#delivery-hud',
      '#delivery-phase',
      '#delivery-modifier-badge',
      '#hot-streak-pill',
      '#freshness-label',
      '#freshness-pct',
      '#wallet-hud',
      '#health-hud',
      '#car-health-label',
      '#car-health-text',
      '#compass-dist',
      '#controls-hint',
      '#level-hud',
      '#level-text',
      '#gun-hud',
      '.boss-hud-row',
      '#synergy-banner-title',
      '#synergy-banner-desc',
      '#perf-hud',
    ];
    // Parse every CSS declaration block and verify any block targeting a HUD selector uses >= 14px
    const blockRegex = /([^{}]+)\{([^{}]+)\}/g;
    const violations = [];
    for (const match of css.matchAll(blockRegex)) {
      const selector = match[1].trim();
      const body = match[2];
      if (!hudSelectors.some((h) => selector.includes(h))) continue;
      for (const pxMatch of body.matchAll(/(?:font-size\s*:\s*|font\s*:[^;]*?\b)(\d+(?:\.\d+)?)px/g)) {
        const px = Number(pxMatch[1]);
        if (px < 14) {
          violations.push(`${selector} -> ${px}px`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('ships Open Graph meta tags, crisp PWA icons, 1200x630 og-card.png, and excludes og-card.png from SW precache', () => {
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:description"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('og-card.png');
    expect(html).toContain('name="twitter:card"');

    const viteConfig = readFileSync(resolve('vite.config.js'), 'utf8');
    expect(viteConfig).toContain('og-card.png');

    expect(statSync(resolve('public/favicon.ico')).size).toBeGreaterThan(200);
    expect(readPngDimensions(resolve('public/apple-touch-icon.png'))).toMatchObject({
      width: 180,
      height: 180,
    });
    expect(readPngDimensions(resolve('public/pwa-192x192.png'))).toMatchObject({
      width: 192,
      height: 192,
    });
    expect(readPngDimensions(resolve('public/pwa-512x512.png'))).toMatchObject({
      width: 512,
      height: 512,
    });
    const og = readPngDimensions(resolve('public/og-card.png'));
    expect(og).not.toBeNull();
    expect(og.width).toBe(1200);
    expect(og.height).toBe(630);
    expect(og.bytes).toBeGreaterThan(10_000);
    expect(og.bytes).toBeLessThan(260_000);
  });
});
