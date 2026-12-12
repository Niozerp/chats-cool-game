// Menu screens, modals (Title, Pause, Settings, Level Up, Shop, Run Over,
// Spend Stars), cold-visit Tier 1 loading overlay, and PWA update banner
// (tickets #15, #51, #52, #54, #55, #113, #114).
// Settings DOM builders are sectioned by concern (Audio, Graphics, Controls, Data)
// so #115, #116, #127, #129, #130, and #131 edit disjoint helpers.
import { hasCheckpoint } from '../game/checkpoint.js';
import {
  formatCareerLine,
  getMilestoneStatuses,
  getPassiveUpgradeOffers,
  getTotalSpentUpgradeStars,
} from '../game/metaProgression.js';
import { canRerollPerkOffer, getRerollCost } from '../game/progression.js';
import { formatCurrentBuildSummary, getPerkSynergyHints } from '../game/synergies.js';
import {
  cancelSaveImport,
  requestPersistentStorage,
  serializeSaveExport,
  stageSaveImport,
} from '../game/saveData.js';
import {
  VALID_GRAPHICS_QUALITIES,
  cancelReset,
  requestReset,
  saveSettings,
  setCameraShakeEnabled,
  setReducedMotionEnabled,
  setSoundEnabled,
} from '../game/settings.js';
import { clampGamepadDeadzone } from '../input/gamepadControls.js';
import { bindHudButtonClick } from '../input/input.js';
import { formatActionHint } from '../input/inputManager.js';
import {
  KEYBIND_ACTIONS,
  formatCodeLabel,
  matchesAction,
  normalizeKeybindings,
  rebindAction,
  resetKeybindings,
  serializeKeybindingsForSettings,
} from '../input/keybindings.js';
import { driveAgain, play } from './menus.js';
import { createMobileShell } from './mobileShell.js';
import { resetOnboardingHints } from './onboardingHints.js';
import { formatShiftReceipt } from './shiftReceipt.js';

export const SETTINGS_TABS = Object.freeze(['audio', 'graphics', 'controls', 'data']);

