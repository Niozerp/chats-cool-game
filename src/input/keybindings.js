// Pure Desktop keybinding model, physical KeyboardEvent.code matching, captured
// event.key display labels with static fallback, conflict auto-swap, reserved
// keys, persistence helpers, and backend-aware hint formatting (ticket #130).
// Zero DOM or Three.js dependencies.

export const KEYBIND_ACTIONS = Object.freeze([
  Object.freeze({ id: 'throttle', label: 'Throttle' }),
  Object.freeze({ id: 'brake', label: 'Brake / Reverse' }),
  Object.freeze({ id: 'steerLeft', label: 'Steer Left' }),
  Object.freeze({ id: 'steerRight', label: 'Steer Right' }),
  Object.freeze({ id: 'handbrake', label: 'Handbrake / Drift' }),
  Object.freeze({ id: 'action', label: 'Enter / Exit / Swap' }),
  Object.freeze({ id: 'pause', label: 'Pause' }),
]);

export const DEFAULT_KEYBINDINGS = Object.freeze({
  throttle: Object.freeze(['KeyW', 'ArrowUp']),
  brake: Object.freeze(['KeyS', 'ArrowDown']),
  steerLeft: Object.freeze(['KeyA', 'ArrowLeft']),
  steerRight: Object.freeze(['KeyD', 'ArrowRight']),
  handbrake: Object.freeze(['Space', null]),
  action: Object.freeze(['KeyE', null]),
  pause: Object.freeze(['KeyP', null]),
});

export const RESERVED_KEY_CODES = new Set([
  'Escape',
  'MetaLeft',
  'MetaRight',
  'Tab',
  'ContextMenu',
  'OSLeft',
  'OSRight',
]);

const STATIC_CODE_LABELS = Object.freeze({
  Space: 'Space',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ShiftLeft: 'L-Shift',
  ShiftRight: 'R-Shift',
  ControlLeft: 'L-Ctrl',
  ControlRight: 'R-Ctrl',
  AltLeft: 'L-Alt',
  AltRight: 'R-Alt',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Backspace: 'Bksp',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Home: 'Home',
  End: 'End',
  Insert: 'Ins',
  Delete: 'Del',
  Escape: 'Esc',
  Tab: 'Tab',
  MetaLeft: 'Meta',
  MetaRight: 'Meta',
  OSLeft: 'Meta',
  OSRight: 'Meta',
  ContextMenu: 'Menu',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
});

const UNUSABLE_KEYS = new Set(['Unidentified', 'Dead', 'Process', '']);
const LABEL_STORAGE_PREFIX = 'label:';
const UNBOUND_SENTINEL = 'NONE';
const ACTION_ID_SET = new Set(KEYBIND_ACTIONS.map((a) => a.id));
const ACTION_TITLES = new Map(KEYBIND_ACTIONS.map((a) => [a.id, a.label]));

export function isReservedKeyCode(code) {
  return typeof code === 'string' && RESERVED_KEY_CODES.has(code.trim());
}

export function getActionTitle(action) {
  return ACTION_TITLES.get(action) ?? String(action ?? '');
}

function cloneDefaultBindings() {
  const bindings = {};
  for (const { id } of KEYBIND_ACTIONS) {
    bindings[id] = [...DEFAULT_KEYBINDINGS[id]];
  }
  return bindings;
}

function promoteSlotPair(pair) {
  const first = typeof pair?.[0] === 'string' && pair[0].trim() ? pair[0].trim() : null;
  const second = typeof pair?.[1] === 'string' && pair[1].trim() ? pair[1].trim() : null;
  if (first === null && second !== null) return [second, null];
  if (first !== null && second === first) return [first, null];
  return [first, second];
}

function sanitizeCode(code) {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  if (!trimmed || trimmed === UNBOUND_SENTINEL || isReservedKeyCode(trimmed)) return null;
  return trimmed;
}

export function formatCodeLabel(code, labels = null) {
  if (typeof code !== 'string' || !code.trim()) return '';
  const trimmed = code.trim();
  if (labels && typeof labels[trimmed] === 'string' && labels[trimmed].trim()) {
    return labels[trimmed].trim();
  }
  if (Object.hasOwn(STATIC_CODE_LABELS, trimmed)) {
    return STATIC_CODE_LABELS[trimmed];
  }
  if (/^Key[A-Z]$/.test(trimmed)) return trimmed.slice(3);
  if (/^Digit[0-9]$/.test(trimmed)) return trimmed.slice(5);
  if (/^Numpad[0-9]$/.test(trimmed)) return `Num ${trimmed.slice(6)}`;
  return trimmed;
}

