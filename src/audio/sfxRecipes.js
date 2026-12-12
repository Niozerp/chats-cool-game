// Priority-capped SFX voice pool, 45-60 ms swarm cooldowns, 10 distinct Gun
// procedural recipes, gameplay SFX cues, and optional <= 1 MB CC0 MP3 hero clip
// registry with procedural fallback (ADR-0009, ticket #127).
// All multi-note cues schedule sample-accurately on ctx.currentTime (zero setTimeout)
// and reuse pre-allocated noise buffers (zero per-shot AudioBuffer allocations).

import { rampParam } from './audioBus.js';

export const VOICE_CAP_MOBILE = 12;
export const VOICE_CAP_DESKTOP = 16;
export const MAX_CC0_BUDGET_BYTES = 1024 * 1024;

export const SFX_PRIORITY = Object.freeze({
  CRITICAL: 1,
  GAMEPLAY: 2,
  AMBIENT: 3,
});

export const SWARM_COOLDOWNS_SEC = Object.freeze({
  zombiePop: 0.05,
  hit: 0.05,
  scrape: 0.055,
  coin: 0.045,
  'shoot:smg': 0.045,
  'shoot:chaingun': 0.045,
});

export const GUN_RECIPE_IDS = Object.freeze([
  'dart',
  'repeater',
  'burst',
  'scatter',
  'twin',
  'smg',
  'heavy',
  'sniper',
  'splash',
  'chaingun',
]);

const VALID_CC0_LICENSE_RE = /^cc0(?:[- ]?1\.0)?$/i;

/**
 * Resolve the SFX polyphony cap from the active graphics quality tier.
 * Low/Medium (mobile baseline) -> 12 voices; High/Ultra (desktop) -> 16 voices.
 * @param {string | null | undefined} tier
 */
export function voiceCapForQualityTier(tier) {
  if (tier === 'high' || tier === 'ultra') return VOICE_CAP_DESKTOP;
  return VOICE_CAP_MOBILE;
}

function safeStopNode(node, time) {
  try {
    if (typeof node.stop === 'function') node.stop(time);
  } catch {
    // Ignore already-stopped AudioScheduledSourceNode.
  }
}

function safeDisconnect(node) {
  try {
    if (typeof node.disconnect === 'function') node.disconnect();
  } catch {
    // Ignore disconnect errors on minimal mocks.
  }
}

/**
 * Pure priority-capped SFX voice pool with 3-tier eviction and per-event cooldowns.
 * - CRITICAL (1): steals oldest AMBIENT, then oldest GAMEPLAY; drops only if all slots CRITICAL.
 * - GAMEPLAY (2): steals oldest AMBIENT only; drops if all slots CRITICAL/GAMEPLAY.
 * - AMBIENT (3): drops when pool is full.
 */
