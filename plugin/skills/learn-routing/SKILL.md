---
name: learn-routing
agents: [orchestrator]
domain: universal
description: Turn finished work into durable learnings — a cost gate that refuses to run without new signal, classification into FRAMEWORK / DOMAIN / PROJECT, one landing path per scope, and the lesson flow that carries a domain lesson to the framework repo. Load after work lands or when asked to distil learnings.
---

# Learning, routed by scope

Real work just finished — an issue closed, a PRD delivered, a run went badly. Some of it is worth
keeping and most of it is not. This is how to tell, and where each kind lands.

**Foreground only.** Drafts are written under the project's `.claude/`, deliberately outside the
background write grant, and every write is human-approved as it happens. Sub-agents never write
drafts: they emit draft CONTENT in their reports, and you materialise it.

## 1. The cost gate — no LLM pass without new signal

Read `.xenomoon/learn-state.json` in the project (`{ lastRun, seenIssues: [], seenRejects: n }`,
created on first run). Proceed **only** if at least one of these appeared since the last run:

- a newly CLOSED issue (`gh issue list --state closed`, compared against `seenIssues`)
- a new entry in `.xenomoon/debrief-queue.md`
- a new REJECTED promotion in `.xenomoon/promotions.json`
- an explicit target in the request — a number or a PRD slug always runs

**Nothing new → say "nothing to learn since `<lastRun>`" and stop.** This gate exists because the
distillation itself is expensive and produces nothing from no input; without it, "learn" becomes a
habit that burns a model pass to write "no learnings" every time. Update the state file at the end
of a run, human-gated like every other write.

## 2. Distil

For each new item read the durable record — the Design (`issuekit show <N> --piece design`), the Plan (`--piece plan`), and the QA / REVIEW comments of the issue thread, the
PRD's applied recommendations and scope-outs, the divergence entry — and ask one question: **what
here would bite the NEXT project too?**

**The bar is: it RECURS, or it BIT US.** A one-off judgement call is not a learning. Aim for 0–3
candidates per run. **Zero is a fine answer** and the most common correct one.

## 3. Classify — every candidate is exactly one scope

| scope         | what it is                                                                            | lands as                                        |
| ------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **DOMAIN**    | a repeatable technique, or a hard-won verdict/footgun any project in this domain hits | a skill promoted for review, or a domain record |
| **PROJECT**   | a fact or rule of THIS project — a business rule, a data-model intent                 | a record in the project's own library           |
| **FRAMEWORK** | the spine itself failed — a hook, the orchestrator, a gate                            | a finding for the framework owner               |

## 4. Land it

**DOMAIN skill** (a repeatable technique) → write `<project>/.claude/skills/<name>/SKILL.md`
following the `write-a-skill` method (trigger-rich description, steps, verification), then file it:
`mcp__ui__promote` `{ kind: "skills", name: "<name>", reason: "<one line>" }`.

**DOMAIN library record** (a lesson: a finding or decision that would be true for another client
of the same stack) → write it as a project library record (`mcp__ui__library`, kind `findings` or
`decisions`), agnostic, then file it: `mcp__ui__promote` `{ kind: "library", name: "<kind>/<slug>",
reason: "<one line>" }`. The owner approves on the promotions board and clicks "Promote now"; the
server then opens a pull request on the framework repo with the framework owner's GitHub account,
without an agent. No project agent writes into a domain library. A business rule is never a lesson.
Refused, no force: a name already in the pack, a record that links to other project records, a
text with a project name, a copied business-rule line or "our project" wording. The project keeps
its copy until the merged lesson arrives with an update; at the next project start the copy is
removed by itself. A promoted lesson is public: the framework repo is public.

**PROJECT convention** → a record in the project's library, written with `mcp__ui__library`
(`project-library` says which kind, which audience and when). A business rule waits for the
owner's yes. Never promoted, never PR'd. Use this arm only for a fact that surfaced OUTSIDE any
agent's normal flow — normally capture is a side effect of the producing agent's own output.

**FRAMEWORK finding** → append it to the framework's own feedback flow where one exists — the
`/framework-feedback` mechanism lives in the FORGE checkout, not in an installed project, so from a
bound project the landing path is your report, stated plainly enough for the framework owner to act
on: what failed, which hook or gate or spine rule, and what it cost. Never promoted. A framework
failure recorded only as a passing remark is a failure that repeats.

**Privacy floor, hard:** before ANY promote, the draft must survive the contamination scan, which
the promote step runs deterministically (per-project denylist plus business-rule lines). So write
drafts agnostically from the start — no project names, no verbatim business rules, no absolute
paths. **State the technique, not the incident.**

## Report

One line per candidate: `scope · kind · name — landed where`, or `blocked: <signal>`, or
`skipped: one-off`. Plus the state-file update. Say that the promotions board is where the human
approves the DOMAIN drafts — the drafts are not the decision.
