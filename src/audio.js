// Procedural Web Audio SFX: zero external files, safe in headless/test environments.

export function createSoundEngine() {
  let ctx = null;
  let muted = false;

  function ensureCtx() {
    if (muted) return null;
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, endFreq, duration, type = 'triangle', gainVal = 0.14) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  return {
    isMuted: () => muted,
    setMuted: (val) => { muted = Boolean(val); return muted; },
    toggleMute: () => { muted = !muted; return muted; },
    unlock: () => { ensureCtx(); },
    shoot: () => tone(560, 180, 0.09, 'square', 0.08),
    hit: (step = 0) => tone(420 + step * 110, 680 + step * 120, 0.12, 'triangle', 0.13),
    zombiePop: () => {
      tone(340, 140, 0.07, 'triangle', 0.14);
      setTimeout(() => tone(580, 920, 0.06, 'sine', 0.11), 35);
    },
    buzz: () => tone(190, 110, 0.18, 'sawtooth', 0.1),
    heartLoss: () => {
      tone(220, 115, 0.16, 'sawtooth', 0.12);
      setTimeout(() => tone(150, 85, 0.14, 'sawtooth', 0.1), 90);
    },
    smash: () => tone(160, 55, 0.14, 'sawtooth', 0.14),
    wreck: () => {
      tone(160, 48, 0.22, 'sawtooth', 0.16);
      setTimeout(() => tone(110, 42, 0.2, 'square', 0.12), 70);
    },
    jump: () => tone(240, 620, 0.16, 'sine', 0.12),
    land: () => tone(130, 50, 0.1, 'triangle', 0.12),
    coin: () => {
      tone(880, 1175, 0.07, 'sine', 0.1);
      setTimeout(() => tone(1175, 1568, 0.09, 'sine', 0.1), 50);
    },
    pickup: () => {
      tone(523, 659, 0.09, 'triangle', 0.12);
      setTimeout(() => tone(659, 784, 0.11, 'triangle', 0.12), 70);
    },
    levelUp: () => {
      [440, 554, 659, 880].forEach((f, i) => {
        setTimeout(() => tone(f, f * 1.04, 0.15, 'triangle', 0.14), i * 80);
      });
    },
    gateOpen: () => {
      tone(440, 554, 0.12, 'triangle', 0.13);
      setTimeout(() => tone(554, 659, 0.12, 'triangle', 0.13), 90);
      setTimeout(() => tone(659, 880, 0.2, 'triangle', 0.15), 180);
    },
    delivery: () => {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => tone(f, f * 1.02, 0.18, 'triangle', 0.14), i * 100);
      });
    },
    levelComplete: () => {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => tone(f, f * 1.02, 0.18, 'triangle', 0.14), i * 100);
      });
    },
  };
}
