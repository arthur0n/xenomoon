<p align="center">
  <img src="assets/xm-logo-brown.png" alt="XenoMoon" width="380" />
</p>

# Xenomoon

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Status: experimental](https://img.shields.io/badge/Status-experimental-orange.svg)
![Skills: 34](https://img.shields.io/badge/Skills-34-b08d57)
![Agents: 10](https://img.shields.io/badge/Agents-10-b08d57)
![Domains: coghatch · expoapp · framework · webapp](https://img.shields.io/badge/Domains-coghatch_·_expoapp_·_framework_·_webapp-b08d57)

> **Early, but real.** Names and APIs still move; everything described below runs today.

## What this is

Xenomoon gives **one developer a full AI team**. An orchestrator and specialized subagents drive a deliberate, human-gated flow of twelve steps (Screening, Triage, Direction, Contract, Design, Plan, Build, Review, Fix, Commit, Publish, Proof) through a web UI, so you don't live in the terminal.

It is built on the Claude Code SDK and it is **domain-neutral**: you install it beside a project, pick a domain pack, and it runs that flow for whatever you're building — and it **learns that project** as it goes.

## How it's put together

- **This repo is the trunk.** It is never bound to a project directly.
- **To work on the framework through the hub,** clone this repo into the workspace's `projects/` folder and add the clone with `npm run install-project -- <clone> --domain=framework`. An issue runs the whole flow there, like in any other project.
- **One framework copy holds many projects, of several domains.** The `projects` map in its gitignored `.xenomoon.json` lists each one (name → folder, port, domain). The quick-start command names a new copy `framework`. The folder layout still to come is in `plugin/docs/process/direction.md`.
- **A project's domain is the `domain` of its entry.** Nothing is copied from a pack into `plugin/`.
- **A session loads two plugins, both read in place:** the framework's `plugin/` and the project's `domains/<name>/plugin/`. The routing is `ui/orchestrator-spine.md` plus `domains/<name>/orchestrator.md`.
- **Your project stays pure.** The framework reads it in place; project-side state is confined to `<project>/.xenomoon/` plus project-owned capabilities in `<project>/.claude/`.

```
xenomoon/                      ← the framework copy (clone; your projects are added to it)
├── plugin/                    ← the framework's plugin: loaded into EVERY session
│   ├── skills/  agents/  hooks/                 (capabilities, safety gates)
│   └── docs/process/          (direction.md · updates-routing.md · repo-boundary.md · promotion.md · project-github.md)
├── domains/<name>/            ← domain packs (webapp, expoapp, framework)
│   ├── domain.json  orchestrator.md
│   └── plugin/                ← the pack's capabilities: loaded, in place, into the sessions of its projects
├── ui/                        ← the server + web app that runs sessions
└── docs/  scripts/            ← repo meta
```

Your project stays a separate repo and hosts none of this — see `plugin/docs/process/repo-boundary.md`. How learnings route between framework, domain, and project: `plugin/docs/process/updates-routing.md`. Where the three levels are going: `plugin/docs/process/direction.md`.

## Quick start — from a machine with NOTHING

Step 0 is a workspace folder, and your project beside it or inside it. Everything else is one
command, run inside the workspace:

```bash
mkdir -p workspace && cd workspace          # the folder where the install will live
npx github:arthur0n/xenomoon ../myapp --domain=webapp    # ../myapp must already exist
```

If one copy is registered on this machine, the project is added to it, whatever its domain
(no clone). If none is, it creates ONE copy named `framework` in the folder you ran the
command from (`workspace/framework`). If several are registered, it stops and lists them; name one
with `--install=<copy>`, for any domain (`ui/server/cli/bootstrap-target.js:53-56,138-151`). Then it asks: port → Hermes/Codex/Kimi. If your project already uses Claude, it offers
the onboarding interview. It also links the `xenomoon` CLI.

Add a project from inside the copy, of the same domain or of another:

```bash
cd framework
npm run install-project -- ../shop [--domain=webapp] [--name=shop] [--port=3118]
```

A project that works as its own GitHub account takes `--github-user=<login> --github-commit-email=<email>`, and optionally `--github-issues-repo=<owner/repo>` and `--no-agent-push`. See `plugin/docs/process/project-github.md`.

Every run adds and prepares the project (ignore lines, a `CLAUDE.md` when it has none, library
stubs, branch model, its own port, its own `.xenomoon/settings.json`) and writes its `domain` into
its entry. A project of a second domain is accepted. Without `--domain`, a later project takes the
one domain the existing projects share; when they share none, the command stops and asks for
`--domain`.

Start, stop and watch every project from the hub, run in the install:

```bash
npm run hub              # http://127.0.0.1:3110 (XENOMOON_HUB_PORT); serves the hub page there
```

`npm run hub` builds `ui/app/` (the hub page and the project page) when it is missing or its inputs changed. A failed build stops the hub with the error.
A project server serves the built project page from `ui/app/dist/` at `/`. The build starts once the server listens; `/` answers 503 while the build runs, and after a failed build only when no earlier built page exists; else the last built page is served. `/app` and `/app/` redirect to `/`.
The page lists every project with its state: needs you, working, idle, off. Other states show as they are: held, unbound, unknown, and "on, update this install" for a project whose install is not updated.
Projects that need you come first, with the text of what they wait for.
The list follows `GET /api/hub/stream`; there is no reload.
Each project has start and stop. A project that is on shows its own address, `http://127.0.0.1:<port>/`, as text. Next to the address is an Open button. It asks the browser for the tab with the name of that project and port. A tab the hub opened before has that name: it is not reloaded, and the hub asks the browser to bring it to the front. When the browser finds none, a new tab opens at the address and shows a new session of the project.
The hub page shows no project page inside itself and talks only to the hub.
`xenomoon hub` prints what the hub page shows, in text: the groups, each project with its state and address, and what it waits for.
Adding a project stays a command: `npm run install-project -- <dir>`.
While the hub runs on a Mac, the Mac shows a notification with the project's name and its question when a project starts to wait for you. When more than 20 are waiting to be shown at once, the oldest of them are dropped.
Start the hub with `XENOMOON_HUB_NOTIFY=0` to turn the notifications off.
While the hub runs on a Mac, it checks the Mac once a week with `claude doctor`, `claude -p /skill-doctor` and `claude -p /doctor`, in an empty temp folder; they change nothing (`/doctor` gets reading tools only and may read only `CLAUDE.md`, skills, agents, commands and plugins in `~/.claude`; it uses your Claude plan, at most 2 USD a run). The hub page shows the last check's date and how many points are new, with a link to the full report. A Mac message comes only for new points of `claude doctor` and `/skill-doctor` (a new settings warning, a skill that costs context and was never used) or for a failed check; a point is not told again once its message was shown. What `/doctor` finds is only in the report: it is not counted and sends no message. The state and the report stay in `~/.xenomoon/mac-check`. A failed try is tried again after 6 hours; after a second one the check counts as failed and waits a week. Start the hub with `XENOMOON_HUB_MAC_CHECK=0` to turn the check off.
The hub keeps one connection to the status stream of every running project. Its routes:

- `GET /api/hub/status` — the rows (every project with its state).
- `GET /api/hub/stream` — the same rows as server-sent events: one at connect, one on each change.
- `GET /api/hub/ping` — answers `{ "hub": true, "pid": … }`; a starting hub uses it to see that a hub already runs on the port.
- `GET /api/hub/mac-check` — the last Mac check's report as plain text, or 404 when there is none.
- `GET /` and the page's files — the built page from `ui/app/dist/`.
- `POST /api/hub/rows/<id>/start` and `/stop` — start or stop one project.

Every GET route (the page too) and the start and stop routes need the hub's own Host, and an Origin that is absent or the hub's own; otherwise 403.
A method other than GET or POST is answered 405.
A row carries `watch: "no-stream"` when the project's status stream route answers 404, which is the case for an install that is not updated yet.

The `xenomoon` CLI:

```bash
xenomoon doctor          # health check of one project
xenomoon update          # pull the latest framework; migrates a copy installed the old way once
xenomoon promote         # apply approved promotions
xenomoon list            # every project of every install on this machine, with its folder and port
xenomoon idle            # before an install: every project that is on goes idle; exit 0 = safe to install
xenomoon continue        # after an install: continue those projects once they are on again
```

**`doctor` acts on ONE project:** the one whose folder you are in, or the one you name with
`--project=<name>`. When the command cannot tell, it stops and lists the project names instead of
guessing — silently driving the wrong project is the one outcome worth failing over. Projects are
started and stopped from the hub, not one by one. Inside the install folder, name the project the
same way: `npm run doctor -- --project=<name>` or `npm run doctor -- <project folder>`; plain
`npm run doctor` with no project checks nothing and lists the project names.

Already have the framework checked out? Same flow, minus step zero:

```bash
npm ci
npm run install-project -- <PATH> --domain=webapp   # add a project of that domain
npm run hub                                         # start, stop and watch the projects
```

Optional: with the `rtk` (Rust Token Killer) token-saving proxy on PATH, the framework detects
it per session and routes agent shell commands through it automatically. Everything works
identically without it; `doctor` reports it as a soft check.

## What works today

- **A domain-neutral spine.** Everything domain-specific — project marker, orchestrator prompt, capabilities, build and verify commands — is read from the project's domain pack, `domains/<name>/domain.json`. No hardcoded product.
- **Deterministic per-project install**, including into existing projects, never scaffolding over your code. The binding is a committed lock, read literally; a conflicting override is **refused**, not silently applied.
- **Two shipped packs.** **`webapp`**: React + Node, running the issue-driven flow in [plugin/docs/flow/README.md](plugin/docs/flow/README.md): each step has its agent and one checklist, and only the Proof step delivers an issue (an issue closed on GitHub before its Contract leaves the board as an early close, not a delivery). **`expoapp`**: React Native / Expo, both platforms, with simulator and emulator lanes for the Proof step plus local-run and ship skills.
- **A CLI that refuses to guess.** Every verb resolves the project from your location (or `--project=<name>`), says which one it picked, and stops when that is ambiguous.
- **Safety gates that don't depend on an agent remembering.** Anything with consequences — pushing to the deploy branch, merging, changing dependencies, creating branches, spending money on a metered API, pushing with migrations unapplied, running Codex from the shell — is **policy** in the project's `.xenomoon/settings.json`, and it defaults to asking you; `allow` (the literal string) is the per-project opt-in an **autonomous** run needs, since an unattended prompt is refused. Push is also a LANE: only the Publish step publishes (the orchestrator calls the `publish` tool and the code does the work; never the author), and your **branch model** draws the line — a routine work-branch push runs free, the deploy-reaching one is the gate. The flow's own actions (dispatching a roster agent, a Codex run, a Hermes run) ask nothing. A consequential card offers only "Allow once" and "Deny"; "Always" appears only where the server remembers the answer. Two layers read those same rules, so the answer is the same either way: the web UI's permission gate, and a hook covering terminal sessions and subagents, which never load that gate. Separately, the orchestrator cannot edit your working tree at all — it dispatches agents. The tree belongs to you and the pipeline.
- **An install that runs projects takes no commits on `main`.** Its git hooks refuse a commit on `main` and a push of `main`. **A project never changes the framework.** A hook refuses any change to framework code from a project session, on any branch; the session files an issue with the File card and its issue waits for the owner. The framework is changed only from its own repo; from the owner's own terminal, `issuekit framework-fix start <issue> [<slug>]` and `issuekit framework-fix submit …` still open a pull request on an install (they refuse an agent). `doctor` and the hub start report an install whose git hooks are not active.
- **External workers, used not competed with.** Optional **Hermes** (researcher/critic) and **Codex** (reviewer) integrations (Hermes runs on one hub profile shared by every project) are switched on by you at setup; that is your decision about their cost, so a call asks nothing. A paid command of the project itself still raises an approval card.
- **Self-improvement loops, all human-gated.** Sessions end in a debrief; learnings become project-local capabilities; a promotions flow moves the good ones upward — you approve every step. The forge audits itself the same way, recording findings in a ledger you apply.

## What's not here yet

More domain packs beyond `webapp` / `expoapp`, OpenClaw/Hermes adapters, a package marketplace, and per-project knowledge isolation. We're targeting the open [agentskills.io](https://agentskills.io) `SKILL.md` / `SOUL.md` standard so a package authored once can run on Claude Code today and other runtimes later. The direction is written down in [docs/VISION.md](docs/VISION.md).

## License

[MIT](LICENSE).
