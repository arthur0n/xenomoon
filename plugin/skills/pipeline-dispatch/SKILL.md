---
name: pipeline-dispatch
agents: [orchestrator]
domain: universal
description: How to dispatch a step of the flow (plugin/docs/flow/) — resolve the repo, pick the agent and method skill for the step, write the brief, run the review (Codex, or the Claude reviewer when Codex is off) through its tool, and report one line per step. Load before the first dispatch of a step.
---

# Dispatching a step of the flow

The checklist owns the method of a step; this skill owns the dispatch: which repo, which agent,
what goes in the brief, what comes back.

## 1. Resolve the repo, once

Take it from the project's `CLAUDE.md` (the repo, and which `gh` account to use if the project pins
one). **A `gh` 404 on the repo stops the step** — say so rather than guessing an account, because
guessing writes verdicts to a repo nobody is watching.

## 2. Who runs each step

Checklists are under `plugin/docs/flow/`.

| step      | `subagent_type`                                        | checklist      | method skill                         |
| --------- | ------------------------------------------------------ | -------------- | ------------------------------------ |
| Screening | `junior-analyst`                                       | `screening.md` | `triage-method`                      |
| Triage    | `junior-analyst`                                       | `triage.md`    | `triage-method`                      |
| Direction | `product-owner` (foreground)                           | `direction.md` | `grill`                              |
| Contract  | you                                                    | `contract.md`  | —                                    |
| Design    | `senior-analyst` (foreground)                          | `design.md`    | `solution-method`                    |
| Plan      | `senior-analyst`                                       | `plan.md`      | `solution-method`                    |
| Build     | `developer`, then `tester` for the checks              | `build.md`     | `implement-method`, then `qa-method` |
| Review    | the review tool `mcp__ui__codex` (Codex or Claude, §4) | `review.md`    | — / `adversarial-review`             |
| Fix       | `developer`, then the same reviewer                    | `fix.md`       | `implement-method`                   |
| Commit    | you                                                    | `commit.md`    | `commit-method`                      |
| Publish   | you (`mcp__ui__publish`); terminal: `senior-analyst`   | `publish.md`   | terminal only: `push-method`         |
| Proof     | `uat-runner`                                           | `proof.md`     | the pack's UAT lane                  |

You dispatch the Design step's `senior-analyst` in the foreground: it writes the design, gets the
owner's approval (Stop 1) and ends. Then you run the attack on the design (below), show Stop 2 and move the issue on.
Triage runs on every issue before Direction. Before the first question the `product-owner` lists its
numbered questions and the facts each rests on; you dispatch the `junior-analyst` to check them
into the Triage record's `factCheck` field and let the two talk, at most 2 rounds.
In Publish you call `mcp__ui__publish`; only when it answers with review findings (P0/P1) do you dispatch a
foreground `senior-analyst` to judge them. In a terminal session (no hub) the `senior-analyst` with `push-method` pushes.

One builder per worktree. Different issues build in parallel, each in its own worktree.
Several issues in one request: see "Several issues at once" in `plugin/docs/flow/README.md`; the
tool gives guidance and refuses nothing. A `MORE WORK:` line on a board answer (op `flow` or `next` at Direction or Design) is handled as that section says: check the open issues, show the form only when one can start. You make an issue update from current `main` and re-run its checks before it takes the Commit/Publish turn.
Slices the Design marks `together`: you start one `developer` for them and say in the brief that it
may start one helper for each of the other marked slices. The builder names each helper's files and runs the checks
once at the end. The mark is the Design's suggestion, not an order.
The builder reports its Agent call refused → you start the other developers yourself, each with a
file scope stated separate in its brief. Slices not marked together are built in the Plan's order.
Triage is read-only.

## 3. The brief

It names the checklist path, the method skill, the issue and the repo, and nothing the checklist
already says:

> _"Design for #42 in owner/repo — follow `plugin/docs/flow/design.md`, run the `solution-method` skill."_

A Build brief also names the worktree path that `issuekit worktree <N>` printed for the issue.

A Direction or Design brief quotes the owner's earlier answers on the issue, from chat and cards.

A re-check after a fix says so: _"Re-check after fix round 2 on #42 — read only the fix and its
callers; the earlier verdict does not count, run again."_

## 4. Codex, or the Claude reviewer

**Only through the `mcp__ui__codex` tool**, never your own Bash: the full review stays out of your
context and a receipt comes back. With Codex on, Codex reviews; with Codex off, the same tool runs
the Claude reviewer for each kind the flow uses below (same inputs, same receipt, a `reviewer:` line naming the
model), and its review counts the same for every gate. Review and Fix go through the tool whichever
reviewer is on. Below, "Codex" names whichever reviewer ran. A tool missing in an install is a setup problem to report. In a
git worktree pass `cwd`, or the review judges the main checkout (the receipt's `tree:` line says
which was reviewed).

**Which kind** (verified in `ui/server/mcp-tools/codex-tool.js`):

- **Review** → `kind:"audit"`, with the fixed numbered list of attacks from `review.md` (plus the
  domain's usual suspects) as `focus`, and `issue`: the issue number (the prompt then lists the
  other slices of its epic, `review.md`). It is the only kind that enumerates every finding.
- **The re-check after a fix** → `kind:"audit"` with `only`: the open findings, the fix and the
  callers of what it changed. `only` is a restrictive scope: nothing outside it is read or reported.
- **The attack on the design** → you run it after the owner approved the design, with
  `kind:"adversarial-review"`, `issue`: the number of the issue (the tool reads the approved
  Design from the board; without `issue` the call is a code review), and `businessRules`: the
  contract's `Business rules:` line or the project's documentation. The reply lists the finding ids per side: start the `senior-analyst`
  (tech) and the `product-owner` (business) at the same time, then show the owner the kept
  findings (`design.md`).
- `kind:"review"` ignores `focus`: not used by the flow.

**Receipts.** One that opens `PARTIAL —` is not a verdict yet: dispatch `xenomoon:handoff-summarizer`
on the named path and map from its answer, never read the file yourself. One that opens
`DEGRADED —` is not evidence: report the exit code and stderr, map nothing, post nothing.

**Mapping.** Codex says `approve` / `needs-attention`; the lane says `pass` / `changes`. Dispatch
`senior-analyst` with the receipt ("write this Codex receipt as the review record, do not review"):
it runs `issuekit record <N> --kind review` with the findings as short `path:line — hole` lines,
the `verified` sha, and the `content` fingerprint only on `pass` (a `changes` record with `content`
is refused), passes the full Codex result with `--evidence-file`, and sets the label. Never the reviewer's own word, which the gate cannot read.

## 5. Report

One line per step: the step, the result, what goes next. **A deviation from the Design is the
headline**, before files and checks: it is the one part nobody reviewed. **A label that failed to
apply is reported**, never swallowed.

## 6. Literal structure

Write tracker prose in the project's language (English when it states none). Code reads these as
written, so they are never translated: the headings and markers the record tool writes
(`## 🔎 REVIEW — pass|changes`, `## 🧪 QA — PASS`, `review-verified:`, `qa-verified:` and the others), the evidence headings
`## 🔎 CODEX REVIEW` / `## 🔎 INTERNAL REVIEW`, and every `qa:*` / `review:*` / `uat:*` label.
