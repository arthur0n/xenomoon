# Install reference

The README has the short start. This file has the details of the install, the `xenomoon` CLI and the safety rules. Updating an install that already runs is in [DEPLOY.md](DEPLOY.md). The hub is in [HUB.md](HUB.md).

## The first command

Step 0 is a workspace folder, and your project beside it or inside it. Everything else is one
command, run inside the workspace:

```bash
mkdir -p workspace && cd workspace          # the folder where the install will live
npx github:arthur0n/xenomoon install ../myapp --domain=webapp    # ../myapp must already exist
```

If one copy is registered on this machine, the project is added to it, whatever its domain
(no clone). If none is, it creates ONE copy named `framework` in the folder you ran the
command from (`workspace/framework`). If several are registered, it stops and lists them; name one
with `--install=<copy>`, for any domain (`ui/server/cli/bootstrap-target.js:53-56,138-151`). Then it asks: port → Hermes/Codex/Kimi. If your project already uses Claude, it offers
the onboarding interview. It also links the `xenomoon` CLI.

## Adding a project

Add a project from inside the copy, of the same domain or of another:

```bash
cd framework
npm run install-project -- ../shop [--domain=webapp] [--name=shop] [--port=3118]
```

A project that works as its own GitHub account takes `--github-user=<login> --github-commit-email=<email>`, and optionally `--github-issues-repo=<owner/repo>` and `--no-agent-push`. See [plugin/docs/process/project-github.md](../plugin/docs/process/project-github.md).

Every run adds and prepares the project (ignore lines, a `CLAUDE.md` when it has none, library
stubs, branch model, its own port, its own `.xenomoon/settings.json`) and writes its `domain` into
its entry. A project of a second domain is accepted. Without `--domain`, a later project takes the
one domain the existing projects share; when they share none, the command stops and asks for
`--domain`.

Already have the framework checked out? Same flow, minus step zero:

```bash
npm ci
npm run install-project -- <PATH> --domain=webapp   # add a project of that domain
npm run hub                                         # start, stop and watch the projects
```

## Working on the framework through the hub

Clone this repo into the workspace's `projects/` folder and add the clone with `npm run install-project -- <clone> --domain=framework`. An issue runs the whole flow there, like in any other project. The framework repo itself is the trunk and is never bound to a project directly.

## The `xenomoon` CLI

```bash
xenomoon doctor          # health check of one project
xenomoon update          # pull the latest framework; migrates a copy installed the old way once
xenomoon promote         # apply approved promotions
xenomoon list            # every project of every install on this machine, with its folder and port
xenomoon idle            # before an install: every project that is on goes idle; exit 0 = safe to install
xenomoon continue        # after an install: continue those projects once they are on again
xenomoon hub             # print what the hub page shows, in text
```

**`doctor` acts on ONE project:** the one whose folder you are in, or the one you name with
`--project=<name>`. When the command cannot tell, it stops and lists the project names instead of
guessing — silently driving the wrong project is the one outcome worth failing over. Projects are
started and stopped from the hub, not one by one. Inside the install folder, name the project the
same way: `npm run doctor -- --project=<name>` or `npm run doctor -- <project folder>`; plain
`npm run doctor` with no project checks nothing and lists the project names.

Each `doctor` line says only what it looked at. Marks: `✓` ok, `✗` hard fail, `—` warning,
`?` could not check (with the reason; it never fails the check).
Add `--read-only` (`xenomoon doctor --read-only`) for the same lines with nothing written:
no project file, framework folder, install list, login or helper setting.
A check that would write is not run, and its line says so.

## The per-project install

Deterministic per-project install, including into existing projects, never scaffolding over your code. The binding is a committed lock, read literally; a conflicting override is **refused**, not silently applied.

## A CLI that refuses to guess

Every verb resolves the project from your location (or `--project=<name>`), says which one it picked, and stops when that is ambiguous.

## External workers

Used, not competed with. Optional **Hermes** (researcher/critic) and **Codex** (reviewer) integrations (Hermes runs on one hub profile shared by every project) are switched on by you at setup; that is your decision about their cost, so a call asks nothing. A paid command of the project itself still raises an approval card.

## Self-improvement loops

All human-gated. Sessions end in a debrief; learnings become project-local capabilities; a promotions flow moves the good ones upward — you approve every step. The forge audits itself the same way, recording findings in a ledger you apply.

## The `rtk` proxy

Optional: with the `rtk` (Rust Token Killer) token-saving proxy on PATH, the framework detects
it per session and routes agent shell commands through it automatically. Everything works
identically without it; `doctor` reports it as a soft check.

## Safety gates

Anything with consequences — pushing to the deploy branch, merging, changing dependencies, creating branches, spending money on a metered API, pushing with migrations unapplied, running Codex from the shell — is **policy** in the project's `.xenomoon/settings.json`, and it defaults to asking you; `allow` (the literal string) is the per-project opt-in an **autonomous** run needs, since an unattended prompt is refused. Push is also a LANE: only the Publish step publishes (the orchestrator calls the `publish` tool and the code does the work; never the author), and your **branch model** draws the line — a routine work-branch push runs free, the deploy-reaching one is the gate. The flow's own actions (dispatching a roster agent, a Codex run, a Hermes run) ask nothing. A consequential card offers only "Allow once" and "Deny"; "Always" appears only where the server remembers the answer. Two layers read those same rules, so the answer is the same either way: the web UI's permission gate, and a hook covering terminal sessions and subagents, which never load that gate. Separately, the orchestrator cannot edit your working tree at all — it dispatches agents. The tree belongs to you and the pipeline.

## An install takes no commits on `main`

An install that runs projects takes no commits on `main`. Its git hooks refuse a commit on `main` and a push of `main`. **A project never changes the framework.** A hook refuses any change to framework code from a project session, on any branch; the session files an issue with the File card and its issue waits for the owner. The framework is changed only from its own repo; from the owner's own terminal, `issuekit framework-fix start <issue> [<slug>]` and `issuekit framework-fix submit …` still open a pull request on an install (they refuse an agent). `doctor` and the hub start report an install whose git hooks are not active.

## How a copy holds many projects

One framework copy holds many projects, of several domains. The `projects` map in its gitignored `.xenomoon.json` lists each one (name → folder, port, domain). The quick-start command names a new copy `framework`. The folder layout still to come is in [plugin/docs/process/direction.md](../plugin/docs/process/direction.md).
A project's domain is the `domain` of its entry. Nothing is copied from a pack into `plugin/`.
A session loads two plugins, both read in place: the framework's `plugin/` and the project's `domains/<name>/plugin/`. The routing is `ui/orchestrator-spine.md` plus `domains/<name>/orchestrator.md`.
Your project stays pure. The framework reads it in place; project-side state is confined to `<project>/.xenomoon/` plus project-owned capabilities in `<project>/.claude/`.
