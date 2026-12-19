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
- Identity: keep the bronze "lunar" identity: the ringed-planet
  emblem (mark/logo/favicon), the Lunar-Bronze / Moon-Gold palette in `ui/app/src/core/tokens.css` (the `--green`
  token is Moon Gold, not green), and the brand word "XenomoonForge". A green alien-head
  emblem or an alien-green palette is not used in `ui/app/src/`, `ui/app/project.html`, `ui/app/index.html`,
  `ui/app/src/core/fonts.js` or the emblem/favicon assets.
- Publish: our **sole publish target is `arthur0n/xenomoon`**, the `origin` remote of a clone: publish with
  `git push origin main`, which goes out as **arthur0n** (the repo owner; the repo-local
  `.git/config` credential pin).

## Deploy to an install

- "Install the changes", "deploy", "restart the hub": follow [docs/DEPLOY.md](../docs/DEPLOY.md)
  step by step and do nothing else.

## Before committing

- `npm run validate` (tsc + eslint zero-warnings + prettier format check + structure + styles + skill-scope, then `npm test` and
  `npm run test:onboarding`) must pass.
- `npx prettier --write` keeps formatting clean (lint-staged also runs it on commit).

## Layout

- `plugin/` — the framework's capability tree (loaded in every session): `agents/`,
  `skills/` (the stage methods, the library-record skills, and the meta skills `caveman-forge`, `agent-report`,
  `tasks-mcp`, `autonomous-main-goal`), `hooks/` (the safety and gate hooks), `docs/` (`flow/`, `process/`
  and the library standard), `library/` and `templates/`. The orchestrator text is not in it: it is
  `ui/orchestrator-spine.md` plus the pack's `orchestrator.md`, read in place. Nothing is copied into it from a pack. A session loads it together with the project's domain
  plugin, `domains/<name>/plugin/`. Capabilities namespace as `xenomoon:<name>`.
- `domains/<name>/` — the domain packs (`webapp`, `expoapp`, `framework`, `coghatch`). A **domain is chosen per project**: its
  name is the `domain` of the project's entry in `.xenomoon.json`, written by
  `npm run install-project -- <dir> --domain=<name>`.
  Each pack ships a `plugin/` (agents, skills), a `domain.json` descriptor and an `orchestrator.md`.
  Nothing is copied into `plugin/` and no descriptor is baked: a session loads two plugins, the
  framework's `plugin/` and `domains/<name>/plugin/`, read in place
  (`ui/server/core/session-plugins.js`). A pack's plugin name equals its folder name. `webapp` is a
  populated head-start (issue-driven triage → solution → implement pipeline); `expoapp` is a populated
  React Native/Expo pack (one pack, both platforms); `framework` is for a project that is a clone of this repo
  (an issue runs the whole flow there, like in any other project).
- **Doc placement:** `plugin/docs/` SHIPS with the plugin and may be
  referenced by capabilities/runtime code (the plugin has no command surface); `docs/` and `.claude/` are forge-local only — never
  reference them from `plugin/` or `ui/server`.
- `ui/server/` — Node server + CLI scripts, grouped by area: `core/` (+ `core/http/`; `core/index.js` is the entry path only),
  `start/` (the server body `project-server.js` and `install-features.js`),
  `agents/` (the agents catalog and its routes), `integrations/{hermes,codex,kimi,acp,fresh-agent}/`, `features/{tasks,promotions,transcripts,skills,autonomous,hub,library,pulse}/`,
  `mcp-tools/` (the in-process `makeXTool` SDK tools), and `cli/` (`setup`, `new`, `doctor`,
  `materialize`, `update-badges`, `release-*`; `promote` lives in `features/promotions/`). New files
  go in the matching area.
- `docs/library/` — the framework repo's own project library: a fixed audit finding is a `findings` record there (`library-records.js new findings … --held-by …`); open findings are lines of the index issue (`issuekit finding`).
- `ui/lib/` — shared JSDoc typedefs + helpers.
- `ui/app/` — the React pages (hub, `index.html`; project, `project.html`): React with Vite, `.jsx` with JSDoc types. `src/` holds `pages/` (one folder per
  page), `features/` (one per area), `components/` (shared pieces), `core/` (store, connection, tokens, and the reducer, state, format, markdown, dom and agents helpers shared by the views).
  The project server serves the built project page at `/`; there is no other page.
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
  (`npm run check:plugin-paths` refuses any other).
- Layer borders: `ui/app` imports only `ui/app` + `ui/lib`, `ui/server` only `ui/server` + `ui/lib`, `ui/lib` only itself, and no source imports a test file; the one table (`LAYERS`, with the shrink-only `BORDER_DEBT`) is in `ui/server/cli/lint-layer-borders.js`, and eslint holds it (`xenomoon/layer-borders`). Inside `ui/server`, no source file of `core` imports from `features` (`INNER_BORDERS` in the same file; the `core` test files that still do are on `BORDER_DEBT`): a feature offers its functions in its `feature.js`, typed in `ui/server/core/feature-port.js`, and `ui/server/start/install-features.js` hands them over.
- Never put project-specific files in the framework; it points at an external project, reads it in
  place, and the project stays pure.
