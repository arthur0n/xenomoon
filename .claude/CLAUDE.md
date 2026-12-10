# Xenomoon Forge — framework spine rules

> **Session-start orientation:** before researching this codebase, read
> [docs/FRAMEWORK.md](../docs/FRAMEWORK.md) — the timeless agent-facing map (what the
> framework is, goals, layout directions, self-improvement loops). Read on demand; it is
> intentionally NOT auto-loaded.

Rules for working **on the framework itself** (the Node/JS web UI and tooling under
`ui/`). The bound project's own rules live in the project, not here — they come from the
active domain pack's `orchestrator.md` + the project's own `CLAUDE.md`, which the
framework loads into every project session.

> Scaffold — expand with your own conventions. The essentials below match what the repo
> already enforces.

## Always

- Prefix shell commands with `rtk` (a PreToolUse hook enforces it; see `.claude/settings.json`).
- Plain JS + JSDoc only — no `.ts` files; `.jsx` only under `ui/app/`. Types are checked via tsconfig `checkJs`.
- Node/CLI scripts live in `ui/server/` so eslint's node group + tsconfig type-check them.
- Identity: keep the bronze "lunar" identity, never upstream's look: the ringed-planet
  emblem (mark/logo/favicon), the Lunar-Bronze / Moon-Gold palette in `ui/app/src/core/tokens.css` (the `--green`
  token is Moon Gold, not green), and the brand word "XenomoonForge". Upstream's green alien-head
  emblem and alien-green palette do not come back. When a sync touches `ui/app/src/core/tokens.css` or a stylesheet under `ui/app/src/`,
  `ui/app/project.html`, `ui/app/index.html`, `ui/app/src/core/fonts.js`, or emblem/favicon assets, take upstream's behavior/structure only and resolve
  every color/identity/branding hunk as OURS. Sync runbook: `docs/fork/SEAMS.md`.
- Sync is one-way: fetch from upstream, publish only to our repo. This is a domain-focused fork of
  the godot source `arthur0n/xenodot-forge` (the `upstream` and `origin` remotes). We only ever
  fetch curated, domain-agnostic updates from it (via `/sync-upstream`) and never push to any
  `xenodot-forge` repo; the committed `.husky/pre-push` hook blocks it, and nothing routes around it.
  Our **sole publish target is the `xenomoon` remote** (`arthur0n/xenomoon`): publish with
  `git push xenomoon main`, which goes out as **arthur0n** (the repo owner; the repo-local
  `.git/config` credential pin). See `docs/fork/SYNC.md`.

## Deploy to an install

- "Install the changes", "deploy", "restart the hub": follow [docs/DEPLOY.md](../docs/DEPLOY.md)
  step by step and do nothing else.

## Before committing

- `npm run validate` (tsc + eslint zero-warnings + prettier format check + structure + styles + skill-scope, then `npm test` and
  `npm run test:onboarding`) must pass.
- `npx prettier --write` keeps formatting clean (lint-staged also runs it on commit).

## Layout

- `plugin/` — the framework's capability tree (loaded in every session): agents,
  skills, commands, hooks, `orchestrator.md`, plus the meta skills (`caveman`, `agent-report`,
  `tasks-mcp`, `autonomous-main-goal`), safety hooks, `handoff-summarizer`, and the researcher learning
  loop. Nothing is copied into it from a pack. A session loads it together with the project's domain
  plugin, `domains/<name>/plugin/`. Capabilities namespace as `xenomoon:<name>`.