export function sanitizeKeyLabel(rawKey, fallbackCode = '') {
  if (typeof rawKey === 'string') {
    if (rawKey === ' ') return 'Space';
    const trimmed = rawKey.trim();
    if (!UNUSABLE_KEYS.has(trimmed)) {
      if (trimmed === 'Shift' || trimmed === 'Control' || trimmed === 'Alt' || trimmed === 'Meta') {
        return formatCodeLabel(fallbackCode);
      }
      if (Object.hasOwn(STATIC_CODE_LABELS, trimmed)) {
        return STATIC_CODE_LABELS[trimmed];
      }
      if (trimmed.length === 1) return trimmed.toUpperCase();
      if (trimmed.length <= 12) return trimmed;
    }
  }
  return formatCodeLabel(fallbackCode);
}

export function normalizeKeybindings(raw) {
  const bindings = cloneDefaultBindings();
  const labels = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { bindings, labels };
  }

  const isStructured =
    (raw.bindings && typeof raw.bindings === 'object' && !Array.isArray(raw.bindings)) ||
    (raw.labels && typeof raw.labels === 'object' && !Array.isArray(raw.labels));
  const bindingSource = isStructured ? (raw.bindings ?? {}) : raw;
  const explicitActions = new Set();

  for (const { id } of KEYBIND_ACTIONS) {
    if (!Object.hasOwn(bindingSource, id)) continue;
    const entry = bindingSource[id];
    explicitActions.add(id);
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      bindings[id] = trimmed === UNBOUND_SENTINEL ? [null, null] : [sanitizeCode(trimmed), null];
    } else if (Array.isArray(entry)) {
      if (entry.length === 1 && entry[0] === UNBOUND_SENTINEL) {
        bindings[id] = [null, null];
      } else {
        bindings[id] = promoteSlotPair([sanitizeCode(entry[0]), sanitizeCode(entry[1])]);
      }
    }
  }

  // Deduplicate codes so explicit overrides never collide with remaining defaults.
  const seen = new Set();
  for (const { id } of KEYBIND_ACTIONS) {
    if (!explicitActions.has(id)) continue;
    bindings[id] = promoteSlotPair(
      bindings[id].map((code) => {
        if (!code || seen.has(code)) return null;
        seen.add(code);
        return code;
      }),
    );
  }
  for (const { id } of KEYBIND_ACTIONS) {
    if (explicitActions.has(id)) continue;
    bindings[id] = promoteSlotPair(
      bindings[id].map((code) => {
        if (!code || seen.has(code)) return null;
        seen.add(code);
        return code;
      }),
    );
  }

  if (isStructured && raw.labels && typeof raw.labels === 'object') {
    for (const [code, label] of Object.entries(raw.labels)) {
      if (typeof code === 'string' && typeof label === 'string' && label.trim()) {
        labels[code.trim()] = label.trim();
      }
    }
  } else {
    for (const [key, value] of Object.entries(raw)) {
      if (!key.startsWith(LABEL_STORAGE_PREFIX)) continue;
      const code = key.slice(LABEL_STORAGE_PREFIX.length).trim();
      if (code && typeof value === 'string' && value.trim()) {
        labels[code] = value.trim();
      }
    }
  }

  return { bindings, labels };
}

export function createKeybindingsState(initial = null) {
  return normalizeKeybindings(initial);
}

export function resetKeybindings() {
  return { bindings: cloneDefaultBindings(), labels: {} };
}

