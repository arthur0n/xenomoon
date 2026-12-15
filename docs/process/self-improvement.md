# Self-improvement — the forge-local command loop

> **Two parts of this loop are not in this repo:** the `framework-nobrainer-fixer` agent and the
> `/apply-nobrainers` skill. The other commands (`/framework-audit`, `/framework-feedback`,
> `/framework-audit-fix`, `/harvest-sessions`, `/token-audit`) and `issuekit finding` run here. Where this doc names the two, read it as the intended
> design, not a present capability.

The **agent** self-improvement loop (`debrief`, the `researcher` closing the
friction→root-cause→skill-update loop) is the one `README.md` sells to users. This doc maps the other
half: the **command** loop the framework maintainer runs _on the framework itself_ — a set of
forge-local slash-commands + one agent, all coordinating through **one index issue of open findings**
and **one library of fixed findings**.

Everything here is **forge-local (not shipped)**: the commands live in `.claude/commands/`, the
`framework-nobrainer-fixer` agent in `.claude/agents/`, the audit notes in `.claude/framework-audits/`
(`/apply-nobrainers` is a maintainer skill that drives that agent). None of it materializes into a
project — it audits the plugin spine, not the project.

## The loop

```
              APPEND findings                        APPLY findings
   ┌───────────────────────────────┐        ┌──────────────────────────────┐
   │ /framework-audit   (cold scan)│        │ /apply-nobrainers  (bucket 3) │
   │ /framework-feedback (this chat)│  ───▶  │   → framework-nobrainer-fixer │
   │ /harvest-sessions  (logs)     │ INDEX  │ /framework-audit-fix (by id)  │
   └───────────────────────────────┘ ISSUE  └──────────────────────────────┘
                                    (human gate: pick ids)
```

Never auto-applies. Every command either **adds** proposed findings or **closes** applied ones;
the human picks which ids get fixed. Report → pick ids → fix.

## Shared state — the index issue and the library

An open finding is one line of the framework repo's index issue (`id · verdict · sentence`), written
only by `issuekit finding add | list | done`. A fixed finding is a record in `docs/library/findings/`
written with `library-records.js new findings … --held-by …`; `docs/library/findings/index.md` is the
generated list of what was fixed. Tool usage + rules:
[`.claude/framework-audits/README.md`](../../.claude/framework-audits/README.md).

Each finding carries a `verdict` (`fix-now` = bucket 3/4 · `later` = bucket 5). Every fix names what
holds it: a `structure`, a `check: <name>`, or `text: <reason>`; `finding done` refuses a record
without it. Applied findings leave the index issue; the record is the fix record.

## Commands

| Command / agent             | Kind    | Role   | Finding interaction                                                                                                                        |
| --------------------------- | ------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/framework-audit`          | command | append | Cold scan of agents/skills/orchestrator/commands across 10 dimensions (D1–D10); records findings, proposes fixes, critiques itself.        |
| `/framework-feedback`       | command | append | Distils **this conversation** into one/few findings.                                                                                       |
| `/apply-nobrainers`         | skill   | apply  | Applies bucket-3 no-brainers one-by-one via the Sonnet `framework-nobrainer-fixer` agent; verifies + prunes each; stages one human commit. |
| `framework-nobrainer-fixer` | agent   | apply  | Applies exactly ONE bucket-3 finding by id; refuses anything needing judgement (escalates to `/framework-audit-fix`).                      |
| `/framework-audit-fix`      | command | apply  | Applies the exact ids the human passes (any bucket judged `fix-now`), verifies the gate green, writes the record, closes the line.         |

All are **manual, human-run**. `append` commands never apply; `apply` commands never invent findings.

## Token audit — a parallel loop

`/token-audit` runs the same report-only shape on **separate** data
(`.claude/token-audits/history.json`, written by `token-history.js`): it scans the 2 newest uncovered
session logs for agent/LLM turns that could be made deterministic, records the run, and adds a finding
line per opportunity; a landed fix is a `findings` record too. Same discipline (report +
propose, human decides), different target (token cost, not framework quality).

## See also

- [`.claude/framework-audits/README.md`](../../.claude/framework-audits/README.md) — the `issuekit finding` verbs, the fix record, who writes what.
- [`self-improvement-cross-check.md`](../self-improvement-cross-check.md) — how this loop maps to the 5-pillar self-improving-system framework (where forge is already more mature, where the real gaps are).
- [`promotion.md`](./promotion.md) — the game-local → plugin promotion flow (the _other_ human-gated write path into the framework).
