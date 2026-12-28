# Xenomoon — orientation for AI agents

Audience: an AI agent starting a session on this repo (or a clone of it). Read this ONCE
per session instead of re-researching the codebase. It is deliberately "timeless": it
records identity, goals, layout directions, and invariants — not per-file detail. If a
specific path here is missing, the direction still holds; verify with a quick `ls`, don't
re-derive the whole map.

## What this is

Xenomoon is a framework built on the Claude Code SDK. Its goal: give **one human
developer a full AI team** working on a software project — orchestrator + specialized
subagents (Opus/Sonnet) driving a deliberate, human-gated flow
of twelve steps (Screening, Triage, Direction, Contract, Design, Plan, Build, Review, Fix, Commit, Publish, Proof) through a web UI, **without the
human living in the terminal**. The flow, its states and its checklists are in
`plugin/docs/flow/README.md`.

Our brand is **XenomoonForge**: bronze/lunar identity, ringed-planet emblem, Moon-Gold
palette. History: `docs/HISTORY.md`.

## Direction — read this before changing the install model

Three levels: the **framework** (one copy per machine is the target; older per-domain copies can
still be registered, and then the install stops and asks for `--install=<copy>`,
`ui/server/cli/bootstrap-target.js:147-153`), the **domain** (a
kind of product: it changes how the framework works for that product and holds the lessons true
for anyone building it) and the **project** (one client's work; its lessons never leave it). A
lesson moves up one level only when it is no longer about the client and the owner approved it.

The section below describes **today**: one framework copy serves projects of several domains. The
target is the folder layout of one copy per machine. `plugin/docs/process/direction.md` lists Today
and Target apart, and the rule for a thing that stands in the way: report it and propose one issue,
never work around it.

## Core model — trunk, clones, domains, two plugins

- **This repo is the trunk.** It is never bound to a project directly.
- **A project that is the framework itself** is a clone of this repo placed in the workspace's
  `projects/` folder and added with `npm run install-project -- <clone> --domain=framework`
  (`domains/framework/`). An issue runs the whole flow there, like in any other
  project. The name guards add no blocked name for it
  (`isFrameworkProject`, `ui/server/features/promotions/contamination.js`), and the installer
  accepts `.claude/CLAUDE.md` as its rules file (`seedClaudeMd`, `ui/server/cli/prepare-project.js`).
  The pack has no plugin folder: its sessions load the framework's `plugin/` alone.
- **One framework copy holds many projects, of several domains** (the quick-start command names a
  new copy `framework`). A copy is a full framework checkout: its gitignored
  `.xenomoon.json` carries the `projects` map (name → dir, port, domain) and the worker config. Each
  project is added with `npm run install-project -- <dir> --domain=<name>` and started from the hub (`npm run hub`), one page that lists every project with its state, starts and stops each one, and shows the address of each project that is on, with an Open button that reuses the browser tab named after the project.
- **A project's domain is the `domain` key of its entry** (`domains/webapp|expoapp`). Nothing is
  copied from a pack into `plugin/`, and no descriptor is baked.
- **A session loads two plugins, both read in place:** the framework's `plugin/` and
  `domains/<name>/plugin/` of the project's domain (namespaced `xenomoon:<name>`). Routing is
  `ui/orchestrator-spine.md` plus `domains/<name>/orchestrator.md`.
- **CORE owns the FLOW; a pack ships SKILLS.** The flow is what the framework IS
  (see the goal above), so it cannot be an optional pack feature: trunk `plugin/` ships the
  whole flow roster (`junior-analyst`, `senior-analyst`, `product-owner`, `developer`, `tester`,
  `uat-runner`) and the skills that hold each step's method — there are NO shipped
  command files: routing lives in the spine, a step's method in its agent's skill, and
  the dispatch layer in orchestrator skills, so each fact has exactly one home. Plus the
  cross-cutting agents
  (researcher, debrief, handoff-summarizer), the shared method skills
  (`code-investigation`, `library-first`, `intent-guardrails`, the `*-method` skills), the
  meta skills (`caveman-forge`, `tasks-mcp`, `agent-report`,
  `autonomous-main-goal`) and the safety hooks. **A domain pack adds only what is genuinely
  domain-specific — skills** (expoapp: simulator/emulator lanes; webapp: browser lanes) —
  plus its `orchestrator.md` routing. One role, one definition,
  every domain. Promoting an agent into CORE is a defined process:
  `plugin/docs/process/promote-agent-to-core.md`.
- **A bound install takes no commits on `main`.** Its git hooks refuse them.
- **A project never changes the framework.** A hook refuses any change to framework code from
  a project session, on any branch (`ui/lib/framework-code.js`; the pass card reads it too).
  The session files an issue with the File card; the blocked issue waits for the owner.
  The framework is changed only from its own repo, or by the owner with `issuekit framework-fix`.
- **The bound project stays pure.** The framework reads it in place. Project-side state
  is confined to `<project>/.xenomoon/` (task board `tasks.json`, `promotions.json`,
  `autonomous.json`, handoffs) and project-owned capabilities in `<project>/.claude/`
  that the learning loop authors for that project.

## Stable layout — directions, not inventory

- `plugin/` — the framework's capability tree (see above). `plugin/docs/` ships with the
  plugin and may be referenced by capabilities/runtime. The framework ships no command
  files, the installer does not install any, and `check:install-paths` refuses a pack that
  ships one.
  **In an installed copy this tree also holds what the install writes:** the per-machine
  `hooks/*.generated` paths and the learning scaffolds. The install declares exactly which paths
  it wrote in a generated `plugin/.gitignore` (`ui/server/core/install-output.js`). So
  `git status` stays clean and no `git add` can publish one machine's install as framework
  content. Do not hand-edit that manifest; re-running the install regenerates it.
- `domains/<name>/` — the domain packs, read in place by the sessions of their projects.
- `ui/server/` — Node server + CLI, by area: `core/` (+`core/http/`; `session.js` loads
  the framework plugin and the project's domain plugin, `config.js` reads the project's domain
  from its entry in `.xenomoon.json` through `project-domain.js`),
  `integrations/{hermes,codex,kimi,acp,fresh-agent}/` (external LLM workers and agent
  transports), `features/{tasks,promotions,transcripts,skills,autonomous,hub,library,pulse}/`,
  `mcp-tools/` (in-process `makeXTool` SDK tools),
  `cli/` (`setup`, `new`, `doctor`, `materialize`, `install-capabilities`, `issuekit`, release
  scripts). Plugin folder paths are built only in `core/plugin-dirs.js`.
- `ui/app/` — the React pages built by Vite into `ui/app/dist/`: the hub page (`index.html`) and
  the project page (`project.html`, served by each project server at `/`). `src/` holds
  `pages/`, `features/`, `components/` and `core/` (store, connection, reducer, state).
  `ui/lib/` — shared JSDoc typedefs.
- `docs/` and `.claude/` — **forge-local only** (never referenced from `plugin/` or
  `ui/server`). `docs/` holds VISION, ORCHESTRATOR, DOWNSTREAM, HISTORY;
  `docs/ROSTER.md` the agent roster doctrine.
- These top-level directions are stable; don't expect them to move.

## Session model (how work flows in an install)

- The **orchestrator runs the flow itself** — Contract and Commit are its own steps; it
  dispatches an agent for every other step and never tells the human to run a command; it never implements.
  Discovery belongs to the owning agent (no pre-dispatch scouting). Answer length
  matches the question.
- **Project facts live project-side**, in the project library: records in `docs/library/`
  (client may see them) and `.claude/library/` (internal), indexed by the project's `CLAUDE.md`
  (index-only doctrine — CLAUDE.md points, never dumps). Read the index, follow pointers;
  project rules override framework defaults.
- **Two libraries.** Test: true for another client using the same product → the domain library
  (`domains/<name>/plugin/library/`, client-agnostic, no project agent writes there); else the
  project library. Records are written only through the `mcp__ui__library` tool and found with
  its `search` action. A lesson (a `findings` or `decisions` record) reaches the domain library when
  the owner approves it on the promotions board: the server opens a pull request on the framework
  repo, and the project keeps its copy until the merged lesson arrives with an update. `plugin/library/` is the framework's own documentation.
- Routing doctrine (webapp pack): vague brief → the design path first; bug → issue-tracker
  search first (issuekit; never re-try `DO-NOT-RETRY` attempts); research → Hermes
  worker first when enabled; every defect enters the flow at Screening.
- Persistent task board via `mcp__ui__tasks` → `<project>/.xenomoon/tasks.json`.
- **Pulse** (`ui/server/features/pulse/`) — the ambient landing sweep, and the answer to a
  structural gap: the session loop is _request-shaped_, so work that finished but never LANDED
  (unpushed branches, idle PRs, issues waiting on a human) stays invisible until the human finds
  it. One timer per server process runs deterministic read-only checks and injects a
  `[pulse · beat N]` turn **only for state that CHANGED** — unchanged findings are suppressed, so
  it informs without nagging. Off by default, armed from the header LED, sleeps after ~1h of flat
  beats and re-arms on the next human message.
  **It is not Autonomous Mode, and the distinction is the point:** Autonomous is goal-driven,
  self-dispatching, and escalates permissions (`session.autonomousActive` auto-allows every tool).
  Pulse has no goal, writes no code, dispatches nothing, never touches that flag, and stands down
  while Autonomous runs. New checks are human-approved — the Hive can propose one
  (`mcp__ui__pulse op:"propose_check"`), never add one at runtime, which is what stops it drifting
  into a second Autonomous.
- External workers when configured in `.xenomoon.json`: **Hermes** (researcher/critic
  roles) and **Codex** (reviewer); they are used as workers, not competed with.

## Self-improvement loops

The framework is designed to learn — per project and about itself.

Shipped (in `plugin/`, run in installs):

- **learn / debrief commands + researcher agent** — turn session outcomes
  into project-local capabilities (`p-*` agents, skills, project library records) and queue
  material for promotion.
- **promotions** (`ui/server/features/promotions/`, `<project>/.xenomoon/promotions.json`)
  — human-gated flow that promotes project-learned capabilities upward.
- **handoff-summarizer** — compacts a session for the next agent.

Forge-local (in `.claude/commands/`, run on the trunk by the human, never shipped):

- **/framework-audit → /framework-audit-fix** — score agents/skills/orchestrator across
  quality dimensions into a ledger; apply agreed fixes by finding-id.
- **/framework-feedback** — distil THIS conversation into ledger findings.
- **/harvest-sessions** — mine every hub project's `.xenomoon/logs/session-*.ndjson` + recorded human NOs for
  recurring friction; append findings to the ledger.
- **/token-audit → /token-audit-fix** — find agent/LLM turns that could be
  deterministic; apply and record the token delta.
  All loops are **human-gated**: they record findings; the human applies.

## Invariants (do not violate)

1. Plain JS + JSDoc only — no `.ts`. `npm run validate` (tsc checkJs + eslint
   zero-warnings + prettier format check + every `check:*` script that `validate:run` in
   `package.json` lists, then the tests and the onboarding check) must pass before commit.
2. Prefix shell commands with `rtk` (hook-enforced).
3. Publish only `git push origin main` (`origin` is `arthur0n/xenomoon`).
4. Bronze identity everywhere; no alien-green palette or emblem.
5. No project-specific files in the framework; no framework files scattered in the
   project beyond `.xenomoon/` + project-owned `.claude/`.
6. Roster discipline: an agent is specialized, or generic + skills — not both.
7. `docs/` + `.claude/` never referenced from shipped code; `plugin/docs/` is the
   shippable doc home.
8. New server/client files go in the matching existing area; don't invent top-level dirs.

## Orient fast (instead of re-researching)

1. Read this file. 2. `git log --oneline -15` for recent direction. 3. If the question
   is architectural: `graphify query "<question>"` when `graphify-out/` exists, else
   `docs/VISION.md`. 4. For roster/capability questions:
   `docs/ROSTER.md`, `plugin/docs/process/`. 5. In an install: the project's `CLAUDE.md`
   index + the project library (`docs/library/`, `.claude/library/`). Only after these, fall back to reading source.

Live reference install (example, may age): a `framework` copy holding the projects added to it,
of one or several domains.