export function createModals({
  state,
  getActions,
  getActiveBackend,
  getGamepadStatus = null,
  onControlsSettingsChange = null,
  onKeybindCaptureChange = null,
  sfx,
  onPwaReload,
  onGraphicsQualityChange = null,
  onPerfHudChange = null,
  onHintsReset = null,
  storage = globalThis.localStorage,
  doc = document,
  win = globalThis,
}) {
  const titleEl = doc.getElementById('title-screen');
  const perkScreenEl = doc.getElementById('perk-screen');
  const perkTitleEl = doc.getElementById('perk-title');
  const perkCashEl = doc.getElementById('perk-cash');
  const perkChoicesEl = doc.getElementById('perk-choices');
  const perkRerollEl = doc.getElementById('perk-reroll');
  const shopScreenEl = doc.getElementById('shop-screen');
  const shopTitleEl = doc.getElementById('shop-title');
  const shopCashEl = doc.getElementById('shop-cash');
  const shopChoicesEl = doc.getElementById('shop-choices');
  const shopCloseEl = doc.getElementById('shop-close');
  const shiftCompleteScreenEl = doc.getElementById('shift-complete-screen');
  const shiftCompleteSubtitleEl = doc.getElementById('shift-complete-subtitle');
  const shiftCompleteStatsEl = doc.getElementById('shift-complete-stats');
  const shiftCashOutBtnEl = doc.getElementById('shift-cash-out');
  const shiftEnterOvertimeBtnEl = doc.getElementById('shift-enter-overtime');
  const runOverEl = doc.getElementById('run-over-screen');
  const shiftReceiptEl = doc.getElementById('shift-receipt');
  const runOverStampEl = doc.getElementById('run-over-stamp');
  const runOverTitleEl = doc.getElementById('run-over-title');
  const runOverListEl = doc.getElementById('run-over-list');
  const runOverMilestonesEl = doc.getElementById('run-over-milestones');
  const runOverTitleBtnEl = doc.getElementById('run-over-title-btn');
  const spendStarsScreenEl = doc.getElementById('spend-stars-screen');
  const spendStarsBalanceEl = doc.getElementById('spend-stars-balance');
  const spendStarsCareerEl = doc.getElementById('spend-stars-career');
  const spendStarsTabUpgradesEl = doc.getElementById('spend-stars-tab-upgrades');
  const spendStarsTabMilestonesEl = doc.getElementById('spend-stars-tab-milestones');
  const spendStarsPanelUpgradesEl = doc.getElementById('spend-stars-panel-upgrades');
  const spendStarsPanelMilestonesEl = doc.getElementById('spend-stars-panel-milestones');
  const spendStarsChoicesEl = doc.getElementById('spend-stars-choices');
  const spendStarsRefundEl = doc.getElementById('spend-stars-refund');
  const spendStarsMilestonesSummaryEl = doc.getElementById('spend-stars-milestones-summary');
  const spendStarsMilestonesListEl = doc.getElementById('spend-stars-milestones-list');
  const pauseScreenEl = doc.getElementById('pause-screen');
  const pauseNoticeEl = doc.getElementById('pause-notice');
  const pauseBuildSummaryEl = doc.getElementById('pause-build-summary');
  const settingsScreenEl = doc.getElementById('settings-screen');
  const settingsTabsEl = doc.getElementById('settings-tabs');
  const settingsTabEls = Array.from(
    typeof doc.querySelectorAll === 'function' ? doc.querySelectorAll('[data-settings-tab]') : [],
  );
  const settingsPanelEls = {
    audio: doc.getElementById('settings-panel-audio'),
    graphics: doc.getElementById('settings-panel-graphics'),
    controls: doc.getElementById('settings-panel-controls'),
    data: doc.getElementById('settings-panel-data'),
  };
  const pauseBtnEl = doc.getElementById('pause-btn');
  const pauseResumeEl = doc.getElementById('pause-resume');
  const pauseSettingsEl = doc.getElementById('pause-settings');
  const pauseAbandonEl = doc.getElementById('pause-abandon');
  const titleSettingsEl = doc.getElementById('title-settings');
  const settingsCloseEl = doc.getElementById('settings-close');
  const settingDeadzoneEl = doc.getElementById('setting-deadzone');
  const settingDeadzoneValueEl = doc.getElementById('setting-deadzone-value');
  const touchSizeOptionEls = Array.from(
    typeof doc.querySelectorAll === 'function' ? doc.querySelectorAll('[data-touch-size]') : [],
  );
  const settingAimAssistEl = doc.getElementById('setting-aim-assist');
  const settingRumbleEl = doc.getElementById('setting-rumble');
  const settingResetHintsEl = doc.getElementById('setting-reset-hints');
  const hintsResetNoticeEl = doc.getElementById('hints-reset-notice');
  const gamepadStatusNoticeEl = doc.getElementById('gamepad-status-notice');
  const keybindingsListEl = doc.getElementById('keybindings-list');
  const keybindNoticeEl = doc.getElementById('keybind-notice');
  const settingResetKeysEl = doc.getElementById('setting-reset-keys');
  const settingSoundEl = doc.getElementById('setting-sound');
  const settingMasterVolumeEl = doc.getElementById('setting-master-volume');
  const settingMasterVolumeValEl = doc.getElementById('setting-master-volume-value');
  const settingSfxVolumeEl = doc.getElementById('setting-sfx-volume');
  const settingSfxVolumeValEl = doc.getElementById('setting-sfx-volume-value');
  const settingMusicVolumeEl = doc.getElementById('setting-music-volume');
  const settingMusicVolumeValEl = doc.getElementById('setting-music-volume-value');
  const settingShakeEl = doc.getElementById('setting-shake');
  const settingReducedMotionEl = doc.getElementById('setting-reduced-motion');
  const settingGraphicsQualityEl = doc.getElementById('setting-graphics-quality');
  const settingPerfHudEl = doc.getElementById('setting-perf-hud');
  const settingExportSaveEl = doc.getElementById('setting-export-save');
  const settingImportSaveEl = doc.getElementById('setting-import-save');
  const importPanelEl = doc.getElementById('import-panel');
  const settingImportFileBtnEl = doc.getElementById('setting-import-file-btn');
  const settingImportFileEl = doc.getElementById('setting-import-file');
  const settingImportTextEl = doc.getElementById('setting-import-text');
  const settingImportPanelCloseEl = doc.getElementById('setting-import-panel-close');
  const settingImportStageEl = doc.getElementById('setting-import-stage');
  const importConfirmRowEl = doc.getElementById('import-confirm-row');
  const importConfirmTextEl = doc.getElementById('import-confirm-text');
  const settingImportCancelEl = doc.getElementById('setting-import-cancel');
  const settingImportConfirmEl = doc.getElementById('setting-import-confirm');
  const saveDataStatusEl = doc.getElementById('save-data-status');
  const settingResetEl = doc.getElementById('setting-reset');
  const resetConfirmRowEl = doc.getElementById('reset-confirm-row');
  const settingResetConfirmEl = doc.getElementById('setting-reset-confirm');
  const settingResetCancelEl = doc.getElementById('setting-reset-cancel');
  const leaveEl = doc.getElementById('leave-level');
  const resumeRunBtn = doc.getElementById('resume-run');
  const muteBtn = doc.getElementById('mute-btn');
  const loadingOverlayEl = doc.getElementById('loading-overlay');
  const loadingBarTrackEl = doc.getElementById('loading-bar-track');
  const loadingBarFillEl = doc.getElementById('loading-bar-fill');
  const loadingBarTextEl = doc.getElementById('loading-bar-text');
  const pwaUpdateBannerEl = doc.getElementById('pwa-update-banner');
  const pwaReloadBtnEl = doc.getElementById('pwa-reload-btn');

  let pwaNeedsRefresh = false;
  let keybindCapture = null;
  let keybindCaptureCallback = onKeybindCaptureChange;
  let spendStarsTab = 'upgrades';
  let settingsTab = 'audio';
  let lastRenderedScreen = null;
  const mobileShell = createMobileShell({ win, doc });

  function syncPwaUpdateBanner() {
    if (!pwaUpdateBannerEl) return;
    const canPrompt =
      state.menu.screen === 'title' ||
      state.menu.screen === 'paused' ||
      state.menu.screen === 'runOver';
    pwaUpdateBannerEl.hidden = !(pwaNeedsRefresh && canPrompt);
  }

  function markPwaNeedsRefresh() {
    pwaNeedsRefresh = true;
    syncPwaUpdateBanner();
  }

  function updateLoadingProgress({ percent }) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (loadingBarTrackEl) loadingBarTrackEl.setAttribute('aria-valuenow', String(clamped));
    if (loadingBarFillEl) loadingBarFillEl.style.width = `${clamped}%`;
    if (loadingBarTextEl) loadingBarTextEl.textContent = `${clamped}%`;
  }

  function setLoadingOverlayVisible(visible) {
    if (loadingOverlayEl) loadingOverlayEl.hidden = !visible;
  }

  // ---- Sectioned Settings UI builders ----
  function syncAudioSlider(inputEl, valueEl, unitValue, fallback) {
    const num = Number(unitValue);
    const clamped = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
    const pct = Math.round(clamped * 100);
    if (inputEl) inputEl.value = String(pct);
    if (valueEl) valueEl.textContent = `${pct}%`;
  }

  function syncAudioSettingsUi() {
    if (typeof sfx.applySettings === 'function') {
      sfx.applySettings(state.settings);
    } else {
      sfx.setMuted(!state.settings.sound);
    }
    if (muteBtn) muteBtn.textContent = state.settings.sound ? '🔊' : '🔇';
    if (settingSoundEl) {
      settingSoundEl.textContent = state.settings.sound ? 'On' : 'Off';
      settingSoundEl.setAttribute('aria-pressed', String(state.settings.sound));
    }
    syncAudioSlider(settingMasterVolumeEl, settingMasterVolumeValEl, state.settings.masterVolume, 1);
    syncAudioSlider(settingSfxVolumeEl, settingSfxVolumeValEl, state.settings.sfxVolume, 1);
    syncAudioSlider(settingMusicVolumeEl, settingMusicVolumeValEl, state.settings.musicVolume, 0.7);
  }

  function syncGraphicsSettingsUi() {
    const reducedMotion = Boolean(state.settings.reducedMotion);
    if (doc.body?.dataset) {
      doc.body.dataset.reducedMotion = String(reducedMotion);
    }
    if (settingShakeEl) {
      settingShakeEl.textContent = state.settings.cameraShake ? 'On' : 'Off';
      settingShakeEl.setAttribute('aria-pressed', String(state.settings.cameraShake));
    }
    if (settingReducedMotionEl) {
      settingReducedMotionEl.textContent = reducedMotion ? 'On' : 'Off';
      settingReducedMotionEl.setAttribute('aria-pressed', String(reducedMotion));
    }
    if (settingGraphicsQualityEl) {
      const q = VALID_GRAPHICS_QUALITIES.includes(state.settings.graphicsQuality)
        ? state.settings.graphicsQuality
        : 'auto';
      settingGraphicsQualityEl.value = q;
    }
    if (settingPerfHudEl) {
      const enabled = Boolean(state.settings.perfHud);
      settingPerfHudEl.textContent = enabled ? 'On' : 'Off';
      settingPerfHudEl.setAttribute('aria-pressed', String(enabled));
    }
  }

  function syncSettingsTabsUi() {
    for (const btn of settingsTabEls) {
      const tabId = btn.dataset?.settingsTab;
      const active = tabId === settingsTab;
      btn.classList?.toggle('is-active', active);
      btn.setAttribute?.('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const tabId of SETTINGS_TABS) {
      const panel = settingsPanelEls[tabId];
      if (panel) panel.hidden = tabId !== settingsTab;
    }
  }

  function setSettingsTab(nextTab, { focusTab = false } = {}) {
    const resolved = SETTINGS_TABS.includes(nextTab) ? nextTab : 'audio';
    if (resolved !== 'controls' && keybindCapture) {
      cancelKeybindCapture();
    }
    settingsTab = resolved;
    syncSettingsTabsUi();
    if (focusTab) {
      const target = settingsTabEls.find((el) => el.dataset?.settingsTab === resolved);
      target?.focus?.();
    }
  }

  function setPauseNotice(message = '') {
    if (!pauseNoticeEl) return;
    if (!message) {
      pauseNoticeEl.hidden = true;
      pauseNoticeEl.textContent = '';
      return;
    }
    pauseNoticeEl.textContent = message;
    pauseNoticeEl.hidden = false;
  }

  function setHintsResetNotice(message = '') {
    if (!hintsResetNoticeEl) return;
    if (!message) {
      hintsResetNoticeEl.hidden = true;
      hintsResetNoticeEl.textContent = '';
      return;
    }
    hintsResetNoticeEl.textContent = message;
    hintsResetNoticeEl.hidden = false;
  }

  function setKeybindNotice(message = '', isError = false) {
    if (!keybindNoticeEl) return;
    if (!message) {
      keybindNoticeEl.hidden = true;
      keybindNoticeEl.textContent = '';
      keybindNoticeEl.classList.remove('error');
      return;
    }
    keybindNoticeEl.textContent = message;
    keybindNoticeEl.classList.toggle('error', Boolean(isError));
    keybindNoticeEl.hidden = false;
  }

  function setKeybindCapture(next) {
    const wasActive = keybindCapture !== null;
    keybindCapture = next;
    const isActive = keybindCapture !== null;
    if (wasActive !== isActive) {
      keybindCaptureCallback?.(isActive);
    }
  }

  function cancelKeybindCapture(notice = '') {
    if (!keybindCapture) return false;
    setKeybindCapture(null);
    if (notice) setKeybindNotice(notice, false);
    renderKeybindingsUi();
    return true;
  }

  function renderKeybindingsUi() {
    if (!keybindingsListEl) return;
    const kb = normalizeKeybindings(state.settings.keybindings);
    keybindingsListEl.innerHTML = '';
    for (const actionDef of KEYBIND_ACTIONS) {
      const row = doc.createElement('div');
      row.className = 'keybind-row';
      const labelEl = doc.createElement('span');
      labelEl.className = 'keybind-action-label';
      labelEl.textContent = actionDef.label;
      const slotsEl = doc.createElement('div');
      slotsEl.className = 'keybind-slots';
      const pair = kb.bindings[actionDef.id];
      for (let slot = 0; slot < 2; slot++) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'keybind-slot-btn';
        btn.dataset.keybindAction = actionDef.id;
        btn.dataset.keybindSlot = String(slot);
        const isCapturing =
          keybindCapture?.action === actionDef.id && keybindCapture?.slot === slot;
        const code = pair[slot];
        const keyLabel = code ? formatCodeLabel(code, kb.labels) : '—';
        btn.textContent = isCapturing ? 'Press a key…' : keyLabel;
        btn.classList.toggle('capturing', isCapturing);
        btn.setAttribute('aria-pressed', String(isCapturing));
        const slotTitle = slot === 0 ? 'Primary' : 'Secondary';
        btn.setAttribute('aria-label', `${actionDef.label} ${slotTitle}: ${keyLabel}`);
        btn.addEventListener('click', () => {
          if (keybindCapture?.action === actionDef.id && keybindCapture?.slot === slot) {
            cancelKeybindCapture('Rebinding cancelled.');
            return;
          }
          setKeybindCapture({ action: actionDef.id, slot });
          setKeybindNotice(`Press a key for ${actionDef.label} (Esc to cancel)…`, false);
          renderKeybindingsUi();
        });
        slotsEl.appendChild(btn);
      }
      row.appendChild(labelEl);
      row.appendChild(slotsEl);
      keybindingsListEl.appendChild(row);
    }
  }

  function syncControlsSettingsUi() {
    const dz = clampGamepadDeadzone(state.settings.gamepadDeadzone);
    const dzPct = Math.round(dz * 100);
    if (settingDeadzoneEl) settingDeadzoneEl.value = String(dzPct);
    if (settingDeadzoneValueEl) settingDeadzoneValueEl.textContent = `${dzPct}%`;
    const activeTouchSize = state.settings.touchSize === 'large' ? 'large' : 'medium';
    for (const btn of touchSizeOptionEls) {
      const selected = btn.dataset.touchSize === activeTouchSize;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }
    const aimAssist = state.settings.aimAssist !== false;
    if (settingAimAssistEl) {
      settingAimAssistEl.textContent = aimAssist ? 'On' : 'Off';
      settingAimAssistEl.setAttribute('aria-pressed', String(aimAssist));
    }
    const rumble = state.settings.rumble !== false;
    if (settingRumbleEl) {
      settingRumbleEl.textContent = rumble ? 'On' : 'Off';
      settingRumbleEl.setAttribute('aria-pressed', String(rumble));
    }
    if (gamepadStatusNoticeEl) {
      const status = getGamepadStatus?.();
      if (status?.connected && status.nonStandard) {
        gamepadStatusNoticeEl.textContent =
          'Non-standard controller detected — using raw axes 0–3 and buttons 0–9 fallback.';
        gamepadStatusNoticeEl.hidden = false;
      } else {
        gamepadStatusNoticeEl.textContent = '';
        gamepadStatusNoticeEl.hidden = true;
      }
    }
    renderKeybindingsUi();
  }

  function setSaveDataStatus(message, isError = false) {
    if (!saveDataStatusEl) return;
    if (!message) {
      saveDataStatusEl.hidden = true;
      saveDataStatusEl.textContent = '';
      saveDataStatusEl.classList.remove('error');
      return;
    }
    saveDataStatusEl.textContent = message;
    saveDataStatusEl.classList.toggle('error', Boolean(isError));
    saveDataStatusEl.hidden = false;
  }

  function syncDataSettingsUi() {
    if (resetConfirmRowEl) resetConfirmRowEl.hidden = !state.resetConfirm.pending;
    const importPending = Boolean(state.importConfirm?.pending);
    if (importConfirmRowEl) importConfirmRowEl.hidden = !importPending;
    if (importConfirmTextEl && importPending && state.importConfirm?.summary) {
      const s = state.importConfirm.summary;
      const cpNote = s.hasCheckpoint ? ', plus active Run checkpoint' : '';
      importConfirmTextEl.textContent = `Overwrite current save with ★ ${s.stars}, ${s.upgradeRanks} upgrade ranks, ${s.totalDeliveries} Deliveries${cpNote}?`;
    }
  }

  function triggerJsonDownload(jsonText, filename = 'orbit-eats-save.json') {
    try {
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = win.URL?.createObjectURL?.(blob);
      if (!url) return false;
      const link = doc.createElement('a');
      link.href = url;
      link.download = filename;
      doc.body.appendChild(link);
      link.click();
      link.remove();
      win.URL?.revokeObjectURL?.(url);
      return true;
    } catch {
      return false;
    }
  }

  function stageImportFromText(rawText) {
    const res = stageSaveImport(state.importConfirm, rawText);
    if (!res.ok) {
      setSaveDataStatus(res.error, true);
    } else {
      setSaveDataStatus('', false);
    }
    syncDataSettingsUi();
  }

  function syncResetConfirmUi() {
    syncDataSettingsUi();
  }

  function syncSettingsUi() {
    syncSettingsTabsUi();
    syncAudioSettingsUi();
    syncGraphicsSettingsUi();
    syncControlsSettingsUi();
    syncDataSettingsUi();
  }

  function renderShiftCompleteModal() {
    if (!shiftCompleteScreenEl) return;
    const delivered = state.deliveryState?.completedCount ?? 0;
    const cash = state.deliveryState?.cash ?? 0;
    const stars = state.deliveryState?.stars ?? 0;
    const reason = state.runEvents?.shiftComplete?.triggerReason;
    if (shiftCompleteSubtitleEl) {
      shiftCompleteSubtitleEl.textContent =
        reason === 'time'
          ? '12:00 Shift Survived! Bonus +5 ★ awarded.'
          : '10 Deliveries Completed! Bonus +5 ★ awarded.';
    }
    if (shiftCompleteStatsEl) {
      shiftCompleteStatsEl.textContent =
        `${delivered} Deliveries · $${cash} Cash · ★ ${stars} Run Stars (+5 ★ Shift Bonus)`;
    }
  }

  function renderRunOverSummary(summary) {
    if (!summary) return;
    const receipt = formatShiftReceipt(summary);
    if (shiftReceiptEl) {
      shiftReceiptEl.dataset.status = receipt.statusVariant;
    }
    if (runOverStampEl) {
      runOverStampEl.textContent = receipt.stamp;
      runOverStampEl.dataset.status = receipt.statusVariant;
    }
    if (runOverTitleEl) {
      runOverTitleEl.textContent = receipt.title;
    }
    if (runOverListEl) {
      runOverListEl.innerHTML = '';
      for (const item of receipt.rows) {
        const row = doc.createElement('div');
        row.className = item.emphasis
          ? `run-over-item receipt-row is-${item.emphasis}`
          : 'run-over-item receipt-row';
        row.dataset.summaryKey = item.key;
        const dt = doc.createElement('dt');
        dt.textContent = item.label;
        const dd = doc.createElement('dd');
        dd.textContent = item.value;
        row.appendChild(dt);
        row.appendChild(dd);
        runOverListEl.appendChild(row);
      }
    }
    if (runOverMilestonesEl) {
      runOverMilestonesEl.innerHTML = '';
      if (receipt.milestones.length === 0) {
        runOverMilestonesEl.hidden = true;
      } else {
        runOverMilestonesEl.hidden = false;
        const title = doc.createElement('div');
        title.className = 'run-over-milestones-title';
        title.textContent = receipt.milestoneTitle;
        runOverMilestonesEl.appendChild(title);
        for (const m of receipt.milestones) {
          const line = doc.createElement('div');
          line.className = 'run-over-milestone-row';
          line.dataset.milestoneId = m.id;
          line.textContent = m.text;
          runOverMilestonesEl.appendChild(line);
        }
      }
    }
  }

  function syncSpendStarsTabsUi() {
    const isMilestones = spendStarsTab === 'milestones';
    if (spendStarsTabUpgradesEl) {
      spendStarsTabUpgradesEl.classList.toggle('is-active', !isMilestones);
      spendStarsTabUpgradesEl.setAttribute('aria-selected', String(!isMilestones));
    }
    if (spendStarsTabMilestonesEl) {
      spendStarsTabMilestonesEl.classList.toggle('is-active', isMilestones);
      spendStarsTabMilestonesEl.setAttribute('aria-selected', String(isMilestones));
    }
    if (spendStarsPanelUpgradesEl) spendStarsPanelUpgradesEl.hidden = isMilestones;
    if (spendStarsPanelMilestonesEl) spendStarsPanelMilestonesEl.hidden = !isMilestones;
  }

  function setSpendStarsTab(nextTab) {
    spendStarsTab = nextTab === 'milestones' ? 'milestones' : 'upgrades';
    syncSpendStarsTabsUi();
    renderSpendStarsScreen();
  }

  function renderSpendStarsMilestones() {
    const statuses = getMilestoneStatuses(state.metaState);
    const claimedCount = statuses.filter((s) => s.claimed).length;
    if (spendStarsMilestonesSummaryEl) {
      spendStarsMilestonesSummaryEl.textContent = `${claimedCount} / ${statuses.length} Milestones Claimed`;
    }
    if (!spendStarsMilestonesListEl) return;
    spendStarsMilestonesListEl.innerHTML = '';
    for (const m of statuses) {
      const card = doc.createElement('div');
      card.className = m.claimed ? 'milestone-card is-claimed' : 'milestone-card';
      if (m.claimed) card.classList.add('is-claimed');
      card.dataset.milestoneId = m.id;
      const header = doc.createElement('div');
      header.className = 'milestone-header';
      const nameEl = doc.createElement('span');
      nameEl.className = 'milestone-name';
      nameEl.textContent = m.name;
      const badgeEl = doc.createElement('span');
      badgeEl.className = 'milestone-badge';
      badgeEl.textContent = m.claimed ? 'Claimed' : 'In Progress';
      header.appendChild(nameEl);
      header.appendChild(badgeEl);
      const descEl = doc.createElement('span');
      descEl.className = 'milestone-desc';
      descEl.textContent = m.description;
      const track = doc.createElement('div');
      track.className = 'milestone-progress-track';
      track.setAttribute('role', 'progressbar');
      const pct = Math.round(m.progress * 100);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(pct));
      const fill = doc.createElement('div');
      fill.className = 'milestone-progress-fill';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      const footer = doc.createElement('div');
      footer.className = 'milestone-footer';
      const progText = doc.createElement('span');
      progText.className = 'milestone-progress-text';
      progText.textContent = m.progressText;
      const rewardEl = doc.createElement('span');
      rewardEl.className = 'milestone-reward';
      rewardEl.textContent = m.rewardText;
      footer.appendChild(progText);
      footer.appendChild(rewardEl);
      card.appendChild(header);
      card.appendChild(descEl);
      card.appendChild(track);
      card.appendChild(footer);
      spendStarsMilestonesListEl.appendChild(card);
    }
  }

  function renderSpendStarsScreen() {
    if (spendStarsBalanceEl) spendStarsBalanceEl.textContent = `★ ${state.metaState.stars}`;
    if (spendStarsCareerEl) spendStarsCareerEl.textContent = formatCareerLine(state.metaState);
    syncSpendStarsTabsUi();
    if (spendStarsRefundEl) {
      const refundable = getTotalSpentUpgradeStars(state.metaState);
      spendStarsRefundEl.disabled = refundable <= 0;
      spendStarsRefundEl.textContent =
        refundable > 0 ? `Refund All (+${refundable} ★)` : 'Refund All (0 ★)';
    }
    if (spendStarsChoicesEl) {
      spendStarsChoicesEl.innerHTML = '';
      for (const offer of getPassiveUpgradeOffers(state.metaState)) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'upgrade-card';
        btn.dataset.upgradeId = offer.id;
        btn.disabled = !offer.affordable;
        const header = doc.createElement('div');
        header.className = 'perk-card-header';
        const nameEl = doc.createElement('span');
        nameEl.className = 'perk-card-name';
        nameEl.textContent = offer.name;
        const costEl = doc.createElement('span');
        costEl.className = 'upgrade-card-cost';
        costEl.textContent = offer.maxed ? 'MAX' : `★ ${offer.cost}`;
        header.appendChild(nameEl);
        header.appendChild(costEl);
        const rankEl = doc.createElement('span');
        rankEl.className = 'perk-card-level';
        rankEl.textContent = `Rank ${offer.rank} / ${offer.maxRank}`;
        const descEl = doc.createElement('span');
        descEl.className = 'perk-card-desc';
        descEl.textContent = offer.description;
        btn.appendChild(header);
        btn.appendChild(rankEl);
        btn.appendChild(descEl);
        bindHudButtonClick(btn, () => {
          getActions().buyPassiveUpgradeAction(offer.id);
        });
        spendStarsChoicesEl.appendChild(btn);
      }
    }
    renderSpendStarsMilestones();
  }

  function renderPerkModal() {
    if (!perkChoicesEl || !state.progression?.activeOffer) return;
    const cash = state.deliveryState?.cash ?? 0;
    if (perkTitleEl) {
      perkTitleEl.textContent = `Driver Level ${state.progression.level}`;
    }
    if (perkCashEl) {
      perkCashEl.textContent = `Cash: $${cash}`;
    }
    perkChoicesEl.innerHTML = '';
    state.progression.activeOffer.forEach((offer, idx) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const isBehavior = offer.category === 'behavior';
      btn.className = isBehavior ? 'perk-card is-behavior' : 'perk-card';
      btn.dataset.perkId = offer.id;
      btn.dataset.perkCategory = offer.category ?? 'stat';
      btn.dataset.perkIndex = String(idx + 1);
      const header = doc.createElement('div');
      header.className = 'perk-card-header';
      const nameEl = doc.createElement('span');
      nameEl.className = 'perk-card-name';
      nameEl.textContent = offer.name;
      const lvlEl = doc.createElement('span');
      lvlEl.className = 'perk-card-level';
      lvlEl.textContent = `Lv ${offer.currentLevel} -> ${offer.nextLevel}/${offer.maxLevel}`;
      header.appendChild(nameEl);
      header.appendChild(lvlEl);
      const tagsEl = doc.createElement('div');
      tagsEl.className = 'perk-card-tags';
      const catTag = doc.createElement('span');
      catTag.className = isBehavior ? 'perk-tag perk-tag-behavior' : 'perk-tag perk-tag-stat';
      catTag.textContent = isBehavior ? 'BEHAVIOR' : 'STAT';
      tagsEl.appendChild(catTag);
      const hints = getPerkSynergyHints(offer.id, state.progression, state.shopState);
      for (const hint of hints) {
        const synTag = doc.createElement('span');
        synTag.className = hint.readyNow
          ? 'perk-tag perk-tag-synergy is-ready'
          : 'perk-tag perk-tag-synergy';
        synTag.textContent = hint.readyNow
          ? `ACTIVATES: ${hint.name}`
          : `SYNERGY: ${hint.name}`;
        tagsEl.appendChild(synTag);
      }
      const descEl = doc.createElement('span');
      descEl.className = 'perk-card-desc';
      descEl.textContent = offer.description;
      btn.appendChild(header);
      btn.appendChild(tagsEl);
      btn.appendChild(descEl);
      btn.addEventListener('click', () => getActions().selectPerk(offer.id));
      perkChoicesEl.appendChild(btn);
    });
    if (perkRerollEl) {
      const cost = getRerollCost(state.progression.rerollsUsedInRun ?? 0);
      perkRerollEl.textContent = `Reroll ($${cost})`;
      perkRerollEl.disabled = !canRerollPerkOffer(state.progression, cash, {
        metaState: state.metaState,
      });
    }
  }

  function renderPauseBuildSummary() {
    if (!pauseBuildSummaryEl) return;
    const build = formatCurrentBuildSummary({
      progression: state.progression,
      shopState: state.shopState,
      activeCar: state.activeCar,
    });
    pauseBuildSummaryEl.innerHTML = '';
    const title = doc.createElement('div');
    title.className = 'pause-build-title';
    title.textContent = 'Current Build';
    pauseBuildSummaryEl.appendChild(title);

    const addRow = (label, value, extraClass = '') => {
      const row = doc.createElement('div');
      row.className = extraClass ? `pause-build-row ${extraClass}` : 'pause-build-row';
      const lbl = doc.createElement('span');
      lbl.className = 'pause-build-label';
      lbl.textContent = label;
      const val = doc.createElement('span');
      val.className = 'pause-build-value';
      val.textContent = value;
      row.appendChild(lbl);
      row.appendChild(val);
      pauseBuildSummaryEl.appendChild(row);
    };

    addRow('Car', `${build.car.name} — ${build.car.passive}`);
    addRow('Gun', `${build.gun.name} (${build.gun.trait})`);
    const activeGear = build.gear.filter((g) => g.tier > 0);
    addRow(
      'Gear',
      activeGear.length > 0
        ? activeGear.map((g) => `${g.name} T${g.tier}`).join(' · ')
        : 'None',
    );
    addRow(
      'Perks',
      build.perks.length > 0
        ? build.perks.map((p) => `${p.name} ${p.level}/${p.maxLevel}`).join(' · ')
        : 'None yet',
    );
    addRow(
      'Synergies',
      build.synergies.length > 0
        ? build.synergies.map((s) => s.name).join(' · ')
        : 'None active',
      build.synergies.length > 0 ? 'has-synergies' : '',
    );
  }

  function renderShopModal() {
    if (!shopChoicesEl || !state.shopState) return;
    const activeBackend = getActiveBackend();
    const cash = state.deliveryState?.cash ?? 0;
    const kind = state.shopState.activeShop?.kind ?? 'gun-shop';
    if (shopTitleEl) {
      shopTitleEl.textContent =
        kind === 'garage' ? 'Garage' : kind === 'mechanic' ? 'Mechanic' : 'Gun Shop';
    }
    if (shopCashEl) shopCashEl.textContent = `Cash: $${cash}`;
    if (shopCloseEl) {
      shopCloseEl.textContent = formatActionHint('leaveShop', activeBackend);
    }
    const offers = getActions().getActiveShopOffers();
    shopChoicesEl.innerHTML = '';
    if (offers.length === 0) {
      const doneMsg = doc.createElement('p');
      doneMsg.className = 'subtitle';
      doneMsg.textContent =
        kind === 'mechanic'
          ? 'Car is at full health!'
          : kind === 'garage'
            ? 'No Cars available.'
            : 'All Guns and Gear maxed!';
      shopChoicesEl.appendChild(doneMsg);
      return;
    }
    offers.forEach((offer, idx) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'shop-card';
      if (offer.locked) btn.classList.add('is-locked');
      if (offer.owned) btn.classList.add('is-owned');
      btn.dataset.offerKey = offer.key;
      btn.dataset.offerIndex = String(idx + 1);
      btn.disabled = !offer.affordable;
      const header = doc.createElement('div');
      header.className = 'perk-card-header';
      const nameEl = doc.createElement('span');
      nameEl.className = 'perk-card-name';
      nameEl.textContent = formatActionHint('shopChoice', activeBackend, {
        index: idx + 1,
        name: offer.name,
      });
      const priceEl = doc.createElement('span');
      priceEl.className = 'shop-card-price';
      priceEl.textContent = offer.locked ? 'LOCKED' : offer.owned ? 'ACTIVE' : `$${offer.price}`;
      header.appendChild(nameEl);
      header.appendChild(priceEl);
      const tierEl = doc.createElement('span');
      tierEl.className = 'perk-card-level';
      tierEl.textContent = offer.locked && offer.unlockHint ? offer.unlockHint : offer.tierLabel;
      btn.appendChild(header);
      btn.appendChild(tierEl);
      if (Array.isArray(offer.statDeltas) && offer.statDeltas.length > 0) {
        const deltasEl = doc.createElement('div');
        deltasEl.className = 'shop-deltas';
        for (const d of offer.statDeltas) {
          const chip = doc.createElement('span');
          chip.className =
            d.positive === true
              ? 'shop-delta delta-pos'
              : d.positive === false
                ? 'shop-delta delta-neg'
                : 'shop-delta';
          chip.textContent = `${d.label} ${d.delta}`;
          deltasEl.appendChild(chip);
        }
        btn.appendChild(deltasEl);
      }
      const descEl = doc.createElement('span');
      descEl.className = offer.passive ? 'perk-card-desc shop-card-passive' : 'perk-card-desc';
      descEl.textContent = offer.passive ?? offer.description;
      btn.appendChild(descEl);
      btn.addEventListener('click', () => getActions().purchaseShopOffer(offer.key));
      shopChoicesEl.appendChild(btn);
    });
  }

  function renderMenu() {
    doc.body.dataset.screen = state.menu.screen;
    if (titleEl) titleEl.hidden = state.menu.screen !== 'title';
    if (resumeRunBtn) resumeRunBtn.hidden = state.menu.screen !== 'title' || !hasCheckpoint();
    if (pauseScreenEl) pauseScreenEl.hidden = state.menu.screen !== 'paused';
    if (settingsScreenEl) settingsScreenEl.hidden = state.menu.screen !== 'settings';
    if (perkScreenEl) perkScreenEl.hidden = state.menu.screen !== 'levelUp';
    if (shopScreenEl) shopScreenEl.hidden = state.menu.screen !== 'shop';
    if (shiftCompleteScreenEl) shiftCompleteScreenEl.hidden = state.menu.screen !== 'shiftComplete';
    if (runOverEl) runOverEl.hidden = state.menu.screen !== 'runOver';
    if (spendStarsScreenEl) spendStarsScreenEl.hidden = state.menu.screen !== 'spendStars';
    if (state.menu.screen !== 'spendStars') {
      spendStarsTab = 'upgrades';
    }
    if (leaveEl) leaveEl.hidden = state.menu.screen !== 'playing';
    if (state.menu.screen === 'paused') {
      renderPauseBuildSummary();
    } else {
      setPauseNotice('');
    }
    if (state.menu.screen !== 'settings') {
      if (keybindCapture) setKeybindCapture(null);
      setKeybindNotice('', false);
      setHintsResetNotice('');
      if (state.resetConfirm.pending) cancelReset(state.resetConfirm);
      if (state.importConfirm?.pending) cancelSaveImport(state.importConfirm);
      if (importPanelEl) importPanelEl.hidden = true;
      setSaveDataStatus('', false);
      syncResetConfirmUi();
    }
    void mobileShell.setScreen(state.menu.screen);
    syncPwaUpdateBanner();
    const screenChanged = lastRenderedScreen !== state.menu.screen;
    lastRenderedScreen = state.menu.screen;
    if (screenChanged && state.menu.screen !== 'playing' && state.menu.screen !== 'title') {
      const activeModal =
        state.menu.screen === 'paused'
          ? pauseScreenEl
          : state.menu.screen === 'settings'
            ? settingsScreenEl
            : state.menu.screen === 'levelUp'
              ? perkScreenEl
              : state.menu.screen === 'shop'
                ? shopScreenEl
                : state.menu.screen === 'shiftComplete'
                  ? shiftCompleteScreenEl
                  : state.menu.screen === 'runOver'
                    ? runOverEl
                    : state.menu.screen === 'spendStars'
                      ? spendStarsScreenEl
                      : null;
      if (activeModal && typeof activeModal.querySelector === 'function') {
        const firstFocusable = activeModal.querySelector(
          'button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled)',
        );
        firstFocusable?.focus?.();
      }
    }
  }

  // Bind DOM listeners.
  if (pwaReloadBtnEl) {
    pwaReloadBtnEl.addEventListener('click', () => onPwaReload?.());
  }
  const playBtn = doc.getElementById('play');
  if (playBtn) {
    playBtn.addEventListener('click', () => {
      void mobileShell.onPlayGesture();
      getActions().startFreshRun(play);
    });
  }
  if (resumeRunBtn) {
    resumeRunBtn.addEventListener('click', () => {
      void mobileShell.onPlayGesture();
      getActions().resumeSavedRun();
    });
  }
  const titleSpendStarsBtn = doc.getElementById('title-spend-stars');
  if (titleSpendStarsBtn) {
    titleSpendStarsBtn.addEventListener('click', () => getActions().openSpendStarsScreen());
  }
  const spendStarsBtn = doc.getElementById('spend-stars');
  if (spendStarsBtn) {
    spendStarsBtn.addEventListener('click', () => getActions().openSpendStarsScreen());
  }
  if (spendStarsTabUpgradesEl) {
    bindHudButtonClick(spendStarsTabUpgradesEl, () => setSpendStarsTab('upgrades'));
  }
  if (spendStarsTabMilestonesEl) {
    bindHudButtonClick(spendStarsTabMilestonesEl, () => setSpendStarsTab('milestones'));
  }
  if (spendStarsRefundEl) {
    bindHudButtonClick(spendStarsRefundEl, () => getActions().refundPassiveUpgradesAction());
  }
  const spendStarsBackBtn = doc.getElementById('spend-stars-back');
  if (spendStarsBackBtn) {
    bindHudButtonClick(spendStarsBackBtn, () => getActions().closeSpendStarsScreen());
  }
  const spendStarsDriveBtn = doc.getElementById('spend-stars-drive');
  if (spendStarsDriveBtn) {
    bindHudButtonClick(spendStarsDriveBtn, () => {
      void mobileShell.onPlayGesture();
      getActions().startFreshRun(driveAgain);
    });
  }
  const driveAgainBtn = doc.getElementById('drive-again');
  if (driveAgainBtn) {
    driveAgainBtn.addEventListener('click', () => {
      void mobileShell.onPlayGesture();
      getActions().startFreshRun(driveAgain);
    });
  }
  if (runOverTitleBtnEl) {
    runOverTitleBtnEl.addEventListener('click', () => getActions().leaveToTitle());
  }
  for (const btn of settingsTabEls) {
    btn.addEventListener('click', () => {
      setSettingsTab(btn.dataset?.settingsTab);
    });
  }
  if (settingsTabsEl) {
    settingsTabsEl.addEventListener('keydown', (e) => {
      const idx = SETTINGS_TABS.indexOf(settingsTab);
      if (idx < 0) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault?.();
        setSettingsTab(SETTINGS_TABS[(idx + 1) % SETTINGS_TABS.length], { focusTab: true });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault?.();
        setSettingsTab(
          SETTINGS_TABS[(idx - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length],
          { focusTab: true },
        );
      } else if (e.key === 'Home') {
        e.preventDefault?.();
        setSettingsTab(SETTINGS_TABS[0], { focusTab: true });
      } else if (e.key === 'End') {
        e.preventDefault?.();
        setSettingsTab(SETTINGS_TABS[SETTINGS_TABS.length - 1], { focusTab: true });
      }
    });
  }
  if (leaveEl) {
    bindHudButtonClick(leaveEl, () => getActions().leaveToTitle());
  }
  if (muteBtn) {
    bindHudButtonClick(muteBtn, () => {
      setSoundEnabled(state.settings, !state.settings.sound);
      syncSettingsUi();
    });
  }
  if (pauseBtnEl) {
    pauseBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    bindHudButtonClick(pauseBtnEl, () => getActions().openPauseMenu());
  }
  if (pauseResumeEl) pauseResumeEl.addEventListener('click', () => getActions().resumeFromPause());
  if (pauseSettingsEl) {
    pauseSettingsEl.addEventListener('click', () => getActions().openSettingsMenu());
  }
  if (pauseAbandonEl) {
    pauseAbandonEl.addEventListener('click', () => getActions().abandonCurrentRun());
  }
  if (titleSettingsEl) {
    titleSettingsEl.addEventListener('click', () => getActions().openSettingsMenu());
  }
  if (settingsCloseEl) {
    settingsCloseEl.addEventListener('click', () => getActions().closeSettingsMenu());
  }
  if (settingSoundEl) {
    settingSoundEl.addEventListener('click', () => {
      setSoundEnabled(state.settings, !state.settings.sound);
      syncSettingsUi();
    });
  }
  function bindVolumeSlider(inputEl, field) {
    if (!inputEl) return;
    const onSlide = () => {
      const pct = Math.max(0, Math.min(100, Number(inputEl.value) || 0));
      state.settings[field] = pct / 100;
      saveSettings(state.settings);
      syncAudioSettingsUi();
    };
    inputEl.addEventListener('input', onSlide);
    inputEl.addEventListener('change', onSlide);
  }
  bindVolumeSlider(settingMasterVolumeEl, 'masterVolume');
  bindVolumeSlider(settingSfxVolumeEl, 'sfxVolume');
  bindVolumeSlider(settingMusicVolumeEl, 'musicVolume');
  if (settingShakeEl) {
    settingShakeEl.addEventListener('click', () => {
      setCameraShakeEnabled(state.settings, !state.settings.cameraShake, storage);
      syncSettingsUi();
    });
  }
  if (settingReducedMotionEl) {
    settingReducedMotionEl.addEventListener('click', () => {
      setReducedMotionEnabled(state.settings, !state.settings.reducedMotion, storage);
      syncGraphicsSettingsUi();
    });
  }
  if (settingGraphicsQualityEl) {
    settingGraphicsQualityEl.addEventListener('change', () => {
      const next = VALID_GRAPHICS_QUALITIES.includes(settingGraphicsQualityEl.value)
        ? settingGraphicsQualityEl.value
        : 'auto';
      state.settings.graphicsQuality = next;
      saveSettings(state.settings);
      onGraphicsQualityChange?.(next);
      syncGraphicsSettingsUi();
    });
  }
  if (settingPerfHudEl) {
    settingPerfHudEl.addEventListener('click', () => {
      state.settings.perfHud = !state.settings.perfHud;
      saveSettings(state.settings);
      onPerfHudChange?.(state.settings.perfHud);
      syncGraphicsSettingsUi();
    });
  }
  if (settingDeadzoneEl) {
    settingDeadzoneEl.addEventListener('input', () => {
      const pct = Number(settingDeadzoneEl.value);
      state.settings.gamepadDeadzone = clampGamepadDeadzone(pct / 100);
      saveSettings(state.settings);
      onControlsSettingsChange?.();
      syncControlsSettingsUi();
    });
  }
  for (const btn of touchSizeOptionEls) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.touchSize === 'large' ? 'large' : 'medium';
      state.settings.touchSize = next;
      saveSettings(state.settings);
      onControlsSettingsChange?.();
      syncControlsSettingsUi();
    });
  }
  if (settingAimAssistEl) {
    settingAimAssistEl.addEventListener('click', () => {
      state.settings.aimAssist = state.settings.aimAssist === false;
      saveSettings(state.settings);
      onControlsSettingsChange?.();
      syncControlsSettingsUi();
    });
  }
  if (settingRumbleEl) {
    settingRumbleEl.addEventListener('click', () => {
      state.settings.rumble = state.settings.rumble === false;
      saveSettings(state.settings, storage);
      onControlsSettingsChange?.();
      syncControlsSettingsUi();
    });
  }
  if (settingResetHintsEl) {
    bindHudButtonClick(settingResetHintsEl, () => {
      resetOnboardingHints(state.settings, storage);
      onHintsReset?.();
      setHintsResetNotice(
        'Onboarding hints reset — hints will replay during Grace and Deliveries 1–2.',
      );
    });
  }
  if (settingResetKeysEl) {
    settingResetKeysEl.addEventListener('click', () => {
      setKeybindCapture(null);
      const defaults = resetKeybindings();
      state.settings.keybindings = serializeKeybindingsForSettings(defaults);
      saveSettings(state.settings, storage);
      onControlsSettingsChange?.();
      setKeybindNotice('Keybindings reset to defaults.', false);
      renderKeybindingsUi();
    });
  }
  if (settingExportSaveEl) {
    settingExportSaveEl.addEventListener('click', () => {
      const json = serializeSaveExport();
      const downloaded = triggerJsonDownload(json);
      void requestPersistentStorage({ navigatorObj: win.navigator, userInitiated: true });
      const kb = (json.length / 1024).toFixed(1);
      setSaveDataStatus(
        downloaded ? `Save exported (${kb} KB).` : `Save prepared (${kb} KB).`,
        false,
      );
    });
  }
  if (settingImportSaveEl) {
    settingImportSaveEl.addEventListener('click', () => {
      if (!importPanelEl) return;
      const opening = importPanelEl.hidden;
      importPanelEl.hidden = !opening;
      cancelSaveImport(state.importConfirm);
      setSaveDataStatus('', false);
      syncDataSettingsUi();
      if (opening && settingImportTextEl) settingImportTextEl.focus();
    });
  }
  if (settingImportPanelCloseEl) {
    settingImportPanelCloseEl.addEventListener('click', () => {
      if (importPanelEl) importPanelEl.hidden = true;
      cancelSaveImport(state.importConfirm);
      setSaveDataStatus('', false);
      syncDataSettingsUi();
    });
  }
  if (settingImportFileBtnEl && settingImportFileEl) {
    settingImportFileBtnEl.addEventListener('click', () => settingImportFileEl.click());
    settingImportFileEl.addEventListener('change', async () => {
      const file = settingImportFileEl.files?.[0];
      settingImportFileEl.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        if (settingImportTextEl) settingImportTextEl.value = text;
        stageImportFromText(text);
      } catch {
        setSaveDataStatus('Could not read the selected file.', true);
      }
    });
  }
  if (settingImportStageEl) {
    settingImportStageEl.addEventListener('click', () => {
      stageImportFromText(settingImportTextEl?.value ?? '');
    });
  }
  if (settingImportCancelEl) {
    settingImportCancelEl.addEventListener('click', () => {
      cancelSaveImport(state.importConfirm);
      syncDataSettingsUi();
      setSaveDataStatus('Import cancelled.', false);
    });
  }
  if (settingImportConfirmEl) {
    settingImportConfirmEl.addEventListener('click', () => {
      const res = getActions().confirmImportedSave();
      if (res?.ok) {
        if (importPanelEl) importPanelEl.hidden = true;
        if (settingImportTextEl) settingImportTextEl.value = '';
        void requestPersistentStorage({ navigatorObj: win.navigator, userInitiated: true });
        setSaveDataStatus(`Save imported (★ ${res.summary.stars} restored).`, false);
      } else {
        setSaveDataStatus(res?.error ?? 'Save import failed.', true);
      }
      syncDataSettingsUi();
    });
  }
  if (settingResetEl) {
    settingResetEl.addEventListener('click', () => {
      requestReset(state.resetConfirm);
      syncResetConfirmUi();
    });
  }
  if (settingResetCancelEl) {
    settingResetCancelEl.addEventListener('click', () => {
      cancelReset(state.resetConfirm);
      syncResetConfirmUi();
    });
  }
  if (settingResetConfirmEl) {
    settingResetConfirmEl.addEventListener('click', () => getActions().resetAllProgress());
  }
  if (perkRerollEl) perkRerollEl.addEventListener('click', () => getActions().rerollPerks?.());
  if (shopCloseEl) shopCloseEl.addEventListener('click', () => getActions().closeGunShop());
  if (shiftCashOutBtnEl) {
    shiftCashOutBtnEl.addEventListener('click', () => getActions().cashOutShiftAction?.());
  }
  if (shiftEnterOvertimeBtnEl) {
    shiftEnterOvertimeBtnEl.addEventListener('click', () => getActions().enterOvertimeAction?.());
  }

  win.addEventListener('keydown', (e) => {
    const actions = getActions();
    if (keybindCapture && state.menu.screen === 'settings') {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (e.code === 'Escape') {
        cancelKeybindCapture('Rebinding cancelled.');
        return;
      }
      const { action, slot } = keybindCapture;
      const res = rebindAction(state.settings.keybindings, action, slot, e.code, e.key);
      setKeybindCapture(null);
      if (!res.ok) {
        setKeybindNotice(res.notice || 'That key cannot be bound.', true);
        renderKeybindingsUi();
        return;
      }
      state.settings.keybindings = serializeKeybindingsForSettings(res.state);
      saveSettings(state.settings, storage);
      onControlsSettingsChange?.();
      setKeybindNotice(res.notice, false);
      renderKeybindingsUi();
      return;
    }
    if (e.code === 'Escape') {
      if (state.menu.screen === 'shop') {
        e.preventDefault();
        actions.closeGunShop();
        return;
      }
      if (state.menu.screen === 'playing') {
        e.preventDefault();
        actions.openPauseMenu();
        return;
      }
      if (state.menu.screen === 'paused') {
        e.preventDefault();
        actions.resumeFromPause();
        return;
      }
      if (state.menu.screen === 'settings') {
        e.preventDefault();
        actions.closeSettingsMenu();
        return;
      }
      if (state.menu.screen === 'spendStars') {
        e.preventDefault();
        actions.closeSpendStarsScreen();
        return;
      }
    }
    if (
      (state.menu.screen === 'playing' || state.menu.screen === 'paused') &&
      !e.repeat &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      matchesAction(normalizeKeybindings(state.settings.keybindings), 'pause', e.code)
    ) {
      e.preventDefault?.();
      if (state.menu.screen === 'playing') actions.openPauseMenu();
      else actions.resumeFromPause();
      return;
    }
    if (state.menu.screen !== 'shop') return;
    if (e.code.startsWith('Digit')) {
      const idx = Number(e.code.slice(5)) - 1;
      const offers = actions.getActiveShopOffers();
      if (idx >= 0 && idx < offers.length) {
        e.preventDefault();
        actions.purchaseShopOffer(offers[idx].key);
      }
    }
  });

  syncSettingsUi();

  return {
    renderMenu,
    renderShiftCompleteModal,
    renderRunOverSummary,
    renderSpendStarsScreen,
    setSpendStarsTab,
    getSpendStarsTab() {
      return spendStarsTab;
    },
    setSettingsTab,
    getSettingsTab() {
      return settingsTab;
    },
    renderPerkModal,
    renderPauseBuildSummary,
    renderShopModal,
    syncAudioSettingsUi,
    syncGraphicsSettingsUi,
    syncControlsSettingsUi,
    syncDataSettingsUi,
    syncResetConfirmUi,
    syncSettingsUi,
    updateLoadingProgress,
    setLoadingOverlayVisible,
    syncPwaUpdateBanner,
    markPwaNeedsRefresh,
    setPauseNotice,
    setOnKeybindCaptureChange(fn) {
      keybindCaptureCallback = fn;
    },
    isKeybindCapturing() {
      return keybindCapture !== null;
    },
    mobileShell,
  };
}