- `domains/<name>/` — the domain packs (`webapp`, `expoapp`). A **domain is chosen per project**: its
  name is the `domain` of the project's entry in `.xenomoon.json`, written by
  `npm run install-project -- <dir> --domain=<name>`.
  Each pack ships a `plugin/` (agents, skills), a `domain.json` descriptor and an `orchestrator.md`.
  Nothing is copied into `plugin/` and no descriptor is baked: a session loads two plugins, the
  framework's `plugin/` and `domains/<name>/plugin/`, read in place
  (`ui/server/core/session-plugins.js`). A pack's plugin name equals its folder name. `webapp` is a
  populated head-start (issue-driven triage → solution → implement pipeline); `expoapp` is a populated
  React Native/Expo pack (one pack, both platforms). `domains/` stays off the upstream-sync
  surface (see `docs/fork/SEAMS.md`).
- **Doc/command placement:** `plugin/docs/` + `plugin/commands/` SHIP with the plugin and may be
  referenced by capabilities/runtime code; `docs/` and `.claude/` are forge-local only — never
  reference them from `plugin/` or `ui/server`.
- `ui/server/` — Node server + CLI scripts, grouped by area: `core/` (+ `core/http/`),
  `integrations/{hermes,codex}/`, `features/{tasks,promotions,transcripts,skills,autonomous,hub}/`,
  `mcp-tools/` (the in-process `makeXTool` SDK tools), and `cli/` (`setup`, `new`, `doctor`,
  `materialize`, `update-badges`, `release-*`; `promote` lives in `features/promotions/`). New files
  go in the matching area.
- `ui/lib/` — shared JSDoc typedefs + helpers.
- `ui/app/` — the React pages (hub, `index.html`; project, `project.html`): React with Vite, `.jsx` with JSDoc types. `src/` holds `pages/` (one folder per
  page), `features/` (one per area), `components/` (shared pieces), `core/` (store, connection, tokens, and the reducer, state, format, markdown, dom and agents helpers shared by the views).
  The project server serves the built project page at `/`; there is no other page and no `ui/client/`.
  Screen tests are `*.test.jsx` files beside the screen (`npm test` loads them through
  `ui/jsx-test-loader.js`; `src/core/test-dom.js` gives them a browser-like environment and must be their
  first import). Every page part, window and hub row sits in a `PartGuard` (`src/components/PartGuard.jsx`;
  a window in `WindowGuard`), so a crash shows a message in that part only; a new part or window gets its own guard and a crash test.
  Styles sit beside the code they style; `src/core/tokens.css` holds the tokens for both pages, `src/pages/project/project.css` lists the project page's stylesheets in cascade order, and a new stylesheet is added there at the place its rules must have.
  A path is shortened for display only by `shortenPath` (`src/core/paths.js`), when it is drawn: the stored state keeps the full text. A new place
  that shows a path calls it with the folders from `usePathFolders()` (human judgment, because no check can know that a text is a path).
  A page request goes through `src/core/request.js` (`request`, `postJSON`); eslint refuses `fetch` anywhere else under `src/`, except the
  hub's row request (`src/pages/hub/hub-api.js`), which keeps its own timeout code.
  One Vite build makes both into the git-ignored `ui/app/dist/`: `npm run hub` runs it before it listens, each project
  server runs it in the background once it listens (`ui/server/core/app-build.js`).
- `ui/server/core/project-domain.js` gives a project its domain and its two plugin folders;
  `domain-resolver.js` (`loadDomain`/`availableDomains`/`resolveProjectTemplate`) reads
  `domains/<name>/`. Plugin folder paths are built only in `ui/server/core/plugin-dirs.js`
  (`npm run check:plugin-paths` refuses any other). Godot is NOT a
  domain here; it stays the exclusive upstream product, and we pull only curated, domain-agnostic
  updates so the engine payload never lands.
- Layer borders: `ui/app` imports only `ui/app` + `ui/lib`, `ui/server` only `ui/server` + `ui/lib`, `ui/lib` only itself, and no source imports a test file; the one table (`LAYERS`, with the shrink-only `BORDER_DEBT`) is in `ui/server/cli/lint-layer-borders.js`, and eslint holds it (`xenomoon/layer-borders`).
- Never put project-specific files in the framework; it points at an external project, reads it in
  place, and the project stays pure.
