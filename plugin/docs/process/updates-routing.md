# Updates routing — FRAMEWORK vs DOMAIN vs PROJECT

Every finding, fix, or learning answers ONE question before it lands anywhere:

> **Is this a spine defect, a missing domain capability, or a project fact?**

Each scope has exactly ONE landing path. Routing a finding down the wrong path is how
learnings die in side files and spine hacks leak into domains — when unsure, ask the human.

What each level is, and where the three are going: `plugin/docs/process/direction.md`.

## The three paths

**FRAMEWORK** — a defect or gap in the spine itself: a hook, the orchestrator machinery,
the server, a CORE skill/agent, a gate.
→ A project never changes the framework. A hook refuses any change to framework code from a
project session, on any branch, and the pass card refuses it too.
A project session files an issue with the File card (`mcp__ui__pass` with no command).
The blocked project issue then waits for the owner, naming the framework issue.
The framework is changed only from its own repo (the framework project, or the owner's terminal).
The fix reaches every install via update (`git pull upstream`).
**Never a commit on `main` of the install**: an install with bound projects refuses it.
**Never via promotions**: promoting a spine fix into a domain pack hides it from every other domain.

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

| Symptom                                                      | Scope            | Landing path                                          | Who gates       |
| ------------------------------------------------------------ | ---------------- | ----------------------------------------------------- | --------------- |
| A hook/gate misfired, orchestrator routed wrong, server bug  | FRAMEWORK        | the File card → an issue on the framework repo        | framework owner |
| "Agents keep re-solving X in every webapp project"           | DOMAIN           | draft → promotions board → domain pack                | board approval  |
| A hard-won verdict/footgun worth remembering across projects | DOMAIN (library) | `mcp__ui__promote` library → pull request on the pack | owner approval  |
| "In this project, column X is unused / flow Y is intended"   | PROJECT          | a `business-rules` record, `mcp__ui__library`         | owner's yes     |
| An efficiency find that's really a missing domain tool       | DOMAIN           | draft → promotions board → domain pack                | board approval  |
| An efficiency find in the spine's own machinery              | FRAMEWORK        | an index-issue line, or the File card                 | framework owner |

## Fork users

Your fork's domain packs grow the same way — approvals land in YOUR checkout. Update by
pulling upstream; contribute generic learnings back as PRs (see `CONTRIBUTING.md`). On a
pull conflict inside `domains/**`: your local version wins; keep upstream's copy aside
(e.g. `<name>.upstream/`) and merge by hand. Give promoted capabilities descriptive slugs
to keep collisions rare.
