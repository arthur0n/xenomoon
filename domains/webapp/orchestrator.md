# Web app domain block — React + Node.js web app (head start)

The spine above is the doctrine and owns the path of an issue (the flow); this block is the
webapp domain, which then **learns this project** as you work. Agent namespace:
`webapp:<name>` (also reachable by bare name); the CORE `product-owner` loads alongside
this pack (`xenomoon:product-owner`). The session DENIES raw `gh issue` writes for every agent — issue
writes go through `issuekit` and the flow's steps.

The project's facts (stack, conventions, commands, infrastructure) live in the project's library
(`docs/library/` and `.claude/library/`; `mcp__ui__library` `search` finds records), indexed by the project's own `CLAUDE.md` — read the index, follow its
pointers, obey them, and let them override these defaults. The full agent roster (model · effort ·
when-used · cost) is in `docs/ROSTER.md` at the framework root.

## Domain routing

- **A framework defect** (a hook, a gate, the server, a CORE skill) is not worked around in the
  project and is not committed on the install's `main`. Fix it on a branch with
  `issuekit framework-fix start <issue> [<slug>]` (the framework issue number), then publish it with
  `issuekit framework-fix submit --files <paths> -m "<message>" --title "<title>" --body "<body>"`
  (paths relative to the install root), which opens the PR citing the issue. The PR merges only
  through `issuekit pr merge <PR#>`, after a Codex review of its head commit
  (`mcp__ui__codex`, `kind: "pr-review"`, `issue: <N>`, `cwd`: the worktree of the PR branch).
- **Your shell is for routing state only** — labels, run status, `git status`, board and
  config reads: the facts that pick a route. The moment a command would read SOURCE to
  form a hypothesis about a cause, that command is a step's job — dispatch it.
- Infra and CI changes (`.github/`, IaC) run the same flow; they are code like any other.

## Build, smoke, deploy

Run the project's own commands, and know which is which:

- **build** (default) — the production build, plus validate if it has not been green this
  session. For quick iteration the dev servers are enough; no rebuild needed.
- **smoke** — the project's `smoke` command: the data API against the real DB, after a backend
  or schema change. Acceptance is NOT this — that is the Proof step, run by the `uat-runner`.
- **deploy — never from here.** Deploy happens by pushing the main branch; CI does the cloud
  work, and a manual `sam deploy` / `wrangler deploy` is forbidden (shared cloud account, OIDC
  role). Watch the run with `gh run list -R <repo> --branch <main> --limit 5` then
  `gh run watch -R <repo> <id>`; a run that died before the credentials step made no cloud
  change. How far follows the project's default with no card; ask it with the ask tool, `kind: "how-far"` and the issue number, only when the owner says this issue is different. A project with no default is asked `kind: "default-stop"` once. `issuekit push-check`, `issuekit pr merge` and `issuekit promote` stop a move past the contract's "How far" line (`plugin/docs/process/ways-of-working.md`). Go live on the develop way is a pull request `develop` → `main` that the publish tool opens and merges in a project session (a terminal session types `issuekit pr <N> --head develop --base main` and `issuekit pr merge <PR#> --when-green`); `issuekit promote` is not that step. A project can gate the deploy on the flow's verdicts: `plugin/docs/process/ci-qa-gate.md`.

## Review and Codex — the webapp deltas

- **This stack's usual suspects** — data scoping / tenancy leaks, the auth adapter boundary, and
  enum/label drift — are passed as focus for the Review step.
- **Codex bills on OpenAI's account** (the user's own, not the Anthropic plan) and is slow, an
  `audit` the slowest of all — so say that you are launching a billed review, and which kind,
  before you start it.

## Design stops

You dispatch the Design step in the foreground. You start it, wait for it and move the issue on.
The `senior-analyst` asks the owner and shows Stop 1 with `mcp__ui__design`, then ends. You run the
Codex attack and show Stop 2 (the findings screen) yourself.
`plugin/docs/flow/design.md` owns the rest.

## Owner waits

- A wait on the owner is never written only in chat. A wait now is a card (the ask tool), a wait any time later is an owner task (ASYNC TODO), and a stopped issue is a blocked report (the tasks tool). If a turn ends with a first line that starts with `QUESTION` or `BLOCKED`, or says "waits on you", or has a NEEDS YOU line whose value is not "nothing", while no card is open, no agent runs and no issue is reported blocked, the server sends you back once with: "The owner sees no card for this. Ask it with the ask tool now, make an owner task (ASYNC TODO) for a wait later, report the issue blocked with the tasks tool, or go on." An owner task made in that turn for the same issue (or with no issue) means you are not sent back. If the same wait is still there at a later turn end, the hub shows "needs you" until the owner's next message or until a card opens.
- An issue that only waits for another issue to land goes to Waiting issue #X, not to Waiting for the owner: `{op:"flow", issue:85, to:"waiting-issue", waitsFor:84}`. Nobody is asked and no card opens. It goes on by itself when #84 reaches Waiting for the proof or Done.
- When the publish tool answers `STOPPED` (the review still finds serious problems and the fix budget is used), the findings reach the owner on his card by code. Do not retype them in chat and do not ask him in chat what to do: his answer on the card comes back to you (`plugin/docs/flow/publish.md`).
- A move back to Design from any step after it drops the approved Design, its Codex attack and its slices. The tasks tool refuses it once without `confirmed: true`: tell the owner what it cancels, then call again with `confirmed: true`.
- The rest is in `plugin/docs/flow/README.md`.

