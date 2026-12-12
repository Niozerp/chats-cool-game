# Browser Gamepad API, Rebindable Controls, and Cross-Platform Polish

*Research report for [Niozerp/chats-cool-game#99](https://github.com/Niozerp/chats-cool-game/issues/99). Grounded against primary specifications (W3C, WHATWG), MDN Web Docs / `mdn/browser-compat-data`, and WebKit documentation, and mapped onto the current codebase (`ADR-0005`, `src/input.js`, `src/desktopControls.js`, `src/touchControls.js`, `src/aimStick.js`, `src/settings.js`, `src/metaProgression.js`, `src/checkpoint.js`, `dev.html`).*

---

## Executive Summary & Recommendations

1. **Gamepad API fits ADR-0005 cleanly as a third, isolated `'gamepad'` Input backend** (`src/gamepadControls.js`) plugged into `src/main.js`'s `inputBackends` adapter table alongside `desktop` and `touch`. Poll `navigator.getGamepads()` once per frame, gate hot-swap switching on input above a `0.25` activity threshold (ignoring stick drift), and use radial scaled deadzones (`0.15` inner / `0.95` outer) with a twin-stick aim curve matching `src/aimStick.js`.
2. **Haptics are progressive enhancement only.** `Gamepad.vibrationActuator.playEffect("dual-rumble")` works in Chrome/Edge and macOS Safari 16.4+, but is **unsupported in Firefox, Firefox Android, and iOS Safari**. `navigator.vibrate()` works on Chrome/Samsung Android, but is **unsupported in all Safari/iOS browsers and removed in Firefox 129+**. Feature-detect both and fail silently.
3. **Key rebinding should keep `KeyboardEvent.code` for matching** (as `src/desktopControls.js` already does) so physical hand positions hold across QWERTY, AZERTY, and Dvorak. Because `navigator.keyboard.getLayoutMap()` is **Chromium-only** (unsupported in Firefox and Safari), capture and store the user's `event.key` display label at rebind time with a `code`→label fallback table.
4. **Mobile fullscreen & orientation lock cannot be relied upon on iPhone.** `Element.requestFullscreen()` is unsupported on iPhone Safari (iPadOS only), and `screen.orientation.lock()` is unsupported across all Safari/iOS versions. Ship a lightweight, non-blocking portrait rotate prompt (matching `IDENTITY.md`), add `viewport-fit=cover` + `env(safe-area-inset-*)` to `dev.html`, use `navigator.wakeLock` (Baseline 2025; fixed for iOS Home Screen PWAs in iOS 18.4) during active play, and offer an installable Web App Manifest (`display: "standalone"`) for chrome-free iPhone play.
5. **Keep `localStorage` for save data (< 5 KB total) and add JSON Export/Import.** Moving to IndexedDB does **not** escape Safari's 7-day ITP proactive eviction (WebKit evicts all script-writable storage for an origin atomically). Keep synchronous `localStorage` with schema versions, call `navigator.storage.persist()` opportunistically (avoiding Firefox's cold-start permission prompt), and add a copy/paste or file Export/Import save tool in Settings.

---

## 1. Gamepad API & ADR-0005 Integration

### 1.1 Standard Mapping vs. Non-Standard Controllers