export function createVoicePool({ maxVoices = VOICE_CAP_MOBILE } = {}) {
  let cap = Math.max(1, Math.floor(maxVoices));
  let nextId = 1;
  const active = [];
  const lastTriggerAt = new Map();
  const stats = {
    granted: 0,
    evicted: 0,
    droppedCooldown: 0,
    droppedFull: 0,
  };

  function prune(now) {
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].endTime <= now) {
        active.splice(i, 1);
      }
    }
  }

  function findEvictionIndex(incomingPriority) {
    if (incomingPriority >= SFX_PRIORITY.AMBIENT) return -1;
    // First try oldest AMBIENT voice.
    let oldestIdx = -1;
    let oldestStart = Infinity;
    for (let i = 0; i < active.length; i++) {
      if (active[i].priority === SFX_PRIORITY.AMBIENT && active[i].startTime < oldestStart) {
        oldestStart = active[i].startTime;
        oldestIdx = i;
      }
    }
    if (oldestIdx >= 0) return oldestIdx;

    // CRITICAL may also steal oldest GAMEPLAY voice so critical cues are never dropped.
    if (incomingPriority === SFX_PRIORITY.CRITICAL) {
      for (let i = 0; i < active.length; i++) {
        if (active[i].priority === SFX_PRIORITY.GAMEPLAY && active[i].startTime < oldestStart) {
          oldestStart = active[i].startTime;
          oldestIdx = i;
        }
      }
    }
    return oldestIdx;
  }

  function tryAcquire({
    eventKey,
    priority = SFX_PRIORITY.GAMEPLAY,
    now = 0,
    duration = 0.1,
    cooldownSec = 0,
    stopFn = null,
  }) {
    prune(now);
    if (cooldownSec > 0 && eventKey) {
      const prev = lastTriggerAt.get(eventKey);
      if (prev !== undefined && now - prev < cooldownSec) {
        stats.droppedCooldown++;
        return { granted: false, evicted: false, reason: 'cooldown', voiceId: null };
      }
    }

    let evicted = false;
    if (active.length >= cap) {
      const evictIdx = findEvictionIndex(priority);
      if (evictIdx < 0) {
        stats.droppedFull++;
        return { granted: false, evicted: false, reason: 'pool-full', voiceId: null };
      }
      const [victim] = active.splice(evictIdx, 1);
      if (typeof victim.stopFn === 'function') {
        try {
          victim.stopFn(now);
        } catch {
          // Ignore cleanup errors on evicted nodes.
        }
      }
      evicted = true;
      stats.evicted++;
    }

    const voiceId = nextId++;
    const voice = {
      id: voiceId,
      eventKey: eventKey ?? '',
      priority,
      startTime: now,
      endTime: now + Math.max(0.01, duration),
      stopFn,
    };
    active.push(voice);
    if (eventKey) lastTriggerAt.set(eventKey, now);
    stats.granted++;
    return { granted: true, evicted, reason: null, voiceId, voice };
  }

  function setStopFn(voiceId, stopFn) {
    const slot = active.find((v) => v.id === voiceId);
    if (slot) slot.stopFn = stopFn;
  }

  function release(voiceId) {
    const idx = active.findIndex((v) => v.id === voiceId);
    if (idx >= 0) active.splice(idx, 1);
  }

  function setMaxVoices(nextCap) {
    cap = Math.max(1, Math.floor(nextCap));
    while (active.length > cap) {
      const idx = findEvictionIndex(SFX_PRIORITY.CRITICAL);
      const removeIdx = idx >= 0 ? idx : 0;
      const [victim] = active.splice(removeIdx, 1);
      if (typeof victim.stopFn === 'function') {
        try {
          victim.stopFn(victim.startTime);
        } catch {
          // Ignore.
        }
      }
    }
    return cap;
  }

  function clearAll(now = 0) {
    while (active.length > 0) {
      const victim = active.pop();
      if (typeof victim.stopFn === 'function') {
        try {
          victim.stopFn(now);
        } catch {
          // Ignore.
        }
      }
    }
    lastTriggerAt.clear();
  }

  function resetCooldowns() {
    lastTriggerAt.clear();
  }

  return {
    tryAcquire,
    setStopFn,
    release,
    setMaxVoices,
    clearAll,
    resetCooldowns,
    getMaxVoices: () => cap,
    getActiveCount: (now) => {
      if (Number.isFinite(now)) prune(now);
      return active.length;
    },
    getActiveVoices: (now) => {
      if (Number.isFinite(now)) prune(now);
      return active.slice();
    },
    getStats: () => ({ ...stats, active: active.length, maxVoices: cap }),
  };
}

/**
 * Optional curated human-made CC0 MP3 hero clip registry (<= 1 MB total budget)
 * with clean procedural fallback whenever clips are absent or fail decoding.
 */