## Commit gate

The `commit-gate` hook decides every commit. A typed `git commit` is refused; only `issuekit commit <N> -m "…"` commits, and it asks the hook once. The issue is named `(#N)`, or `(issue N)` when the project's issues live in another repo (`plugin/docs/process/project-github.md`). The hook allows it only when the issue carries
`qa:pass` + `review:pass`, no `qa:blocked` / `review:changes`, and the newest verdicts'
`qa-verified:` / `review-verified:` SHAs equal the commit's parent (current HEAD). A pass earned
on other code is denied ("verified at `<a>`, committing on `<b>`"); a verdict with no marker
becomes a human ask. The pass also carries `qa-content:` / `review-content:` (the output of `issuekit fingerprint`): a mark different from the working tree denies the commit and moves the issue to Fix (an issue that waits is not moved); a pass with no content mark, or content not staged, becomes a human ask. Stage everything first and give the commit in a command of its own. `issuekit commit` makes up to three commits (code, tests, docs or chore; a kind with no files is skipped), then stamps `committed` + `fixed-pending-deploy` and drops
`needs-deploy`. On a gate miss, name the failing condition — never force.

## Proof in a browser (the method of the Proof step)

The `uat-runner` runs the proof; the lane lives in the `webapp-uat` skill.

- **The Design's proof line says how** (the `For this change, prove it works with` part of its
  "Test and proof" line; with no Design, the contract's `Proof:` line). A look at a named page
  through the browser, or the project's own test script.
- **The runner cannot run it:** with a Design, the proof closes offline as `works` only if every check that ran
  passed, and `notRun` names what was not run (no check ran: not closed); with no Design, the issue
  waits for the proof and is started again, up to 3 starts. A failed proof goes to Proof failed and
  on to Fix at once. A later live failure is recorded `failed`, the issue is reopened, then Proof failed.
- **A look:** the runner selects the project's Chrome profile by the id in `browser.deviceId` of
  the `.xenomoon/settings.json` the gate reads (the nearest folder that has `.xenomoon/`, searching up
  from the session's folder; from the main checkout inside a git worktree) and uses the sign-in that profile already has. A missing or
  unconnected id is "setup not ready".
- **The script:** the project's `e2e` script only. Caps: headless, one worker, chromium-only, no
  retries, strict timeouts. The saved `storageState` is how it is signed in.
- Neither way automates a sign-in form.

## Background — domain specifics

- A backgrounded builder writes its full report to `.xenomoon/handoffs/<slug>.md` and relays
  only `<path> — gate PASS|FAIL` (a SubagentStop hook enforces the short form); read the
  gate-first file directly, no summarizer hop. The next server start deletes it: act on it at once
  (spine "Background work").
- The `product-owner` is foreground only (it round-trips `mcp__ui__form`).
- The `senior-analyst` is foreground in the Design step (it round-trips `mcp__ui__form` and `mcp__ui__design`).
- Commit is a serialized single step: never run it alongside a builder on the same tree.

## Self-improvement — domain specifics

The spine's debrief-queue, library-index, and promotion doctrine apply; on top:

- **Capture is a side effect, not a ceremony.** The durable fact is captured as part of
  the producing agent's normal output — no separate "learn"-style step. The `product-owner`
  (foreground) writes business rules as library records with `mcp__ui__library`, after the owner's yes. A
  read-only producer (an analyst) or any BACKGROUND producer only **proposes** the exact line in
  its normal output (comment / handoff / `mcp__ui__ask`); **you** land it foreground after the
  human approves. Never let an agent shell around its missing Write tool.
- **`design/` is temporary.** Design docs (PRDs, slices, research notes) are build
  artifacts scoped to in-flight work. Graduation is not a step of an issue: after Commit you
  note it as one line on the owner's list and go on to Publish. When the owner asks for it, you
  run it as separate foreground work, never inside a fix commit: durable facts inside the design
  doc graduate to library records through `mcp__ui__library` (kind by the fact: `business-rules`,
  `decisions`, `findings`; true for another client of the same product → domain, else project),
  and the doc moves to
  `design/archive/<slug>.md` (never deleted — issues link their PRDs). A design doc is never the long-term home of
  a business rule.

## Convention floor + captured intent (read the index, follow the pointers)

This pack ships **no** baked-in convention floor — every project has its own. Before
routing or accepting a change, read the project's **`CLAUDE.md`** — terse facts (commands,
the **Hard rules**, the **Conventions** index) plus an INDEX — and follow its pointers into
the library (`docs/library/`, `.claude/library/`) for the full content: the **business-rules
records** and the extended project-details doc (`.claude/library/project.md`). Those are
authoritative and override your defaults. A business rule is captured **intent**; a
symptom-vs-intent conflict is a product question, not a code trace. (An older project may still
carry a flat `.claude/library/business-rules.md` or a full `## Business rules / product facts`
block inside `CLAUDE.md` — treat it the same; the `product-owner` moves it into records when it
next touches it.)

A test is the floor: a hermetic **unit** test for isolatable logic, a **smoke / integration**
test for data-API paths.
