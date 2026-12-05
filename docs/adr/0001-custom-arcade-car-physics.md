# Custom arcade car physics instead of a physics library

The drift is the core skill expression ("drifting is aiming"), which makes car handling a tuned feeling rather than a simulation. We decided to write custom arcade physics (fake forces, tuned grip and slide behavior, no rigid-body engine) instead of integrating rapier or cannon-es. A real simulation would fight the drift feel, add bundle weight the phone budget can't spare, and turn every handling tweak into friction-coefficient tuning.

## Considered Options

- rapier / cannon-es rigid bodies: physically honest, but drift-feel becomes indirect tuning through mass/friction parameters, and heavier on mobile.
- Start custom, swap to a library if drifting feels wrong: dropped as the default plan; the custom model is deliberately the commitment, so handling work accumulates in one place instead of straddling two.

## Consequences

- Car handling code is ours to maintain: no library gives us drift, drift must be modeled directly.
- Any future need for "real" collisions (knock over props, stacked crates) will be solved with cheap bespoke responses (impulses, scripted break-apart), not by adopting a physics engine mid-project; revisit via a new ADR if that ever stops being enough.