export function createCc0ClipRegistry({ maxBudgetBytes = MAX_CC0_BUDGET_BYTES } = {}) {
  const clips = new Map();
  let manifestEntries = [];
  let totalDeclaredBytes = 0;

  function validateManifest(entries) {
    if (!Array.isArray(entries)) {
      return { ok: false, reason: 'invalid-manifest', totalBytes: 0 };
    }
    let sumBytes = 0;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') {
        return { ok: false, reason: 'invalid-entry', totalBytes: sumBytes };
      }
      if (typeof entry.key !== 'string' || !entry.key.trim()) {
        return { ok: false, reason: 'missing-key', totalBytes: sumBytes };
      }
      if (typeof entry.license !== 'string' || !VALID_CC0_LICENSE_RE.test(entry.license.trim())) {
        return { ok: false, reason: 'invalid-license', totalBytes: sumBytes };
      }
      const bytes = Number(entry.bytes);
      if (!Number.isFinite(bytes) || bytes < 0) {
        return { ok: false, reason: 'invalid-bytes', totalBytes: sumBytes };
      }
      sumBytes += bytes;
      if (sumBytes > maxBudgetBytes) {
        return { ok: false, reason: 'budget-exceeded', totalBytes: sumBytes };
      }
    }
    return { ok: true, reason: null, totalBytes: sumBytes };
  }

  async function loadManifest(entries, { ctx, fetchImpl = globalThis.fetch, decodeAudioData = null } = {}) {
    const check = validateManifest(entries);
    if (!check.ok) {
      return { ok: false, reason: check.reason, loadedCount: 0, totalBytes: check.totalBytes };
    }
    manifestEntries = entries.slice();
    totalDeclaredBytes = check.totalBytes;
    if (!ctx || typeof fetchImpl !== 'function' || entries.length === 0) {
      return { ok: true, reason: null, loadedCount: 0, totalBytes: check.totalBytes };
    }

    const decoder =
      decodeAudioData ??
      (typeof ctx.decodeAudioData === 'function' ? (buf) => ctx.decodeAudioData(buf) : null);
    if (!decoder) {
      return { ok: true, reason: null, loadedCount: 0, totalBytes: check.totalBytes };
    }

    let loadedCount = 0;
    for (const entry of entries) {
      if (!entry.url) continue;
      try {
        const res = await fetchImpl(entry.url);
        if (!res || !res.ok) continue;
        const raw = await res.arrayBuffer();
        const decoded = await decoder(raw);
        if (decoded) {
          clips.set(entry.key, { buffer: decoded, meta: entry });
          loadedCount++;
        }
      } catch {
        // Gracefully skip missing/corrupt clips so procedural synthesis handles playback.
      }
    }
    return { ok: true, reason: null, loadedCount, totalBytes: check.totalBytes };
  }

  function registerClip(key, audioBuffer, meta = {}) {
    if (!key || !audioBuffer) return false;
    const license = meta.license ?? 'CC0-1.0';
    if (!VALID_CC0_LICENSE_RE.test(String(license).trim())) return false;
    const bytes = Number(meta.bytes ?? 0);
    if (!Number.isFinite(bytes) || bytes < 0 || totalDeclaredBytes + bytes > maxBudgetBytes) {
      return false;
    }
    totalDeclaredBytes += bytes;
    clips.set(key, { buffer: audioBuffer, meta: { ...meta, key, license, bytes } });
    return true;
  }

  function playClipOrProcedural(
    key,
    proceduralFn,
    { ctx, destination, now = 0, rate = 1, gain = 0.25 } = {},
  ) {
    const entry = clips.get(key);
    if (entry?.buffer && ctx && typeof ctx.createBufferSource === 'function' && destination) {
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = entry.buffer;
      if (src.playbackRate && typeof src.playbackRate.setValueAtTime === 'function') {
        src.playbackRate.setValueAtTime(Math.max(0.5, Math.min(2, rate)), now);
      }
      g.gain.setValueAtTime(gain, now);
      src.connect(g);
      g.connect(destination);
      src.start(now);
      const dur = (entry.buffer.duration ?? 0.25) / Math.max(0.5, rate);
      return {
        source: 'cc0-clip',
        duration: dur,
        stop: (t) => {
          rampParam(g.gain, 0.0001, t, 0.01);
          safeStopNode(src, t + 0.015);
        },
      };
    }
    const handle = typeof proceduralFn === 'function' ? proceduralFn() : null;
    return {
      source: 'procedural',
      duration: handle?.duration ?? 0.15,
      stop: handle?.stop ?? (() => {}),
    };
  }

  return {
    validateManifest,
    loadManifest,
    registerClip,
    playClipOrProcedural,
    hasClip: (key) => clips.has(key),
    getClipBuffer: (key) => clips.get(key)?.buffer ?? null,
    getManifestSummary: () => ({
      count: manifestEntries.length,
      loadedCount: clips.size,
      totalDeclaredBytes,
      maxBudgetBytes,
    }),
  };
}

/**
 * Create the one-shot SFX synthesizer bound to an AudioBus + VoicePool + CC0 registry.
 */