export function serializeKeybindingsForSettings(kbState) {
  const normalized = normalizeKeybindings(kbState);
  const out = {};
  const activeCodes = new Set();
  for (const { id } of KEYBIND_ACTIONS) {
    const slots = normalized.bindings[id];
    const def = DEFAULT_KEYBINDINGS[id];
    if (slots[0]) activeCodes.add(slots[0]);
    if (slots[1]) activeCodes.add(slots[1]);
    if (slots[0] !== def[0] || slots[1] !== def[1]) {
      if (slots[0] === null && slots[1] === null) {
        out[id] = [UNBOUND_SENTINEL];
      } else if (slots[1] === null) {
        out[id] = [slots[0]];
      } else {
        out[id] = [slots[0], slots[1]];
      }
    }
  }
  for (const [code, label] of Object.entries(normalized.labels)) {
    if (!activeCodes.has(code)) continue;
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 32) continue;
    const key = `${LABEL_STORAGE_PREFIX}${code}`;
    if (key.length > 32) continue;
    if (label.trim() !== formatCodeLabel(code)) {
      out[key] = label.trim();
    }
  }
  return out;
}

export function rebindAction(kbState, action, slot, code, rawKey = '') {
  const current = normalizeKeybindings(kbState);
  if (!ACTION_ID_SET.has(action) || (slot !== 0 && slot !== 1)) {
    return { ok: false, reason: 'invalid-target', notice: '', state: current };
  }
  if (typeof code !== 'string' || !code.trim()) {
    return { ok: false, reason: 'invalid-code', notice: '', state: current };
  }
  const nextCode = code.trim();
  if (isReservedKeyCode(nextCode)) {
    const reservedLabel = formatCodeLabel(nextCode);
    return {
      ok: false,
      reason: 'reserved',
      notice: `${reservedLabel} is reserved and cannot be bound.`,
      state: current,
    };
  }

  const nextBindings = {};
  for (const { id } of KEYBIND_ACTIONS) {
    nextBindings[id] = [...current.bindings[id]];
  }
  const nextLabels = { ...current.labels };
  const capturedLabel = sanitizeKeyLabel(rawKey, nextCode);
  if (capturedLabel) {
    nextLabels[nextCode] = capturedLabel;
  }

  const prevCode = nextBindings[action][slot];
  let conflictAction = null;
  let conflictSlot = -1;
  for (const { id } of KEYBIND_ACTIONS) {
    const idx = nextBindings[id].indexOf(nextCode);
    if (idx !== -1) {
      conflictAction = id;
      conflictSlot = idx;
      break;
    }
  }

  // Same action and slot: only update display label if needed.
  if (conflictAction === action && conflictSlot === slot) {
    return {
      ok: true,
      swapped: false,
      notice: '',
      state: { bindings: nextBindings, labels: nextLabels },
    };
  }

  // Binding an action's sole primary key into its own empty secondary slot is a no-op.
  if (conflictAction === action && conflictSlot === 0 && slot === 1 && prevCode === null) {
    return {
      ok: true,
      swapped: false,
      notice: '',
      state: { bindings: nextBindings, labels: nextLabels },
    };
  }

  if (conflictAction !== null) {
    nextBindings[action][slot] = nextCode;
    nextBindings[conflictAction][conflictSlot] = prevCode;
    nextBindings[action] = promoteSlotPair(nextBindings[action]);
    nextBindings[conflictAction] = promoteSlotPair(nextBindings[conflictAction]);
    const otherTitle = getActionTitle(conflictAction);
    const otherUnbound =
      nextBindings[conflictAction][0] === null && nextBindings[conflictAction][1] === null;
    const notice = otherUnbound
      ? `Moved [${capturedLabel}] from ${otherTitle} (${otherTitle} is now unbound).`
      : `Swapped [${capturedLabel}] with ${otherTitle}.`;
    return {
      ok: true,
      swapped: true,
      swappedWith: conflictAction,
      swappedSlot: conflictSlot,
      notice,
      state: { bindings: nextBindings, labels: nextLabels },
    };
  }

  nextBindings[action][slot] = nextCode;
  nextBindings[action] = promoteSlotPair(nextBindings[action]);
  return {
    ok: true,
    swapped: false,
    notice: `Bound ${getActionTitle(action)} to [${capturedLabel}].`,
    state: { bindings: nextBindings, labels: nextLabels },
  };
}

const DRIVING_ACTION_IDS = ['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake'];
const MODIFIER_TOLERANT_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Insert',
  'Delete',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'Enter',
  'NumpadEnter',
  'Backspace',
]);

export function isModifierTolerantCode(code) {
  if (typeof code !== 'string') return false;
  return MODIFIER_TOLERANT_CODES.has(code) || code.startsWith('Numpad');
}