- The Gamepad API is **Baseline (Widely Available)** across Chrome 21+, Edge 12+, Firefox 29+ (Android 32+), and Safari / iOS Safari 10.1+ ([MDN Gamepad BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Gamepad.json)).
- When the browser recognizes a controller (Xbox, PlayStation DualShock/DualSense, Switch Pro, Steam Deck, MFi/Xbox/PS Bluetooth pads on iOS/Android), `gamepad.mapping` equals `"standard"`, guaranteeing the **W3C Standard Gamepad** layout ([W3C Gamepad Spec](https://w3c.github.io/gamepad/)):

| Index | Standard Button | Recommended Game Action (*Blink and It's Over*) |
| --- | --- | --- |
| `0` | Bottom face (A / Cross) | Enter/Exit Car & Swap Gun (`action`), Menu Confirm |
| `1` | Right face (B / Circle) | Handbrake / Drift (alt), Menu Back/Cancel |
| `2` | Left face (X / Square) | Enter/Exit Car (alt) or Shop interact |
| `3` | Top face (Y / Triangle) | Jump (`jump` when On foot) |
| `4` | Left bumper (LB / L1) | Handbrake / Drift (`handbrake`) |
| `5` | Right bumper (RB / R1) | Fire override (optional) / Jump alt |
| `6` | Left trigger (LT / L2, analog `0..1`) | Brake / Reverse (`throttle` negative) |
| `7` | Right trigger (RT / R2, analog `0..1`) | Throttle (`throttle` positive) |
| `8` | Center-left (View / Share) | Reserved / Map or Stats |
| `9` | Center-right (Menu / Options) | Pause (`pause`) |
| `10` / `11` | L3 / R3 (stick clicks) | Unused by default (avoid accidental clicks) |
| `12–15` | D-pad Up / Down / Left / Right | Menu navigation (and optional steer/walk fallback) |
| `16` | Guide / Home button | Do not bind (intercepted by OS/Steam/iOS) |

| Axis | Standard Axis | Recommended Game Action |
| --- | --- | --- |
| `0` | Left Stick X (`-1` left, `+1` right) | Steer (`drive.steer`) / Walk X (`walk.moveX`) |
| `1` | Left Stick Y (`-1` up, `+1` down) | Walk Z (`-axes[1]`); optional fallback throttle when triggers idle |
| `2` | Right Stick X (`-1` left, `+1` right) | Twin-stick Aim X |
| `3` | Right Stick Y (`-1` up, `+1` down) | Twin-stick Aim Y |

- **Non-standard controllers (`gamepad.mapping === ""`):** DirectInput / generic USB pads may map triggers to axes or scramble button indices. Default to standard indices as best-effort, surface a small non-blocking notice in Settings ("Non-standard controller detected"), and allow future button remapping rather than shipping brittle USB VID/PID tables.

### 1.2 Polling Loop & Browser Quirks

- **Always poll fresh snapshots:** `navigator.getGamepads()` returns a sparse array (elements can be `null`). Per [MDN Using the Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API), **do not cache** the `Gamepad` object from `gamepadconnected`—Chromium returns a static snapshot whose button/axis values never mutate. Call `navigator.getGamepads()` inside `requestAnimationFrame` (in `inputBackends.gamepad.preFrame`) and look up by `index`.
- **Fingerprinting gate:** Per the [W3C Gamepad Spec](https://w3c.github.io/gamepad/), `navigator.getGamepads()` returns an empty array and `gamepadconnected` does not fire until the user presses a button or moves an axis while the page is focused/visible. Never show "No controller found" as an error; show "Press any button on controller".
- **`timestamp` caveat:** `Gamepad.timestamp` is useful for skipping unchanged frames in Chromium/Safari, but MDN notes inconsistent/missing support in older Firefox builds—do not rely solely on `timestamp` for edge detection; track `prevButtons` booleans explicitly for rising-edge triggers (`action`, `jump`, `pause`).
- **Disconnect handling:** Listen to `gamepaddisconnected`. If the disconnected `index` is the active controller, immediately zero `gamepadState` so throttle/aim do not stick, and if the game is currently in `'playing'`, open the Pause screen.

### 1.3 Deadzones, Response Curves, and Aim-Stick Ergonomics

- **Radial scaled deadzone (not axial):** An axial deadzone (`Math.abs(x) < dz`) creates sticky "cross" snapping along cardinal axes and feels poor for 360° twin-stick aiming and smooth arcade steering. Use a **radial scaled deadzone** for both sticks:
  ```js
  function applyRadialDeadzone(x, y, inner = 0.15, outer = 0.95, exponent = 1.6) {
    const mag = Math.hypot(x, y);
    if (mag <= inner) return { x: 0, y: 0, mag: 0 };
    const clamped = Math.min(mag, outer);
    const norm = (clamped - inner) / (outer - inner); // 0..1 smooth from 0
    const curved = Math.pow(norm, exponent);
    const scale = curved / mag;
    return { x: x * scale, y: y * scale, mag: norm };
  }
  ```
- **Driving feel:** Analog RT (`buttons[7].value`) minus LT (`buttons[6].value`) with a small trigger deadzone (`0.05`) gives true analog gas/brake. Left stick X steers directly (no `STEER_RAMP_UP` needed—that ramp is Desktop-only per ADR-0005). Optionally allow Left Stick Y forward/back when both triggers are `0` so one-handed/casual play works.
- **Aim-stick ergonomics:** Mirror `src/aimStick.js` (`AIM_FIRE_DEADZONE = 0.25`):
  - Deflecting the right stick past `inner = 0.15` sets `aimActive = true` and `aimYaw = Math.atan2(rx, -ry)` (exact same screen-space yaw convention as `src/aimStick.js:39`).
  - Deflecting past `0.25` sets `fire = true` (twin-stick auto-fire while aiming, matching Touch and keeping combat effortless while driving with RT/LT).
  - Use a gentler exponent (`1.0–1.2`) on the aim stick for crisp directional aiming, and `1.5–1.8` on the left steering stick for fine highway corrections at speed.

### 1.4 Vibration & Haptics Support Matrix

| API | Chrome / Edge (Desktop) | Chrome Android | Firefox (Desktop & Android) | Safari (macOS) | Safari (iOS) | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `Gamepad.vibrationActuator` + `playEffect("dual-rumble")` | 68+ / 79+ | 68+ | **No** (`false`) | 16.4+ | **No** (`false`) | [MDN GamepadHapticActuator BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/GamepadHapticActuator.json) |
| `playEffect("trigger-rumble")` | 126+ | 126+ | **No** | **No** | **No** | [MDN GamepadHapticActuator BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/GamepadHapticActuator.json) |
| `Gamepad.hapticActuators[0].pulse()` *(deprecated)* | **No** | **No** | 55+ *(scheduled removal, bug 2091012)* | **No** | **No** | [MDN Gamepad BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Gamepad.json) |
| `navigator.vibrate(pattern)` *(phone haptics)* | 32+ / 79+ | Yes | **No** (removed in FF 129 desktop; partial Android) | **No** | **No** | [Can I Use / MDN Vibration](https://caniuse.com/mdn-api_navigator_vibrate) |

**Takeaways for implementation:**
- Gate controller rumble behind a Settings toggle (paired with or alongside Camera Shake, default On) and feature-detect `gp?.vibrationActuator?.playEffect`.
- Keep durations short (`40–180 ms`; W3C recommends UAs cap at 5 s) and catch rejected promises (`InvalidStateError` when tab is hidden, `NotSupportedError` on unsupported hardware).
- Do **not** implement the deprecated `hapticActuators.pulse()` path; it is being removed from Firefox.
- For Android touch haptics, optionally call `navigator.vibrate?.(15)` on crisp events (delivery complete, damage hit) behind the same haptics toggle, noting it requires sticky user activation and silently no-ops on iOS.

### 1.5 Clean Hot-Swap Coexistence with ADR-0005

`docs/adr/0005-separate-input-backends.md`, `src/input.js`, and `src/main.js` already have the exact architecture needed:

1. **New pure module `src/gamepadControls.js`:** Owns `createGamepadState()`, `resetGamepadState(state)`, `pollGamepadState(state, gamepads)`, and `gamepadToCommands(state)` returning the shared `GameCommands` shape (`drive`, `walk`, `aimPoint: null`, `aimYaw`, `aimActive`, `fire`, `action`, `jump`). Zero DOM/three.js dependencies—fully headless-testable like `desktopControls.js` and `touchControls.js`.
2. **Extend `src/input.js`:**
   - `CONTROLS_MODES = ['auto', 'touch', 'desktop', 'gamepad']`
   - `VALID_BACKENDS = new Set(['touch', 'desktop', 'gamepad'])`
   - Add `CAMERA_PRESETS.gamepad` (e.g., matching `desktop`'s `{ driving: { dist: 12, height: 8 }, onFoot: { dist: 9, height: 6 } }`, or tuned independently).
   - `recordInputAndResetInactive` and `syncInputForMenuTransition` gain a `gamepad` resetter slot so switching backends or opening Shop/Perk/Pause modals clears stale button/stick state.
3. **Wire into `src/main.js` `inputBackends` adapter table:**
   ```js
   gamepad: {
     preFrame: pollActiveGamepad,
     step: () => {},
     commands: () => gamepadToCommands(gamepadState),
     clearAction: () => { gamepadState.action = false; },
     clearJump: () => { gamepadState.jump = false; },
     showActionButton: false,
   }
   ```
4. **Drift-proof auto-switching:** Poll `navigator.getGamepads()` even while `desktop` or `touch` is active (cheap: ~4 array slots), but only call `recordInputAndResetInactive(selector, 'gamepad', ...)` when **real activity** is detected (`Math.abs(axis) > 0.25` or any button `pressed` / trigger `value > 0.25`). Conversely, mouse jitter shouldn't steal focus from a gamepad unless the mouse actually moves noticeably or a key/click is pressed.
5. **UI/HUD adaptation:** Set `body[data-input-backend="gamepad"]` to hide touch controls (`#stick`, `#drift`, `#aim-zone`, `#aim-base`, `#jump`, `#action`, `#pause-btn`) and update `#controls-hint` + Shop/Car prompts to show controller glyph hints (`[A] Enter`, `[LB] Drift`).

---

## 2. Keyboard & Mouse Rebindable Controls

### 2.1 `KeyboardEvent.code` vs. `KeyboardEvent.key`

- **`KeyboardEvent.code`** identifies the **physical key position** independent of keyboard layout or modifiers (e.g., `KeyW` is always the top-left movement key—`W` on QWERTY, `Z` on French AZERTY, `,` on Dvorak) ([MDN KeyboardEvent.code](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code)).
- `src/desktopControls.js` **already uses `e.code`** (`KeyW`, `KeyA`, `KeyS`, `KeyD`, `ArrowUp`, `Space`, `KeyE`), which is the right foundation for rebinding.
- **The label problem:** Displaying raw `"KeyW"` or assuming `"W"` misleads AZERTY/QWERTZ/Dvorak players.
  - `navigator.keyboard.getLayoutMap()` maps `code` → localized glyph, **but is Chromium-only** (Chrome/Edge 69+; `false` in Firefox and Safari per [MDN Keyboard BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Keyboard.json)).
  - **Recommended cross-browser pattern:**
    1. Store bindings keyed by **physical `code`** (e.g., `{ throttle: ['KeyW', 'ArrowUp'], ... }`).
    2. For default labels, query `navigator.keyboard?.getLayoutMap?.()` when available (Chromium) and fall back to a clean static formatter (`KeyW` → `"W"`, `Space` → `"Space"`, `ShiftLeft` → `"L-Shift"`, `ArrowUp` → `"↑"`).
    3. When the user **rebinds** a key, capture both `e.code` (for matching) and a sanitized `e.key` display label (e.g., `"Z"` on AZERTY) at capture time—works identically on Chrome, Firefox, and Safari.

### 2.2 Rebinding Architecture & Edge Cases

- **Rebindable actions** (keeping primary + optional secondary slot): `throttle`, `brake`, `steerLeft`, `steerRight`, `handbrake`, `action` (enter/exit/swap), `pause`.
- **Reserved / blocked keys:** Never allow binding `Escape` (always cancels rebind capture and opens/closes Pause), `MetaLeft`/`MetaRight` (OS key), or `Tab` (accessibility focus).
- **Conflict resolution:** If the user binds a `code` already assigned to another action, either **swap** the two bindings or unbind the old slot and highlight the change—never silently leave two actions fighting over one key.
- **Browser default prevention:** Derive `PREVENT_DEFAULT_PLAYING_CODES` dynamically from active bindings (at minimum `Space`, `Arrow*`, `PageUp/Down`, `Backspace` when bound) while keeping `isShortcutChord(e)` in `src/desktopControls.js` so `Cmd+W`/`Ctrl+R` still work from idle.
- **One-click "Reset to Defaults":** Always provide a reset button inside the Controls / Keybindings section of Settings (separate from "Reset progress").

---

## 3. Mobile Fullscreen, Orientation, Wake Lock & Safe-Area Polish

### 3.1 Cross-Platform Capability Matrix

| Feature | Chrome Android | Firefox Android | Safari (iPadOS) | Safari (iPhone iOS) | Installed PWA (iOS Home Screen) | Primary Source |
| --- | --- | --- | --- | --- | --- | --- |
| `Element.requestFullscreen()` | Yes | Yes | Yes (12+ prefixed, 16.4+ unprefixed; shows non-removable exit overlay) | **No** (video-only `webkitEnterFullscreen`) | N/A (already chrome-free with `display: standalone`) | [MDN Fullscreen](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen), [WebKit Bug 212934](https://bugs.webkit.org/show_bug.cgi?id=212934) |
| `screen.orientation.lock('landscape')` | Yes (38+, requires fullscreen) | Yes (144+; broken 79–143) | **No** (experimental flag only; fails under multitasking) | **No** (`version_added: false`) | **No** (`version_added: false`) | [MDN ScreenOrientation BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/ScreenOrientation.json), [WebKit Bug 257695](https://bugs.webkit.org/show_bug.cgi?id=257695) |
| `navigator.wakeLock.request('screen')` | Yes (84+) | Yes (126+) | Yes (16.4+) | Yes (16.4+) | **Yes in iOS 18.4+** (broken 16.4–18.3, bug 254545) | [MDN WakeLock BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/WakeLock.json) |
| `env(safe-area-inset-*)` + `viewport-fit=cover` | Yes | Yes | Yes | Yes | Yes *(note iOS 26.1+ `black-translucent` regression, bug 301994)* | [MDN env()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env), [WebKit Blog 7929](https://webkit.org/blog/7929/designing-websites-for-iphone-x/) |

### 3.2 Actionable Platform Polish Patterns

1. **Fullscreen + Orientation Lock (Progressive Enhancement):**
   - On Android (and Desktop), offer a Fullscreen toggle button (requires transient user activation from a click/tap). Inside the click handler: `await document.documentElement.requestFullscreen()` then `await screen.orientation?.lock?.('landscape').catch(() => {})` (W3C requires fullscreen as a pre-lock condition; exiting fullscreen auto-unlocks).
   - **Never gate gameplay on `requestFullscreen()` or `orientation.lock()`**—both reject on iPhone Safari and desktop browsers.
   - **Portrait rotate prompt (required for iPhone & `IDENTITY.md`):** Use `@media (orientation: portrait) and (pointer: coarse)` (or `screen.orientation.type.startsWith('portrait')`) to display a lightweight, dismissible "Rotate to landscape for best play" overlay rather than a hard lock, since `dev.html` already includes `@media (max-width: 520px)` touch scaling.
2. **Screen Wake Lock:**
   - Acquire `navigator.wakeLock.request('screen')` when entering `'playing'` (secure context / HTTPS required—GitHub Pages is HTTPS).
   - Release the sentinel on Pause, Run Over, Title, or `visibilitychange` → `hidden` (the OS releases it automatically on hide, but explicitly clearing our reference keeps state clean).
   - Listen to `document.addEventListener('visibilitychange', ...)` and **re-acquire** when `document.visibilityState === 'visible'` and the game is still in `'playing'`.
3. **Safe-Area Insets & Dynamic Viewport (`dev.html`):**
   - Update `<meta name="viewport">` in `dev.html:5` to include `viewport-fit=cover`:
     ```html
     <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no, viewport-fit=cover" />
     ```
   - Offset all edge-pinned fixed HUD and Touch controls with `max(base, env(safe-area-inset-*))` (e.g., `#stick { left: max(24px, calc(12px + env(safe-area-inset-left))); bottom: max(24px, calc(12px + env(safe-area-inset-bottom))); }`, and similarly for `#drift`, `#jump`, `#action`, `#pause-btn`, `#mute-btn`, `#delivery-hud`, `#wallet-hud`, `#radar-hud`). Using `max()` degrades cleanly even if `env()` returns `0` (desktop or iOS 26.1+ status-bar regression).
   - Prefer `100dvh` / `100dvw` over `100vh` / `100vw` on `.screen` overlays so mobile URL bars don't clip bottom buttons.
4. **Minimal Web App Manifest for iOS/Android Installability:**
   - Adding a `manifest.webmanifest` (`display: "standalone"`, `orientation: "landscape"`) plus `<meta name="apple-mobile-web-app-capable" content="yes">` gives iPhone users a chrome-free, notch-aware experience and qualifies the origin for WebKit's persistent-storage heuristics. *(Note: coordinate with the single-file `index.html` build pipeline in `docs/agents/build-and-deploy.md` so manifest/icons resolve cleanly on GitHub Pages.)*

---

## 4. Save-State Persistence (`localStorage` vs. IndexedDB)

### 4.1 Current Footprint & Browser Quotas

*Blink and It's Over* persists four small payloads:
- `blink_meta_progression_v1` (Stars, 8 Passive Upgrade ranks, 3 career totals — ~250 bytes)
- `blink-run-checkpoint` (single active Run snapshot — ~1.5–2.5 KB)
- Settings (`blink-controls-setting`, `blink-sound-setting`, `blink-camera-shake-setting` — < 100 bytes)
- Future keybindings + gamepad deadzone/haptics settings (< 500 bytes)

**Total save footprint: < 5 KB.**

| Storage API | Chrome / Edge | Firefox | Safari 17+ / iOS 17+ | Sync/Async | Source |
| --- | --- | --- | --- | --- | --- |
| `localStorage` | 5 MiB / origin | 5 MiB / origin | 5 MiB / origin | Synchronous | [MDN Storage Quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) |
| `IndexedDB` | 60% of total disk | 10% disk (max 10 GiB best-effort); 50% (max 8 TiB persistent) | 60% disk (browser & Home Screen PWA); 15% (WKWebView) | Asynchronous | [MDN Storage Quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [WebKit Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |

### 4.2 The Real Risk: Safari 7-Day ITP Proactive Eviction

- Per [WebKit's Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/) and [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), Safari's Intelligent Tracking Prevention (ITP) **proactively evicts all script-writable storage** (`localStorage`, `IndexedDB`, `Cache API`, `OPFS`) for an origin after **7 days of browser use without user interaction** (click/tap) on that origin.
- Eviction is **origin-atomic**: migrating from `localStorage` to `IndexedDB` does **not** protect against Safari's 7-day cap, nor against private browsing wipe on session close.
- **`navigator.storage.persist()`** is supported across Chrome 55+, Firefox 57+, and Safari/iOS 15.2+ ([MDN StorageManager BCD](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/StorageManager.json)):
  - Chrome & Safari evaluate silently using heuristics (Safari strongly favors Home Screen Web Apps; Chrome favors bookmarks/install/engagement).
  - **Firefox displays a modal permission popup** when `persist()` is called—so do **not** call `navigator.storage.persist()` on initial page load; call it only after meaningful engagement (e.g., completing a Run or clicking a save/backup control), or skip/defer on Firefox unless user-initiated.

### 4.3 Recommended Persistence Strategy

1. **Stay on `localStorage`** for meta progression, checkpoints, settings, and keybindings: 5 MiB is >1,000× our < 5 KB payload, synchronous reads avoid async boot races on startup, and all logic modules already accept an injected `storage` for headless unit tests.
2. **Unified schema versioning & safe migrations:**
   - `checkpoint.js` already stores `version: 1` and migrates `shop.gunIndex` → `shop.gunId`.
   - Add `version: 1` inside `blink_meta_progression_v1` and a new `blink-keybindings-v1` (or consolidated `blink-settings-v1` with fallback reads from legacy keys) so future upgrades never lose Stars or bindings.
   - Always wrap `getItem`/`setItem` in `try/catch` (`QuotaExceededError`, Safari private mode / disabled storage) and validate/clamp all numeric fields on load.
3. **Add Save Export / Import in Settings:**
   - Serialize `{ schemaVersion: 1, exportedAt, meta, settings, keybindings }` as a compact JSON string (or Base64-wrapped JSON) with **Copy to Clipboard / Download `.json`** and **Paste / Upload to Import** (with strict schema validation and a confirmation prompt before overwriting).
   - This solves Safari 7-day eviction, private browsing, and desktop↔phone transfer with zero backend infrastructure.

---

## Primary Sources

- W3C Gamepad Specification (Editor's Draft): https://w3c.github.io/gamepad/
- MDN — Using the Gamepad API: https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API
- MDN — `GamepadHapticActuator.playEffect()`: https://developer.mozilla.org/en-US/docs/Web/API/GamepadHapticActuator/playEffect
- MDN — `KeyboardEvent.code`: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code
- MDN — `Keyboard.getLayoutMap()`: https://developer.mozilla.org/en-US/docs/Web/API/Keyboard/getLayoutMap
- MDN — Fullscreen API & `Element.requestFullscreen()`: https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API
- MDN — `ScreenOrientation.lock()` & W3C Screen Orientation Spec: https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock · https://w3c.github.io/screen-orientation/
- MDN — Screen Wake Lock API: https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
- MDN — CSS `env()` & `safe-area-inset-*`: https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env
- MDN — Storage quotas and eviction criteria: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- MDN Browser Compat Data (`mdn/browser-compat-data`, fetched Dec 2026): `api/Gamepad.json`, `api/GamepadHapticActuator.json`, `api/ScreenOrientation.json`, `api/Keyboard.json`, `api/WakeLock.json`, `api/StorageManager.json`
- WebKit Blog — *Updates to Storage Policy* (Aug 2023): https://webkit.org/blog/14403/updates-to-storage-policy/
- WebKit Blog — *Designing Websites for iPhone X* (`viewport-fit=cover`): https://webkit.org/blog/7929/designing-websites-for-iphone-x/
- WebKit Bugzilla — iOS Wake Lock PWA fix (bug 254545), iOS Fullscreen (bug 212934), ScreenOrientation lock (bug 257695), iOS 26.1 safe-area regression (bug 301994)
