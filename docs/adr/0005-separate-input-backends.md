---
status: superseded by ADR-0007
---

# Touch and Desktop are separate input backends with no shared control state

The game ships on phones and on desktops, and each deserves a control scheme built for its own hardware. We decided that the Touch backend and the Desktop backend keep separate state, separate mappings into game commands, and separate tests, instead of writing into one shared input object as the puzzle game did. A shared object looks like less code, but it pushed desktop driving through a touch movement vector and mixed three aim sources into one decision.

## Consequences

- Each backend is tuned on its own. Key steering gets a ramp that the analog stick does not need, and the desktop camera has its own height and distance.
- The game picks the active backend from the most recent input type, with a manual setting as the override. Only the active backend's on-screen controls are shown. The selector ignores non-intentional viewport touches while Desktop driving keys are held so a stray palm/touchscreen brush does not wipe active keyboard input (this lives in the selector, not in shared backend state).
- Mobile-first still holds: every feature ships on phone touch and phones set the performance budgets. The Desktop backend is a scheme in its own right, not a port of touch.
