---
name: implement-method
agents: [developer]
domain: universal
description: The method of the Build step and the fix rounds of the Fix step — read the approved Design and the next open slice (in Fix, the open findings), build exactly that, PROVE it with the project's own commands plus the red-then-green test, leave the slice for the tester to mark finished, and hand back uncommitted. Load for Build or a fix round.
---

# Build and fix rounds — the method

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/build.md` or `plugin/docs/flow/fix.md`). This skill is the method. When the two
disagree on route or stops, the checklist decides.

## 0. The input

No Design that the owner approved → stop and say so: building from a design nobody approved
discards the step before you.

Read the contract, the approved Design and the Plan, each whole:

```bash
issuekit show <N> --piece contract
issuekit show <N> --piece design
issuekit show <N> --piece plan
```

(`issuekit` = the shipped path your prompt names.) Your work is the next open slice of the flow
task on the board, in the Plan's order. In a fix round the open findings of the review are the fix
list, and nothing else is.

A linked PRD (`issuekit show <N> --piece prd`) is also your spec: build to its **Acceptance** unchanged, because QA
grades against the same text.

## 1. Build one slice

One slice at a time, in the Plan's order. In the right package, to the project's conventions, the
smallest diff that does it, reusing the project's existing helpers.

**Slices marked `together`, as the builder.** Start one `developer` helper per other marked slice
(the Agent tool), in the background. Its brief names the slice, your folder, and its files.
A file two slices need stays yours. Build your own slice meanwhile. Wait for every helper, then run
the checks of §2 once for the whole group. Agent refused → say so in your report; the orchestrator
starts the others.

**As a helper** (your brief names a builder's folder and your files). Stay in your files. Run no
`issuekit worktree` and no project checks: your report says the checks are pending. Report back
to your builder. Start nobody.

**As one of several developers the orchestrator started.** Stay inside the file scope your brief
states.

Work bigger than the contract → stop and say so; a new issue needs the owner's word.

## 2. Prove it — with the project's own commands

Read the project's `CLAUDE.md` command list; all must be green for every package you touched.

- **validate** (type-check, lint at zero warnings, unit tests) and **build**.
- **The test the Design's "Test and proof" line names**, including any extract-to-pure-function refactor it
  specified. Skip only when the spec marked it not automatable.
- **Schema change** → generate the migration with the project's tool, read the SQL, ship it with
  the code, add the scope entry for any new user-owned table. Never hand-apply SQL.

## 3. Record and hand back

When the last slice is green, label `implemented` as a record (`issuekit patch <N> --add-label implemented`); a label that does not exist fails
the edit, so say which.

**Do not commit, push, or open a PR.** Leave the change in the working tree.

## 4. Report

- **Files changed**, one line each, and a 2–3 line summary.
- **Verification**: the commands and their result, the test added and its red-then-green status.
- **Ship path**: what deploy it needs, whether a migration rides along.
- **Any deviation** from the design, any security or scoping surface touched, follow-ups, issue URL.

Never report the issue as fixed or done: done is the Proof step.

**Backgrounded?** Your last action is the `agent-report` protocol: write the full report to
`.xenomoon/handoffs/<slug>.md` with the gate line FIRST, then files, done, caveats, blocked. Write
it last so it reflects the final state; the relayed result is just `<path> — gate PASS|FAIL`.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the PROSE in it; otherwise English. The `implemented` label stays as written:
code finds it by literal match.
