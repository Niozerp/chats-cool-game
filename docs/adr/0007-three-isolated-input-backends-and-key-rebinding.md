# Three isolated Input backends and physical-code Desktop key rebinding

Orbit Eats ships across phones, desktops, and controllers, and each hardware class needs a dedicated control scheme with zero cross-contamination. We decided to supersede ADR-0005 by expanding the isolated backend architecture to **three** backends — **Touch**, **Desktop**, and **Gamepad** — with zero shared control state, a `Controls` setting (`Auto`, `Touch`, `Desktop`, `Gamepad`), a `0.25` Gamepad stick/trigger hot-swap activity gate, auto-pause on active controller disconnect, and Desktop 7-action key rebinding (`throttle`, `brake`, `steerLeft`, `steerRight`, `handbrake`, `action`, `pause`) matched on physical `KeyboardEvent.code` with primary/secondary slots, captured `event.key` display labels, conflict swapping, and Reset to Defaults.

## Considered Options

- Map Gamepad inputs into a shared control state or synthesize Desktop key events: rejected. Repeats the pre-ADR-0005 coupling problem, applies Desktop steering ramps to analog sticks, and makes outgoing-backend resets brittle.
- Hot-swap to Gamepad on any non-zero axis delta: rejected. Analog stick drift on resting controllers steals control from Desktop or Touch mid-Run.
- Rebind Desktop keys using `KeyboardEvent.key` or rely exclusively on `navigator.keyboard.getLayoutMap()`: rejected. `event.key` shifts with modifiers and breaks physical WASD hand placement across QWERTY/AZERTY/Dvorak layouts, while `getLayoutMap()` is Chromium-only (unsupported in Firefox and Safari).
- Require hardware haptics or build per-VID/PID controller tables: rejected. `Gamepad.vibrationActuator.playEffect("dual-rumble")` and `navigator.vibrate()` are absent on iOS Safari and Firefox, and raw index fallback with a Settings notice handles non-standard controllers cleanly without brittle hardware tables.

## Consequences

- ADR-0005 is superseded. Touch, Desktop, and Gamepad each live in isolated modules under `src/input/` with separate state, command mappers, and fake-DOM headless tests.
- `Auto` hot-swapping requires Gamepad input above `0.25` (or any button press), preserves the Desktop palm-touch guard against stray viewport touches while driving keys are held, and resets the outgoing backend on every switch.
- Gamepad polls fresh `navigator.getGamepads()` snapshots per frame (never caching `gamepadconnected` objects), uses radial scaled deadzones (default `15%`, configurable `10%–35%`), mirrors twin-stick aim/auto-fire at `>= 0.25` deflection, shares the Desktop camera preset, and immediately zeroes inputs and opens Pause on active controller disconnect.
- Desktop bindings match on `KeyboardEvent.code`, persist captured `event.key` display labels with a static fallback formatter, block reserved keys (`Escape`, `Meta`, `Tab`), and derive `preventDefault()` codes dynamically from active bindings.
- Controller rumble and Android phone vibration are strictly progressive enhancement behind a Settings toggle and fail silently when unsupported.
