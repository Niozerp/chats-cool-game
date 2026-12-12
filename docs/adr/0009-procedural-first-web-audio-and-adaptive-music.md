# Procedural-first Web Audio, voice-capped SFX, and 0 KB adaptive music

The prototype sound module had no bus limiter, no voice cap, `setTimeout`-based note scheduling, no vehicle audio, no music, and missed iOS Safari's `interrupted` audio state. We decided to ship a procedural-first Web Audio architecture under `src/audio/` routing `sfxBus`, `vehicleBus`, and `musicBus` through `masterGain` into a `DynamicsCompressorNode` limiter, enforcing priority-capped one-shot SFX polyphony (`12` voices on Low/Medium, `16` on High/Ultra) with 45–60 ms swarm cooldowns, synthesizing distinct recipes for all 10 Guns plus one zero-allocation persistent vehicle synth, driving a 0 KB lookahead-sequenced adaptive soundtrack across 5 gameplay states, allowing optional curated human-made CC0 hero clips (`<= 1 MB` total mono LAME-tagged MP3s with procedural fallback), and hardening iOS Safari and background-tab recovery.

## Considered Options

- Ship full pre-recorded multi-stem music loops as external audio files: rejected. Adds 1–2+ MB of download weight and 15–25 MB of decoded stereo Float32 PCM RAM on mobile, and risks MP3 encoder/decoder priming loop seams across browsers.
- Keep unbounded one-shot oscillators and `setTimeout` scheduling: rejected. 150-Zombie swarms clip above `0 dBFS`, spike mobile GC/CPU, and jitter whenever frame times fluctuate.
- Use AI-generated SFX or music: rejected. Violates the project's human-made CC0 and procedural craft standard.
- Use `AudioParam.cancelAndHoldAtTime` or force `navigator.audioSession.type = 'playback'`: rejected. `cancelAndHoldAtTime` is unsupported in Firefox, and `'playback'` overrides the iOS hardware silent switch and interrupts players' background music or podcasts.

## Consequences

- Audio stays near-zero footprint (0 KB procedural baseline; optional CC0 hero clips capped at `<= 1 MB` with a per-file source/license manifest) and degrades cleanly to procedural synthesis if any optional clip is absent or fails decoding.
- All multi-note SFX and the 5-state adaptive soundtrack (`Menu`, `Cruising`, `On foot / Yard Danger`, `Dinner Rush / Boss / Overtime`, `Shop / Pause / Level-up` low-pass duck) schedule sample-accurately on `ctx.currentTime` (25 ms tick / 100 ms lookahead) using cross-browser `cancelScheduledValues` + `setValueAtTime` + `setTargetAtTime`.
- Voice-priority eviction, swarm cooldown throttling, and music state transitions are pure, deterministic modules testable headlessly against a fake `AudioContext`.
- Audio unlocks on first user gesture until `ctx.state === 'running'`, preserves iOS `'ambient'` session semantics, suspends/resumes cleanly on `visibilitychange`, recovers from iOS `'interrupted'`, and runs a 250 ms `currentTime`-freeze watchdog on resume.
- Every gameplay-critical audio cue pairs with a clear visual cue so deaf or muted players lose zero tactical information.
