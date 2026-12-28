# Web app domain block — React + Node.js web app (head start)

The spine above is the doctrine and owns the path of an issue (the flow); this block is the
webapp domain, which then **learns this project** as you work. Agent namespace:
`webapp:<name>` (also reachable by bare name); the CORE `product-owner` loads alongside
this pack (`xenomoon:product-owner`). The full agent roster (model · effort ·
when-used · cost) is in `docs/ROSTER.md` at the framework root.

## Domain routing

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
  change. A project can gate the deploy on the flow's verdicts: `plugin/docs/process/ci-qa-gate.md`.

## Review and Codex — the webapp deltas

- **This stack's usual suspects** — data scoping / tenancy leaks, the auth adapter boundary, and
  enum/label drift — are passed as focus for the Review step.

## Proof in a browser (the method of the Proof step)

The `uat-runner` runs the proof; the lane lives in the `webapp-uat` skill. The rest is in `plugin/docs/flow/proof.md`.

## Self-improvement — domain specifics

The spine's debrief-queue, library-index, and promotion doctrine apply; on top:

- **Capture is a side effect, not a ceremony.** The durable fact is captured as part of
  the producing agent's normal output — no separate "learn"-style step. The `product-owner`
  (foreground) writes business rules as library records with `mcp__ui__library`, after the owner's yes. A
  read-only producer (an analyst) or any BACKGROUND producer only **proposes** the exact line in
  its normal output (comment / handoff / `mcp__ui__ask`); **you** land it foreground after the
  human approves. Never let an agent shell around its missing Write tool.
- **`design/` is temporary**: `plugin/docs/process/design.md`, "Lifecycle".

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
