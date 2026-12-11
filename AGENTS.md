# chat's cool game

Vite + three.js game project.

## Agent skills

### Issue tracker

GitHub Issues (Niozerp/chats-cool-game) via the `gh` CLI. Write PR descriptions with the `pr` skill. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md`, `IDENTITY.md` (look, feel, mobile budgets), `CODING_STANDARDS.md` (review rules), and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Build and deploy

`index.html` at the repo root is a GENERATED file: the single-file production build. The dev template is `dev.html` (`npm run dev`, then open http://localhost:5173/dev.html). **Always run `npm run build` and commit the regenerated `index.html` as part of any ticket commit or push** - GitHub Pages serves `main` directly, so a push without a fresh `index.html` deploys stale gameplay. Never hand-edit the root `index.html`; change `dev.html` / `src/` and rebuild. Details: `docs/agents/build-and-deploy.md`. CI (`.github/workflows/ci.yml`) runs `npm run lint`, `npm test`, and `npm run build` on every PR and fails on a stale `index.html` - the AGENTS.md rule is machine-enforced, not just prose.
