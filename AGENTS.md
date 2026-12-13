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

Vite 8 multi-asset + PWA production build deployed to GitHub Pages via GitHub Actions (`.github/workflows/ci.yml`). Root `index.html` is hand-authored source and `dist/` is gitignored; verify builds with `npm run build`, `npm run verify:dist`, and `npm run test:smoke`. Details: `docs/agents/build-and-deploy.md`.