export function createSfxPlayer(bus, { maxVoices = VOICE_CAP_MOBILE, rng = Math.random, cc0Clips = null } = {}) {
  const pool = createVoicePool({ maxVoices });
  const clips = cc0Clips ?? createCc0ClipRegistry();
  let coinComboStep = 0;
  let lastCoinTime = -10;
  let burstStep = 0;
  let lastBurstTime = -10;

  function jitterFactor(spread = 0.06) {
    return 1 + (rng() * 2 - 1) * spread;
  }

  function createVoiceBuilder(ctx, destination, now) {
    const sources = [];
    const gains = [];
    const nodes = [];
    let maxEnd = now + 0.02;

    function registerEnd(t) {
      if (t > maxEnd) maxEnd = t;
    }

    function osc({
      type = 'triangle',
      startFreq,
      endFreq = startFreq,
      start = now,
      duration = 0.1,
      gain = 0.12,
      attack = 0.002,
      filter = null,
      detune = 0,
    }) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      const f0 = Math.max(25, startFreq);
      const f1 = Math.max(25, endFreq);
      o.frequency.setValueAtTime(f0, start);
      if (f1 !== f0 && typeof o.frequency.exponentialRampToValueAtTime === 'function') {
        o.frequency.exponentialRampToValueAtTime(f1, start + duration);
      }
      if (detune && o.detune && typeof o.detune.setValueAtTime === 'function') {
        o.detune.setValueAtTime(detune, start);
      }

      if (attack > 0.001 && typeof g.gain.linearRampToValueAtTime === 'function') {
        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(gain, start + Math.min(attack, duration * 0.4));
      } else {
        g.gain.setValueAtTime(gain, start);
      }
      if (typeof g.gain.exponentialRampToValueAtTime === 'function') {
        g.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      }

      let tail = o;
      if (filter && typeof ctx.createBiquadFilter === 'function') {
        const f = ctx.createBiquadFilter();
        f.type = filter.type ?? 'lowpass';
        f.frequency.setValueAtTime(filter.freq ?? 1200, start);
        if (filter.endFreq && typeof f.frequency.exponentialRampToValueAtTime === 'function') {
          f.frequency.exponentialRampToValueAtTime(Math.max(40, filter.endFreq), start + duration);
        }
        if (filter.Q !== undefined) f.Q.setValueAtTime(filter.Q, start);
        tail.connect(f);
        tail = f;
        nodes.push(f);
      }
      tail.connect(g);
      g.connect(destination);
      o.start(start);
      o.stop(start + duration + 0.01);
      sources.push(o);
      gains.push(g);
      nodes.push(o, g);
      registerEnd(start + duration + 0.01);
      return o;
    }

    function noise({
      color = 'white',
      start = now,
      duration = 0.08,
      gain = 0.1,
      filterType = 'bandpass',
      freq = 1200,
      endFreq = null,
      Q = 1.5,
    }) {
      const buf = color === 'pink' ? bus.noiseBuffers?.pink : bus.noiseBuffers?.white;
      if (!buf || typeof ctx.createBufferSource !== 'function') return null;
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = buf;
      src.loop = false;
      g.gain.setValueAtTime(gain, start);
      if (typeof g.gain.exponentialRampToValueAtTime === 'function') {
        g.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      }
      let tail = src;
      if (typeof ctx.createBiquadFilter === 'function') {
        const f = ctx.createBiquadFilter();
        f.type = filterType;
        f.frequency.setValueAtTime(Math.max(40, freq), start);
        if (endFreq && typeof f.frequency.exponentialRampToValueAtTime === 'function') {
          f.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + duration);
        }
        f.Q.setValueAtTime(Q, start);
        tail.connect(f);
        tail = f;
        nodes.push(f);
      }
      tail.connect(g);
      g.connect(destination);
      src.start(start);
      src.stop(start + duration + 0.01);
      sources.push(src);
      gains.push(g);
      nodes.push(src, g);
      registerEnd(start + duration + 0.01);
      return src;
    }

    function finish() {
      return {
        duration: Math.max(0.02, maxEnd - now),
        stop: (t) => {
          for (const g of gains) rampParam(g.gain, 0.0001, t, 0.008);
          for (const s of sources) safeStopNode(s, t + 0.012);
          for (const n of nodes) safeDisconnect(n);
        },
      };
    }

    return { osc, noise, finish };
  }

  function trigger({
    eventKey,
    clipKey = null,
    priority = SFX_PRIORITY.GAMEPLAY,
    duration = 0.14,
    cooldownSec = 0,
    rate = 1,
    clipGain = 0.25,
    render,
  }) {
    const ctx = bus.ctx;
    if (!ctx) return false;
    const now = ctx.currentTime ?? 0;
    const acq = pool.tryAcquire({ eventKey, priority, now, duration, cooldownSec });
    if (!acq.granted) return false;

    const runProcedural = () => {
      const builder = createVoiceBuilder(ctx, bus.sfxBus, now);
      render(builder, now);
      return builder.finish();
    };

    const result = clipKey
      ? clips.playClipOrProcedural(clipKey, runProcedural, {
          ctx,
          destination: bus.sfxBus,
          now,
          rate,
          gain: clipGain,
        })
      : runProcedural();

    pool.setStopFn(acq.voiceId, result.stop);
    return true;
  }

  // ---- All 10 Gun procedural recipes (GUN_CATALOG IDs) ----
  const gunRenderers = {
    // blaster-a: clean toy-laser chirp (640 -> 200 Hz triangle 85 ms + soft 1280 -> 960 Hz sine ping)
    dart: (b, now, j) => {
      b.osc({ type: 'triangle', startFreq: 640 * j, endFreq: 200 * j, start: now, duration: 0.085, gain: 0.12 });
      b.osc({ type: 'sine', startFreq: 1280 * j, endFreq: 960 * j, start: now, duration: 0.045, gain: 0.05 });
    },
    // blaster-d: crisp rapid pulse (780 -> 280 Hz bandpass square 55 ms + tight click attack)
    repeater: (b, now, j) => {
      b.osc({
        type: 'square',
        startFreq: 780 * j,
        endFreq: 280 * j,
        start: now,
        duration: 0.055,
        gain: 0.09,
        filter: { type: 'bandpass', freq: 1450 * j, Q: 1.8 },
      });
      b.noise({ color: 'white', start: now, duration: 0.018, gain: 0.04, filterType: 'highpass', freq: 2400 });
    },
    // blaster-b: staccato electronic burst (720 -> 320 Hz sawtooth + transient tick + slight pitch step)
    burst: (b, now, j) => {
      if (now - lastBurstTime > 0.22) burstStep = 0;
      const stepScale = 1 + (burstStep % 3) * 0.06;
      burstStep++;
      lastBurstTime = now;
      b.osc({
        type: 'sawtooth',
        startFreq: 720 * j * stepScale,
        endFreq: 320 * j * stepScale,
        start: now,
        duration: 0.062,
        gain: 0.1,
        filter: { type: 'lowpass', freq: 2600, endFreq: 900, Q: 1.4 },
      });
      b.noise({ color: 'white', start: now, duration: 0.02, gain: 0.045, filterType: 'bandpass', freq: 3100, Q: 2.2 });
    },
    // blaster-f: wide chunky spread blast (LP white-noise sweep 1400 -> 260 Hz 120 ms + 240 -> 75 Hz punch sine)
    scatter: (b, now, j) => {
      b.osc({ type: 'sine', startFreq: 240 * j, endFreq: 75 * j, start: now, duration: 0.12, gain: 0.17 });
      b.noise({
        color: 'white',
        start: now,
        duration: 0.12,
        gain: 0.14,
        filterType: 'lowpass',
        freq: 1400 * j,
        endFreq: 260,
        Q: 1.2,
      });
    },
    // blaster-c: dual detuned oscillators (540 + 568 Hz -> 190 Hz, 80 ms) for parallel twin-barrel width
    twin: (b, now, j) => {
      b.osc({ type: 'triangle', startFreq: 540 * j, endFreq: 190 * j, start: now, duration: 0.08, gain: 0.095 });
      b.osc({
        type: 'triangle',
        startFreq: 568 * j,
        endFreq: 198 * j,
        start: now,
        duration: 0.08,
        gain: 0.095,
        detune: 14,
      });
    },
    // blaster-g: ultra-tight high-rate pop (900 -> 360 Hz triangle 38 ms + tiny HP noise tick)
    smg: (b, now, j) => {
      b.osc({ type: 'triangle', startFreq: 900 * j, endFreq: 360 * j, start: now, duration: 0.038, gain: 0.09 });
      b.noise({ color: 'white', start: now, duration: 0.016, gain: 0.045, filterType: 'highpass', freq: 3400, Q: 1.0 });
    },
    // blaster-e: deep piercing rail thump (300 -> 62 Hz saw + sub-sine 160 ms + 1450 Hz metallic ring)
    heavy: (b, now, j) => {
      b.osc({
        type: 'sawtooth',
        startFreq: 300 * j,
        endFreq: 62 * j,
        start: now,
        duration: 0.16,
        gain: 0.15,
        filter: { type: 'lowpass', freq: 1100, endFreq: 280, Q: 2.0 },
      });
      b.osc({ type: 'sine', startFreq: 150 * j, endFreq: 48 * j, start: now, duration: 0.16, gain: 0.14 });
      b.osc({ type: 'sine', startFreq: 1450 * j, endFreq: 1180 * j, start: now, duration: 0.11, gain: 0.045 });
    },
    // blaster-h: sharp high-velocity crack (1850 -> 180 Hz fast sweep 110 ms + HP noise whip + resonant 180 ms tail)
    sniper: (b, now, j) => {
      b.osc({ type: 'sawtooth', startFreq: 1850 * j, endFreq: 180 * j, start: now, duration: 0.11, gain: 0.14 });
      b.noise({
        color: 'white',
        start: now,
        duration: 0.075,
        gain: 0.12,
        filterType: 'highpass',
        freq: 2200,
        Q: 2.4,
      });
      b.osc({
        type: 'triangle',
        startFreq: 620 * j,
        endFreq: 240 * j,
        start: now + 0.02,
        duration: 0.18,
        gain: 0.06,
        filter: { type: 'bandpass', freq: 980, Q: 4.5 },
      });
    },
    // blaster-m: hollow launcher thoomp (260 -> 92 Hz resonant bandpass Q=4 130 ms + airy pop transient)
    splash: (b, now, j) => {
      b.osc({
        type: 'triangle',
        startFreq: 260 * j,
        endFreq: 92 * j,
        start: now,
        duration: 0.13,
        gain: 0.18,
        filter: { type: 'bandpass', freq: 290 * j, endFreq: 110, Q: 4.0 },
      });
      b.noise({
        color: 'pink',
        start: now,
        duration: 0.065,
        gain: 0.1,
        filterType: 'bandpass',
        freq: 620,
        Q: 2.0,
      });
    },
    // blaster-n: rotary rapid rattle (480 -> 170 Hz short pulse 34 ms + BP pink-noise clack)
    chaingun: (b, now, j) => {
      b.osc({ type: 'square', startFreq: 480 * j, endFreq: 170 * j, start: now, duration: 0.034, gain: 0.095 });
      b.noise({
        color: 'pink',
        start: now,
        duration: 0.028,
        gain: 0.08,
        filterType: 'bandpass',
        freq: 1350 * j,
        Q: 2.6,
      });
    },
  };

  function shoot(gunId = 'dart') {
    const id = typeof gunId === 'string' && gunRenderers[gunId] ? gunId : 'dart';
    const eventKey = `shoot:${id}`;
    const cooldownSec = SWARM_COOLDOWNS_SEC[eventKey] ?? 0;
    const duration = id === 'sniper' ? 0.2 : id === 'heavy' ? 0.17 : 0.12;
    const j = jitterFactor(0.055);
    return trigger({
      eventKey,
      clipKey: eventKey,
      priority: SFX_PRIORITY.GAMEPLAY,
      duration,
      cooldownSec,
      rate: j,
      render: (b, now) => gunRenderers[id](b, now, j),
    });
  }

  function hit(step = 0) {
    const j = jitterFactor(0.065);
    const s = Math.max(0, Math.min(6, Number(step) || 0));
    return trigger({
      eventKey: 'hit',
      priority: SFX_PRIORITY.AMBIENT,
      duration: 0.12,
      cooldownSec: SWARM_COOLDOWNS_SEC.hit,
      render: (b, now) => {
        b.osc({
          type: 'triangle',
          startFreq: (420 + s * 95) * j,
          endFreq: (660 + s * 105) * j,
          start: now,
          duration: 0.11,
          gain: 0.11,
        });
      },
    });
  }

  function zombiePop() {
    const j = jitterFactor(0.07);
    return trigger({
      eventKey: 'zombiePop',
      clipKey: 'zombiePop',
      priority: SFX_PRIORITY.AMBIENT,
      duration: 0.11,
      cooldownSec: SWARM_COOLDOWNS_SEC.zombiePop,
      rate: j,
      render: (b, now) => {
        b.osc({ type: 'triangle', startFreq: 340 * j, endFreq: 140 * j, start: now, duration: 0.068, gain: 0.13 });
        b.osc({ type: 'sine', startFreq: 580 * j, endFreq: 920 * j, start: now + 0.032, duration: 0.058, gain: 0.1 });
      },
    });
  }

  function coin() {
    const now = bus.ctx?.currentTime ?? 0;
    if (now - lastCoinTime > 0.45) coinComboStep = 0;
    const comboScale = Math.pow(1.06, Math.min(8, coinComboStep));
    const j = jitterFactor(0.03);
    const ok = trigger({
      eventKey: 'coin',
      clipKey: 'coin',
      priority: SFX_PRIORITY.AMBIENT,
      duration: 0.15,
      cooldownSec: SWARM_COOLDOWNS_SEC.coin,
      rate: comboScale * j,
      render: (b, t) => {
        b.osc({ type: 'sine', startFreq: 880 * comboScale * j, endFreq: 1175 * comboScale * j, start: t, duration: 0.068, gain: 0.095 });
        b.osc({ type: 'sine', startFreq: 1175 * comboScale * j, endFreq: 1568 * comboScale * j, start: t + 0.048, duration: 0.088, gain: 0.095 });
      },
    });
    if (ok) {
      coinComboStep++;
      lastCoinTime = now;
    }
    return ok;
  }

  function pickup() {
    return trigger({
      eventKey: 'pickup',
      clipKey: 'pickup',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.19,
      render: (b, now) => {
        b.osc({ type: 'triangle', startFreq: 523, endFreq: 659, start: now, duration: 0.09, gain: 0.12 });
        b.osc({ type: 'triangle', startFreq: 659, endFreq: 784, start: now + 0.07, duration: 0.11, gain: 0.12 });
      },
    });
  }

  function fanfare(eventKey) {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    return trigger({
      eventKey,
      clipKey: eventKey,
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.48,
      render: (b, now) => {
        for (let i = 0; i < notes.length; i++) {
          const f = notes[i];
          b.osc({ type: 'triangle', startFreq: f, endFreq: f * 1.02, start: now + i * 0.095, duration: 0.18, gain: 0.14 });
        }
      },
    });
  }

  function levelUp() {
    const notes = [440, 554.37, 659.25, 880];
    return trigger({
      eventKey: 'levelUp',
      clipKey: 'levelUp',
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.42,
      render: (b, now) => {
        for (let i = 0; i < notes.length; i++) {
          const f = notes[i];
          b.osc({ type: 'triangle', startFreq: f, endFreq: f * 1.03, start: now + i * 0.075, duration: 0.15, gain: 0.14 });
        }
      },
    });
  }

  function gateOpen() {
    const notes = [440, 554.37, 659.25];
    return trigger({
      eventKey: 'gateOpen',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.36,
      render: (b, now) => {
        b.osc({ type: 'triangle', startFreq: notes[0], endFreq: notes[1], start: now, duration: 0.11, gain: 0.12 });
        b.osc({ type: 'triangle', startFreq: notes[1], endFreq: notes[2], start: now + 0.085, duration: 0.11, gain: 0.12 });
        b.osc({ type: 'triangle', startFreq: notes[2], endFreq: 880, start: now + 0.17, duration: 0.18, gain: 0.14 });
      },
    });
  }

  function heartLoss() {
    return trigger({
      eventKey: 'heartLoss',
      clipKey: 'heartLoss',
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.26,
      render: (b, now) => {
        b.osc({ type: 'sawtooth', startFreq: 220, endFreq: 115, start: now, duration: 0.15, gain: 0.14 });
        b.osc({ type: 'sawtooth', startFreq: 150, endFreq: 85, start: now + 0.09, duration: 0.14, gain: 0.12 });
      },
    });
  }

  function heartRefill() {
    return trigger({
      eventKey: 'heartRefill',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.24,
      render: (b, now) => {
        b.osc({ type: 'sine', startFreq: 523.25, endFreq: 659.25, start: now, duration: 0.1, gain: 0.11 });
        b.osc({ type: 'sine', startFreq: 783.99, endFreq: 1046.5, start: now + 0.08, duration: 0.14, gain: 0.12 });
      },
    });
  }

  function wreck() {
    return trigger({
      eventKey: 'wreck',
      clipKey: 'wreck',
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.34,
      render: (b, now) => {
        b.osc({ type: 'sawtooth', startFreq: 165, endFreq: 46, start: now, duration: 0.24, gain: 0.18 });
        b.osc({ type: 'square', startFreq: 112, endFreq: 40, start: now + 0.065, duration: 0.22, gain: 0.13 });
        b.noise({ color: 'pink', start: now, duration: 0.22, gain: 0.16, filterType: 'lowpass', freq: 920, endFreq: 160, Q: 1.5 });
      },
    });
  }

  function smash(intensity = 1) {
    const scale = Math.max(0.4, Math.min(1.5, Number(intensity) || 1));
    const j = jitterFactor(0.06);
    return trigger({
      eventKey: 'smash',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.15,
      render: (b, now) => {
        b.osc({ type: 'sine', startFreq: 145 * j, endFreq: 42, start: now, duration: 0.095, gain: 0.14 * scale });
        b.noise({
          color: 'white',
          start: now,
          duration: 0.065,
          gain: 0.11 * scale,
          filterType: 'lowpass',
          freq: Math.min(1400, 520 + 480 * scale),
          endFreq: 180,
          Q: 1.2,
        });
      },
    });
  }

  function collision(speed = 8) {
    const norm = Math.max(0.25, Math.min(1.4, (Number(speed) || 8) / 14));
    const j = jitterFactor(0.06);
    return trigger({
      eventKey: 'scrape',
      priority: SFX_PRIORITY.AMBIENT,
      duration: 0.12,
      cooldownSec: SWARM_COOLDOWNS_SEC.scrape,
      render: (b, now) => {
        b.osc({ type: 'triangle', startFreq: 140 * j, endFreq: 40, start: now, duration: 0.09, gain: 0.13 * norm });
        b.noise({
          color: 'white',
          start: now,
          duration: 0.06,
          gain: 0.09 * norm,
          filterType: 'lowpass',
          freq: 500 + 700 * norm,
          Q: 1.4,
        });
      },
    });
  }

  function scrape(speed = 6) {
    return collision(speed);
  }

  function explosion(radius = 5) {
    const scale = Math.max(0.6, Math.min(1.4, (Number(radius) || 5) / 5));
    return trigger({
      eventKey: 'explosion',
      clipKey: 'explosion',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.28,
      render: (b, now) => {
        b.osc({ type: 'sine', startFreq: 130, endFreq: 34, start: now, duration: 0.22, gain: 0.2 * scale });
        b.noise({
          color: 'pink',
          start: now,
          duration: 0.24,
          gain: 0.18 * scale,
          filterType: 'lowpass',
          freq: 1100,
          endFreq: 140,
          Q: 1.2,
        });
      },
    });
  }

  function jump() {
    return trigger({
      eventKey: 'jump',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.16,
      render: (b, now) => {
        b.osc({ type: 'sine', startFreq: 240, endFreq: 620, start: now, duration: 0.15, gain: 0.12 });
      },
    });
  }

  function land() {
    return trigger({
      eventKey: 'land',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.11,
      render: (b, now) => {
        b.osc({ type: 'triangle', startFreq: 130, endFreq: 50, start: now, duration: 0.095, gain: 0.12 });
      },
    });
  }

  function buzz() {
    return trigger({
      eventKey: 'buzz',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.18,
      render: (b, now) => {
        b.osc({ type: 'sawtooth', startFreq: 190, endFreq: 110, start: now, duration: 0.17, gain: 0.1 });
      },
    });
  }

  function driftBoostChime(tier = 1) {
    const isTier2 = Number(tier) >= 2;
    return trigger({
      eventKey: `driftBoostChime:${isTier2 ? 2 : 1}`,
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.22,
      render: (b, now) => {
        const base = isTier2 ? 784 : 587.33;
        b.osc({ type: 'triangle', startFreq: base, endFreq: base * 1.25, start: now, duration: 0.11, gain: 0.12 });
        if (isTier2) {
          b.osc({ type: 'sine', startFreq: base * 1.5, endFreq: base * 1.75, start: now + 0.04, duration: 0.15, gain: 0.1 });
        }
      },
    });
  }

  function driftBoostRelease(tier = 1) {
    const isTier2 = Number(tier) >= 2;
    return trigger({
      eventKey: 'driftBoostRelease',
      priority: SFX_PRIORITY.GAMEPLAY,
      duration: 0.28,
      render: (b, now) => {
        b.osc({
          type: 'sawtooth',
          startFreq: isTier2 ? 280 : 220,
          endFreq: isTier2 ? 840 : 620,
          start: now,
          duration: 0.22,
          gain: 0.13,
          filter: { type: 'bandpass', freq: 900, endFreq: 2400, Q: 2.2 },
        });
        b.noise({
          color: 'white',
          start: now,
          duration: 0.2,
          gain: isTier2 ? 0.12 : 0.08,
          filterType: 'bandpass',
          freq: 700,
          endFreq: 2600,
          Q: 1.8,
        });
      },
    });
  }

  function dinnerRush() {
    const notes = [392, 493.88, 587.33, 783.99];
    return trigger({
      eventKey: 'dinnerRush',
      clipKey: 'dinnerRush',
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.45,
      render: (b, now) => {
        for (let i = 0; i < notes.length; i++) {
          b.osc({
            type: 'sawtooth',
            startFreq: notes[i],
            endFreq: notes[i] * 1.03,
            start: now + i * 0.08,
            duration: 0.16,
            gain: 0.11,
            filter: { type: 'lowpass', freq: 1800, Q: 1.5 },
          });
        }
      },
    });
  }

  function shiftComplete() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    return trigger({
      eventKey: 'shiftComplete',
      clipKey: 'shiftComplete',
      priority: SFX_PRIORITY.CRITICAL,
      duration: 0.62,
      render: (b, now) => {
        for (let i = 0; i < notes.length; i++) {
          b.osc({
            type: 'triangle',
            startFreq: notes[i],
            endFreq: notes[i] * 1.015,
            start: now + i * 0.09,
            duration: 0.22,
            gain: 0.14,
          });
        }
      },
    });
  }

  return {
    pool,
    clips,
    shoot,
    hit,
    zombiePop,
    coin,
    pickup,
    delivery: () => fanfare('delivery'),
    levelComplete: () => fanfare('levelComplete'),
    levelUp,
    gateOpen,
    heartLoss,
    heartRefill,
    wreck,
    smash,
    collision,
    scrape,
    explosion,
    jump,
    land,
    buzz,
    driftBoostChime,
    driftBoostRelease,
    dinnerRush,
    shiftComplete,
    setQualityTier: (tier) => pool.setMaxVoices(voiceCapForQualityTier(tier)),
    clearAll: (now = bus.ctx?.currentTime ?? 0) => {
      pool.clearAll(now);
      coinComboStep = 0;
      burstStep = 0;
    },
    resetCooldowns: () => pool.resetCooldowns(),
  };
}
