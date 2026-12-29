# Token-audit loop — how it works

The token loop tracks **$/token spend only**, in its **own domain**. It is kept **separate** from the
framework-quality loop (`.claude/framework-audits/`): that loop is code + conventions and runs free —
token concerns never merge into it. Loops link by **reference only**. If a token audit surfaces a
framework-quality issue, that is a **manual hand-off** to the human, never an auto-route.

## The closed loop

```
/token-audit       Measure → File     (session-cost.js on every hub project, a finding line per row over the threshold)
/token-audit-fix   Fix → Verify (Δ)   (apply it, run session-cost.js again with --compare, write the fix record)
                   → Adapt            (moved:false is honest — revert/rethink on no-move)
```

## Where each thing lives

| what                               | where                                                                                                                          | who writes it                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| numbers of every run               | `history.json` — **PERMANENT** append-only (`records[]`); never pruned                                                         | `token-history.js` only                        |
| sessions already measured          | `costSessions` per label in `.claude/framework-audits/harvest.local.json` (git-ignored)                                        | `/token-audit`                                 |
| the measure before a fix           | `<id>.before.local.json` here (git-ignored)                                                                                    | `/token-audit-fix`                             |
| trend table + opportunity outcomes | `history.md`, `history.html` — GENERATED views of `history.json`                                                               | `token-history.js render`                      |
| an open opportunity                | one line of the framework repo's index issue of open findings (`id · verdict · sentence`)                                      | `issuekit finding add \| list \| done` only    |
| a landed fix                       | a `findings` record in `docs/library/findings/` that names what holds it (`--held-by`); `index.md` there is the generated list | `library-records.js new`; `finding done` needs |

## The measure — `ui/server/cli/session-cost.js` (`npm run session-cost`)

It prints where the tokens of the sessions went, by label only; its first comment lists the flags. The
same command before and after a fix, with `--json` and then `--compare`, is the proof.

## The history — `ui/server/cli/token-history.js` (`npm run token-history`)

```bash
node ui/server/cli/token-history.js append --sessions a,b --offender "…" --opp id:55000 --note "…"
node ui/server/cli/token-history.js snapshot --sessions a,b   # print metrics, write nothing
node ui/server/cli/token-history.js snapshot --global         # the longitudinal trend line
node ui/server/cli/token-history.js land --opp id --moved true|false|pending [--delta-tok N] [--delta-cost N] [--result "…"]
node ui/server/cli/token-history.js pending [--json]          # opportunities awaiting confirmation
node ui/server/cli/token-history.js recost --date YYYY-MM-DD --sessions a,b --project <name|dir>   # recompute one record's cost
```

`append`, `snapshot` and `recost` read the session logs of one project. `--project <name|dir>` picks it:
a name from the `projects` map of this checkout's `.xenomoon.json` (a name wins over a path of the same
spelling), or else a project directory, which works from any checkout. Without the flag, an install with
one project uses it; an install with several asks for `--project <name>`.

`covered[]` is frozen: the 123 sessions covered before `costSessions`, kept as written.

`total_cost_usd` is a counter of the SDK session that goes on in the next log when the session is resumed.
A session's cost is what it **rose** in that log, and its tokens count the sub-agents too
(`ui/lib/session-usage.js` holds the rule). A run record carries `costMethod: "rise"` and
`method: "all-agents"`. Older records keep their numbers and say how they were made: `costMethod: "last"`
is the last value of the log, none is every value summed ("inflated (summed)"), and `method: "main-only"`
leaves the sub-agents out. No difference is shown between rows of different methods.

**`history.json` and `history.md` are written by the CLI.**

## Reading the trend

Each run covers **different** sessions, so raw `covered.cost` is not comparable run-to-run. The
trend lives in the **normalized** columns (`hitRate`, `$/turn`) and the **`global` snapshot** — the
longitudinal line that should improve as fixes land. An opportunity's `moved` + `deltaTok`/`deltaCost`
answers the only question that matters: _did the change actually reduce spend?_

Not a CI gate — this is a record, not a check. It is intentionally out of `npm run validate` so it
can never block or distract framework work.