export function getDrivingKeyCodes(kbState) {
  const kb = normalizeKeybindings(kbState);
  const set = new Set();
  for (const id of DRIVING_ACTION_IDS) {
    for (const code of kb.bindings[id]) {
      if (code) set.add(code);
    }
  }
  return set;
}

const PREVENT_DEFAULT_CANDIDATE_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Backspace',
  'Enter',
  'NumpadEnter',
  'Slash',
  'Quote',
]);

export function getPreventDefaultKeyCodes(kbState) {
  const kb = normalizeKeybindings(kbState);
  const set = new Set();
  for (const { id } of KEYBIND_ACTIONS) {
    for (const code of kb.bindings[id]) {
      if (code && PREVENT_DEFAULT_CANDIDATE_CODES.has(code)) {
        set.add(code);
      }
    }
  }
  return set;
}

export function getBoundGameplayCodes(kbState) {
  const kb = normalizeKeybindings(kbState);
  const set = new Set();
  for (const { id } of KEYBIND_ACTIONS) {
    for (const code of kb.bindings[id]) {
      if (code) set.add(code);
    }
  }
  return set;
}

export function matchesAction(kbState, action, code) {
  if (!kbState || !code || typeof code !== 'string') return false;
  const slots = kbState.bindings?.[action];
  if (!Array.isArray(slots)) return false;
  return slots[0] === code || slots[1] === code;
}

export function getPrimaryKeyLabel(kbState, action) {
  const kb = kbState?.bindings ? kbState : normalizeKeybindings(kbState);
  const slots = kb.bindings?.[action];
  const code = Array.isArray(slots) ? (slots[0] ?? slots[1] ?? null) : null;
  return formatCodeLabel(code, kb.labels ?? null);
}

const GAMEPAD_CONTROLS_HINT =
  'L-Stick Steer/Move · RT/LT Gas/Brake · LB/A Drift · R-Stick Aim · X/Y Action · Start Pause';

export function formatControlsHint(backend, kbState = null) {
  if (backend === 'gamepad') return GAMEPAD_CONTROLS_HINT;
  if (backend !== 'desktop') return '';
  const kb = normalizeKeybindings(kbState);
  const t = getPrimaryKeyLabel(kb, 'throttle') || '—';
  const l = getPrimaryKeyLabel(kb, 'steerLeft') || '—';
  const b = getPrimaryKeyLabel(kb, 'brake') || '—';
  const r = getPrimaryKeyLabel(kb, 'steerRight') || '—';
  const allSingleLetters =
    t.length === 1 && l.length === 1 && b.length === 1 && r.length === 1 &&
    /^[A-Z0-9]$/.test(t) && /^[A-Z0-9]$/.test(l) && /^[A-Z0-9]$/.test(b) && /^[A-Z0-9]$/.test(r);
  const drive = allSingleLetters ? `${t}${l}${b}${r}` : `${t}/${l}/${b}/${r}`;
  const handbrake = getPrimaryKeyLabel(kb, 'handbrake') || '—';
  const action = getPrimaryKeyLabel(kb, 'action') || '—';
  const pauseKey = getPrimaryKeyLabel(kb, 'pause');
  const pauseLabel = pauseKey ? `${pauseKey}/Esc` : 'Esc';
  return `${drive} Drive/Walk · ${handbrake} Handbrake · Mouse Aim · ${action} Enter/Exit/Swap · ${pauseLabel} Pause`;
}

export async function enrichKeybindingLabelsFromLayout(kbState, nav = globalThis.navigator) {
  const base = createKeybindingsState(kbState);
  if (typeof nav?.keyboard?.getLayoutMap !== 'function') {
    return { updated: false, state: base };
  }
  try {
    const layoutMap = await nav.keyboard.getLayoutMap();
    if (!layoutMap || typeof layoutMap.get !== 'function') {
      return { updated: false, state: base };
    }
    let updated = false;
    for (const { id } of KEYBIND_ACTIONS) {
      for (const code of base.bindings[id]) {
        if (!code || Object.hasOwn(base.labels, code)) continue;
        const rawKey = layoutMap.get(code);
        if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
        const label = sanitizeKeyLabel(rawKey, code);
        if (label && label !== formatCodeLabel(code)) {
          base.labels[code] = label;
          updated = true;
        }
      }
    }
    return { updated, state: base };
  } catch {
    return { updated: false, state: base };
  }
}
