# Research: Web Audio API, Procedural SFX, and Adaptive Music on Web & Mobile

- **Ticket:** [#97](https://github.com/Niozerp/chats-cool-game/issues/97)
- **Date:** 2026-12-11
- **Scope:** Cross-browser (Desktop, iOS Safari, Android Chrome) Web Audio lifecycle, procedural vehicle & combat SFX at 150+ Zombie scale, adaptive music layering, codec compatibility, human-made CC0 sources, and size budgets for *Blink and It's Over*.

---

## Executive Summary & Recommendations

1. **Stay procedural-first for MVP (0 KB audio payload), with an optional tiny hybrid SFX tier (≤ 300 KB).**
   - `scripts/build-standalone.mjs` inlines every referenced asset as base64 into the single-file root `index.html` (currently **11 MB** raw) so the game runs directly from `file://` with zero server. Base64 adds ~33% raw overhead, and `fetch()` fails CORS on `file://`.
   - `IDENTITY.md` currently puts `"Music, and audio files of any kind"` out of scope — shipping audio files or adaptive music will require an explicit ADR/Identity update.
   - Procedural Web Audio delivers continuous vehicle engine/drift audio, punchy toy-box SFX, and sample-accurate adaptive multi-stem music at **0 KB asset cost**, zero codec variance, and guaranteed gapless loops.
2. **Harden `src/audio.js` immediately for iOS Safari and 150+ Zombie scale.**
   - Current `src/audio.js` only checks `ctx.state === 'suspended'` (misses iOS Safari's `'interrupted'` state and frozen-`currentTime` background bug), uses `setTimeout` instead of `ctx.currentTime` scheduling, has no `DynamicsCompressorNode` limiter, and has no voice cap or per-event cooldowns.
3. **If pre-recorded CC0 assets are later adopted:**
   - **Codecs:** Use **MP3 (with verified LAME/Xing gapless tags)** as the universal single-file format, or **Ogg Opus** (supported in Chrome, Firefox, Edge, and **Safari/iOS 18.4+**) with MP3 fallback if targeting iOS < 18.4. Avoid relying on AAC/M4A alone (Firefox depends on OS codecs; inconsistent gapless priming trimming).
   - **Sources:** Strictly human-made **CC0** only (no AI-generated audio): **Kenney Audio Packs** (same creator as all 11 3D kits in `IDENTITY.md`), **OpenGameArt CC0**, and **Freesound CC0**.

---

## 1. Current State in the Repo

- **`src/audio.js`** (84 lines): Zero-asset procedural `createSoundEngine()` using one-shot `OscillatorNode` + `GainNode` connected directly to `ctx.destination`.
  - **Gaps identified:**
    1. `ensureCtx()` only resumes `ctx.state === 'suspended'`; it ignores `'interrupted'` (iOS Safari) and does not hook `visibilitychange`.
    2. Multi-note cues (`fanfare`, `zombiePop`, `heartLoss`, `wreck`, `coin`, `pickup`, `levelUp`, `gateOpen`) schedule notes with `setTimeout(...)` rather than `ctx.currentTime + offset`, causing timing jitter under frame drops.
    3. No master bus or `DynamicsCompressorNode`, so simultaneous shots + zombie pops + smashes can clip above `0 dBFS`.
    4. No voice cap, priority tiers, or cooldown throttling for 150+ Zombies.
    5. No continuous vehicle audio (engine RPM, drift tire screech) or adaptive music engine.
- **Standalone Build Constraint (`scripts/build-standalone.mjs`):**
  - Root `index.html` is **11 MB** today (`public/assets/` is 36 MB total, of which only referenced GLBs are base64-embedded into `window.__STANDALONE_ASSETS__`).
  - Any future audio files included in the standalone build must be base64-embedded and decoded in memory via `atob` → `Uint8Array` → `ctx.decodeAudioData(arrayBuffer)`, because `fetch()` on `file://` URLs is blocked by browser CORS policies.

---

## 2. Autoplay Unlock, Background Suspension & iOS Safari Quirks

### 2.1 Autoplay Policy & Unlock Lifecycle
- Chrome 71+, Safari, and Firefox enforce autoplay blocking on Web Audio: an `AudioContext` created before a user gesture starts in `'suspended'` and produces silence until resumed inside a user-activation handler ([Chrome Autoplay Policy](https://developer.chrome.com/blog/autoplay), [MDN Web Audio Best Practices](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices), [MDN Autoplay Guide](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay)).
- Chrome 71+ also auto-resumes a suspended `AudioContext` when `.start()` is called on a source node *after* the user has interacted with the page ([Chrome: Web Audio, Autoplay Policy and Games](https://developer.chrome.com/blog/web-audio-autoplay)), **but Safari does not reliably unlock on `touchstart` alone**.
- **Recommended unlock pattern:**
  - Lazily create (or resume) a **single** `AudioContext` (`latencyHint: 'interactive'` is default on Chrome/Safari; note Firefox ignores `latencyHint` per [MDN `AudioContext()`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/AudioContext)).
  - Attach capture-phase listeners for `pointerdown`, `touchend`, `click`, and `keydown` on `window`; call `ctx.resume()` until `ctx.state === 'running'`, then remove the one-time unlock listeners.

### 2.2 Background-Tab Suspension & iOS Safari `'interrupted'` State
- **The `'interrupted'` state:** On iOS Safari, switching tabs, minimizing Safari, locking the screen, or receiving a phone call transitions `ctx.state` to `'interrupted'` — not `'suspended'` ([MDN `BaseAudioContext.state`](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state)).
  - Always check `if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume()`.
- **Explicit `visibilitychange` handling:**
  - When `document.visibilityState === 'hidden'`: ramp `masterGain` to `0` over ~30–50 ms and call `ctx.suspend()` so continuous engine oscillators and music schedulers do not burn mobile battery or leak audio in background.
  - When `document.visibilityState === 'visible'` (and not user-muted): call `ctx.resume()` and restore `masterGain`.
- **WebKit frozen-`currentTime` regression ([WebKit Bug 276016](https://bugs.webkit.org/show_bug.cgi?id=276016)):**
  - Observed on iOS 17.5–17.6+ and iOS WebViews after app-switching: `ctx.state` can report `'running'` while `ctx.currentTime` stops advancing (silent audio).
  - **Defensive watchdog:** On returning to `visible`, record `t0 = ctx.currentTime`. After 250 ms, if `!muted && ctx.state === 'running' && ctx.currentTime === t0`, cycle `ctx.suspend().then(() => ctx.resume())` (or trigger on next pointer/touch gesture).

### 2.3 iOS Hardware Silent Switch & `navigator.audioSession`
- Under the W3C Audio Session model, an `AudioContext` defaults to session type `'ambient'` ([W3C Audio Session Spec](https://github.com/w3c/audio-session/blob/main/index.bs)). On iOS, `AVAudioSessionCategoryAmbient` **obeys the hardware silent/ringer switch** and mixes with other apps (e.g., Spotify/podcasts).
- Safari 16.4+ shipped a subset of `navigator.audioSession` ([WebKit Features in Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4)):
  ```js
  if ('audioSession' in navigator) {
    navigator.audioSession.type = 'playback'; // bypasses iOS mute switch, but pauses background music apps
  }
  ```
- **Tradeoff for *Blink and It's Over*:**
  - `'ambient'` (default): polite on mobile — lets players listen to their own music/podcasts and respects the physical silent switch.
  - `'playback'`: ensures game audio plays even if the user forgot their iPhone ringer switch is off, **but** interrupts Spotify/podcasts. (Note: never set `'playback'` if microphone capture is ever added — WebKit rejects `getUserMedia` under `'playback'`, per [W3C Audio Session Issue #46](https://github.com/w3c/audio-session/issues/46)).
  - **Recommendation:** Default to `'ambient'` (or let a future Sound setting toggle `'playback'` when Music is explicitly enabled).

---

## 3. Procedural Vehicle Audio & Priority-Capped SFX Pooling (150+ Zombies)

### 3.1 Master Bus & Anti-Clipping Graph
Route all audio through grouped buses into a master limiter before `ctx.destination`:
```text
[sfxBus]     ──┐
[vehicleBus] ──┼──▶ [masterGain] ──▶ [DynamicsCompressorNode (limiter)] ──▶ ctx.destination
[musicBus]   ──┘
```
- `DynamicsCompressorNode` prevents digital clipping when dozens of Zombies pop during a drift or Blaster burst ([MDN `DynamicsCompressorNode`](https://developer.mozilla.org/en-US/docs/Web/API/DynamicsCompressorNode)).
- Starting limiter preset: `threshold: -12`, `knee: 6`, `ratio: 12`, `attack: 0.003`, `release: 0.15`.

### 3.2 Priority-Capped SFX Pooling Without GC Spikes
- By spec, `AudioBufferSourceNode` and `OscillatorNode` are **one-shot** (cannot call `start()` twice; [MDN `AudioBufferSourceNode`](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode)). Creating them is lightweight; the real mobile CPU/GC hazards are:
  1. Unbounded concurrent voices during 150-Zombie swarms.
  2. Creating `AudioBuffer`s or `Float32Array` noise buffers on every trigger.
  3. Allocating `setTimeout` closures for multi-part SFX.
- **Concrete architecture for 150+ Zombies:**
  - **Pre-allocate shared buffers once at init:** One 1.5 s white-noise `AudioBuffer` + one pink-noise `AudioBuffer` (reused by drift screech, impact thuds, and blaster transients).
  - **Per-event cooldowns (anti-machine-gunning):**
    - `zombiePop` / `hit`: min interval **45–60 ms** (caps 150 simultaneous kills to ≤ 16–22 triggers/sec).
    - `coin` / pickup ticks: min interval **35–50 ms** with slight ascending pitch step for combo feel.
    - Micro-randomize pitch (`playbackRate` or `detune` ±5–8%) on repeated SFX to avoid phasey comb-filtering.
  - **Global voice budget + priority tiers:** Cap active one-shot SFX voices at **12–16 on mobile** (24 on desktop):
    - **Tier 0 (never drop, may steal Tier 2):** `heartLoss`, `wreck`, `delivery` fanfare, `levelUp`.
    - **Tier 1 (steal Tier 2):** Blaster `shoot`, car `smash`, `gateOpen`, `pickup`.
    - **Tier 2 (drop/coalesce when pool full):** `zombiePop`, `hit`, `coin`, footsteps.
  - **Sample-accurate scheduling:** Replace every `setTimeout` in `src/audio.js` with `now = ctx.currentTime` + `osc.start(now + offset)` / `osc.stop(now + offset + dur)`.
  - **Cross-browser `AudioParam` automation:** Do **not** use `AudioParam.cancelAndHoldAtTime` — **Firefox has no support** ([MDN `cancelAndHoldAtTime`](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/cancelAndHoldAtTime)). Use `param.cancelScheduledValues(now); param.setValueAtTime(param.value, now); param.setTargetAtTime(target, now, timeConstant)` ([MDN `setTargetAtTime`](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime)).

### 3.3 Procedural Vehicle Audio (0 KB Asset Cost)
Keep vehicle audio nodes **persistent** (allocated once when the engine starts, silenced to `gain = 0` via `setTargetAtTime` when On foot or paused — zero per-frame node allocations):
- **Engine RPM:**
  - 2 detuned oscillators (`sawtooth` fundamental + `triangle` sub-octave at `0.5×` freq) → resonant low-pass `BiquadFilterNode` (`Q: 2.5`) → subtle `WaveShaperNode` warmth → `engineGain`.
  - Map normalized car speed + throttle + simulated 3-gear sawtooth RPM curve to frequency (**45 Hz idle → 165 Hz redline**) and filter cutoff (**220 Hz → 1400 Hz**), updated every frame via `setTargetAtTime(val, now, 0.04)`.
  - Different cars (Starter Car, Found Cars, garage Cars) can vary base pitch, sub-octave weight, and filter Q for distinct toy-car character.
- **Drift Tire Screech:**
  - Looping `AudioBufferSourceNode` (using the shared white-noise buffer) → narrow bandpass `BiquadFilterNode` (`Q: 7–10`, frequency **1400–2400 Hz** modulated by lateral slip speed) → `driftGain`.
  - Crossfade `driftGain` smoothly from `0` (gripping) to `0.06–0.16` (full drift) with `timeConstant = 0.03`.
- **Impact / Crash Thuds:**
  - One-shot pitch-dropped sine/triangle punch (**140 Hz → 40 Hz** over 90 ms) layered with a 60 ms low-passed noise burst (cutoff 500–1200 Hz scaled by collision impulse magnitude).

---

## 4. Adaptive Music Layering & Transitions

*Blink and It's Over* has four distinct intensity states: **Menus / Pause / Shop**, **Cruising (driving)**, **Yard Danger (On foot outside the Car)**, and **Horde Pressure (high nearby Zombie density / late Run)**.

### Option A: Procedural Web Audio Sequencer (Recommended for Standalone Build)
- Uses the canonical **"Tale of Two Clocks"** lookahead scheduler ([web.dev: A Tale of Two Clocks](https://web.dev/articles/audio-scheduling)): a JS timer fires every **25 ms** and schedules notes **100 ms ahead** onto `ctx.currentTime`.
- **Vertical remixing via 4–5 synth stems** routed through individual `GainNode`s into a shared `musicFilter` (`BiquadFilterNode` low-pass) → `musicBus`:
  - `bass` (warm triangle/saw bassline)
  - `groove` (percussive noise/sine kick, snappy snare, hi-hat)
  - `melody` (chunky toy-box square/triangle arpeggio or lead)
  - `tension` (pulsing ostinato / muted low-mid synth)
- **State transitions (clickless, 0.4–1.0 s `setTargetAtTime` ramps):**
  - **Menus / Pause / Shop:** Sweep `musicFilter` down to ~550 Hz, attenuate `groove` and `tension`.
  - **Cruising:** Open filter (~8 kHz), `bass` + `groove` + upbeat `melody`.
  - **Yard Danger (On foot):** Duck `melody`, bring up `tension` pulse + tight hi-hat so leaving the Car feels immediately risky.
  - **Horde Pressure:** Full `bass` + double-time `groove` + `tension` + urgent lead variation.
- **Pros:** **0 KB** bundle cost, 100% gapless, zero codec issues, works from `file://`, instant startup.

### Option B: Synchronized Pre-Rendered CC0 Stem Loops
- Pre-decode 3–4 equal-length, BPM-locked stems into `AudioBuffer`s and start all `AudioBufferSourceNode`s (`loop = true`) at the **exact same `startTime = ctx.currentTime + 0.05`**.
- Crossfade stem `GainNode`s on state changes (or quantized to the next bar boundary computed from `(ctx.currentTime - startTime) % barDuration`).
- **Critical pitfall — MP3/AAC loop seams:** MP3 encoders prepend ~576 encoder-delay samples plus decoder delay (~528–529 samples = **~1,105 samples / ~25 ms at 44.1 kHz**) and zero-pad the final frame ([Mozilla Bug 1669166](https://bugzilla.mozilla.org/show_bug.cgi?id=1669166), [W3C Web Audio Issue #1091](https://github.com/WebAudio/web-audio-api/issues/1091), [web.dev MSE Seamless Playback](https://web.dev/articles/mse-seamless-playback)).
  - Ogg Opus/Vorbis and WAV decode sample-accurately without priming drift.
  - MP3 only loops gaplessly in `decodeAudioData` when encoded to a **seekable file** with LAME/Xing gapless metadata intact (never piped through stdout) — and even then should be verified on Safari/iOS.

---

## 5. Audio Codec Compatibility Matrix (Web & Mobile)

| Codec / Container | Chrome / Android | Firefox (Desktop & Android) | Safari / iOS Safari | Gapless Looping (`decodeAudioData`) | Size Efficiency | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **Ogg Opus** (`.ogg` / `.opus`) | Chrome 33+ ✅ | Firefox 15+ ✅ | **Safari 18.4+ / iOS 18.4+** ✅ *(iOS < 18.4 ❌)* | Excellent (sample-accurate, 5–66.5 ms latency) | **Best** (64–96 kbps music, 32–48 kbps mono SFX) | Best modern codec; needs MP3 fallback only if supporting iOS < 18.4 |
| **MP3** (`.mp3`) | All ✅ | Firefox 71+ native ✅ | Safari 3.1+ / iOS 3.2+ ✅ | Good **only** with intact LAME/Xing tags; ~25 ms gap without | Moderate (~1.5–2× Opus size) | Safest **single-format** universal fallback |
| **AAC in MP4/M4A** (`.m4a`) | Chrome 12+ ✅ *(not OSS Chromium)* | OS-dependent ◐ *(fails on some Linux)* | Safari 4+ / iOS 4+ ✅ | Inconsistent priming-sample trimming across browsers | Good (~20–30% smaller than MP3) | Avoid as sole format due to Firefox/Linux & loop-trim quirks |
| **Ogg Vorbis** (`.ogg`) | Chrome 4+ ✅ | Firefox 3.5+ ✅ | Safari 18.4+ / iOS 18.4+ ✅ | Excellent | Good (superseded by Opus) | Prefer Opus over Vorbis |

Sources: [MDN Web Audio Codec Guide](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Audio_codecs), [MDN Media Container Formats](https://developer.mozilla.org/docs/Web/Media/Formats/Containers), [WebKit Features in Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4), [Can I Use: Opus](https://caniuse.com/opus), [Can I Use: AAC](https://caniuse.com/aac), [Mozilla Bug 1669166](https://bugzilla.mozilla.org/show_bug.cgi?id=1669166).

---

## 6. Curated Human-Made CC0 Audio & Music Sources

**Policy:** Strictly human-made **CC0 1.0 (Public Domain)** audio or procedural Web Audio — **no AI-generated music or SFX**. Audit every pack's license metadata and author notes before committing to `public/assets/audio/`.

1. **Kenney Audio Packs** ([kenney.nl/assets?search=audio](https://kenney.nl/assets?search=audio)) — CC0 1.0, zero attribution required, same creator and cohesive toy-box polish as all 11 3D kits already in `IDENTITY.md`:
   - *Sci-fi Sounds* (blasters, lasers, energy hits)
   - *Impact Sounds* (collisions, smashes, pops)
   - *Interface Sounds* (100 normalized OGG UI clicks/snaps; ~835 KB zip)
   - *Digital Audio*, *UI Audio*, *Music Jingles*, *RPG Audio*
2. **OpenGameArt.org** ([opengameart.org](https://opengameart.org/)) — Filter strictly by `License: CC0` and verify human DAW/recording provenance in item descriptions (e.g., loopable stems, foley SFX packs).
3. **Freesound.org** ([freesound.org](https://freesound.org/)) — Filter strictly by `license:"Creative Commons 0"` for human-recorded foley (impacts, tire/mechanical textures, pops). Re-encode downloaded 24-bit/48 kHz WAVs down to mono 48–64 kbps Opus or 96 kbps MP3 before embedding.

---

## 7. Asset & Memory Size Budgets

Because `scripts/build-standalone.mjs` base64-inlines assets into `index.html` (currently **11 MB** raw, +33% base64 inflation) and mobile targets a **2021 mid-range phone**:

| Tier | Approach | Compressed Disk Budget | `index.html` Base64 Impact | Decoded RAM (`AudioBuffer` Float32) | Fit for Current Architecture |
| --- | --- | --- | --- | --- | --- |
| **Tier 1 (Recommended)** | 100% Procedural Web Audio (SFX + vehicle + adaptive synth music) | **0 KB** | **+0 KB** | **< 1 MB** (shared noise buffers only) | **Best fit** — zero bundle bloat, works offline on `file://` |
| **Tier 2 (Hybrid)** | Procedural vehicle/music + 15–25 selective CC0 mono SFX | **150–300 KB** (5–15 KB/SFX) | **+200–400 KB** | **~2–4 MB** | Good fit if blaster/impact foley is desired |
| **Tier 3 (Full Stems)** | 3–4 looped CC0 music stems (30–45 s each, 64 kbps) + SFX | **1.0–1.5 MB** | **+1.3–2.0 MB** | **~15–25 MB** *(10.6 MB/min stereo PCM)* | Heavy for single-file `index.html`; consider only with an ADR or HTTP-only lazy load + procedural `file://` fallback |

*PCM RAM formula:* `44,100 Hz × 4 bytes (Float32) × channels × seconds` ≈ **10.6 MB/min stereo** (5.3 MB/min mono). Always decode SFX as **mono** to halve RAM and compressed size.
