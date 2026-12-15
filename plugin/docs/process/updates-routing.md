# Updates routing — FRAMEWORK vs DOMAIN vs PROJECT

Every finding, fix, or learning answers ONE question before it lands anywhere:

> **Is this a spine defect, a missing domain capability, or a project fact?**

Each scope has exactly ONE landing path. Routing a finding down the wrong path is how
learnings die in side files and spine hacks leak into domains — when unsure, ask the human.

What each level is, and where the three are going: `plugin/docs/process/direction.md`.

## The three paths

**FRAMEWORK** — a defect or gap in the spine itself: a hook, the orchestrator machinery,
the server, a CORE skill/agent, a gate.
→ A finding that is not fixed on the spot lands as a line of the framework repo's index issue
of open findings. A defect a session fixes lands as a pull request on the
framework repo: `issuekit framework-fix start <issue> [<slug>]` takes the number of the
framework issue and opens the branch `fix/<issue>[-<slug>]` in the install, and
`issuekit framework-fix submit --files <paths> -m "<message>" --title "<title>" --body "<body>"`
commits the named files (paths relative to the install root), pushes the branch and opens
the PR with the `spine` label; the PR cites the issue (`(#N)` in the title, `Refs #N` in the
body). When a fix is already open, the command names its branch and PR: add to that fix or
wait. The PR merges through `issuekit pr merge <PR#>`: it follows How far of the framework
issue and needs a Codex pull-request review of the head commit
(`mcp__ui__codex` with `kind: "pr-review"`, `issue`, `cwd`). Any other merge is refused. The
fix reaches every install via update (`git pull upstream`). The install that made the fix stays on the fix branch until the
PR is merged; then `git switch main` and `xenomoon update` bring it back. **Never a commit on `main` of the install** — an install with bound
projects refuses it. **Never via promotions** — promoting a spine fix into a domain pack
hides it from every other domain.

**DOMAIN** — a missing or wrong capability of the active domain: a technique worth a
skill, a verdict/finding worth a library record, an agent-prompt gap in the pack.
→ A skill is drafted project-local (`.claude/skills/<name>/`), filed on the **promotions board**,
and — on human approval — is moved into the install's `plugin/skills/`. It does not reach the pack in
`domains/<name>/plugin/` or the framework repo. A library record that is a **lesson** (kind
`findings` or `decisions`, true for another client of the same stack) is filed with
`mcp__ui__promote` kind `library`; on the owner's approval and "Promote now" the server opens a
pull request on the framework repo that adds it to the pack's library. The project keeps its copy
until the merged lesson arrives with an update. Details: `plugin/docs/process/promotion.md`.
A newly promoted capability loads on the **next session** (the plugin roster is read at
session start — that session restart is cheap and by design; only a domain/project switch
needs a server restart).

**PROJECT** — a fact or rule of THIS project only: business rules, data-model facts,
naming conventions, "we don't use X".
→ Lands in the project's library (`docs/library/` or `.claude/library/`, written with
`mcp__ui__library`; `project-library`) or `.claude/skills/`.
**Never leaves the project** — not promotable, not PR-able; the contamination gate is
the backstop, the human gate the guarantee.

## Decision table

| Symptom                                                      | Scope            | Landing path                                                | Who gates       |
| ------------------------------------------------------------ | ---------------- | ----------------------------------------------------------- | --------------- |
| A hook/gate misfired, orchestrator routed wrong, server bug  | FRAMEWORK        | `issuekit framework-fix` → PR on the framework repo         | framework owner |
| "Agents keep re-solving X in every webapp project"           | DOMAIN           | draft → promotions board → domain pack                      | board approval  |
| A hard-won verdict/footgun worth remembering across projects | DOMAIN (library) | `mcp__ui__promote` library → pull request on the pack       | owner approval  |
| "In this project, column X is unused / flow Y is intended"   | PROJECT          | a `business-rules` record, `mcp__ui__library`               | owner's yes     |
| An efficiency find that's really a missing domain tool       | DOMAIN           | draft → promotions board → domain pack                      | board approval  |
| An efficiency find in the spine's own machinery              | FRAMEWORK        | an index-issue line, or `issuekit framework-fix` when fixed | framework owner |

## Fork users

Your fork's domain packs grow the same way — approvals land in YOUR checkout. Update by
pulling upstream; contribute generic learnings back as PRs (see `CONTRIBUTING.md`). On a
pull conflict inside `domains/**`: your local version wins; keep upstream's copy aside
(e.g. `<name>.upstream/`) and merge by hand. Give promoted capabilities descriptive slugs
to keep collisions rare.
