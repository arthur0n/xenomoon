# Token-audit loop — how it works

The token loop tracks **$/token spend only**, in its **own domain**. It is kept **separate** from the
framework-quality loop (`.claude/framework-audits/`): that loop is code + conventions and runs free —
token concerns never merge into it. Loops link by **reference only**. If a token audit surfaces a
framework-quality issue, that is a **manual hand-off** to the human, never an auto-route.

## The closed loop

```
/token-audit       Measure → File     (find offenders, record numbers, add a finding line per opportunity)
/token-audit-fix   Fix → Verify (Δ)   (apply the deterministic replacement, prove before/after, write the fix record)
                   → Adapt            (moved:false is honest — revert/rethink on no-move)
```

## Where each thing lives

| what                                    | where                                                                                                                          | who writes it                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| numbers of every run + covered sessions | `history.json` — **PERMANENT** append-only (`records[]`, `covered[]`); never pruned                                            | `token-history.js` only                        |
| trend table + opportunity outcomes      | `history.md`, `history.html` — GENERATED views of `history.json`                                                               | `token-history.js render`                      |
| an open opportunity                     | one line of the framework repo's index issue of open findings (`id · verdict · sentence`)                                      | `issuekit finding add \| list \| done` only    |
| a landed fix                            | a `findings` record in `docs/library/findings/` that names what holds it (`--held-by`); `index.md` there is the generated list | `library-records.js new`; `finding done` needs |

## The measurement CLI — `ui/server/cli/token-history.js` (`npm run token-history`)

Numbers are captured **deterministically by the script**, never as an LLM prose guess.

```bash
node ui/server/cli/token-history.js uncovered [--project <name|dir>] [--json]   # logs not covered: real | stub | in progress
node ui/server/cli/token-history.js append --sessions a,b --offender "…" --opp id:55000 --note "…"   # also marks a,b audited
node ui/server/cli/token-history.js cover --project <name|dir> (--sessions a,b | --before YYYY-MM-DD) --note "…"   # skipped on purpose
node ui/server/cli/token-history.js snapshot --sessions a,b   # print metrics, write nothing (fix-arm BEFORE/AFTER)
node ui/server/cli/token-history.js snapshot --global         # the longitudinal trend line
node ui/server/cli/token-history.js land --opp id --moved true|false|pending [--delta-tok N] [--delta-cost N] [--result "…"]
node ui/server/cli/token-history.js pending [--json]          # opportunities awaiting confirmation
node ui/server/cli/token-history.js recost --date YYYY-MM-DD --sessions a,b --project <name|dir>   # recompute one record's cost
```

`append`, `snapshot`, `cover`, `uncovered` and `recost` read the session logs of the install's
projects. `--project <name|dir>` picks one: a name from the `projects` map of `.xenomoon.json` (a name
wins over a path of the same spelling), or else a project directory. Without the flag, an install with
one project uses it; an install with several asks for `--project <name>` (`uncovered` lists them all).

`covered[]` holds `{project, tag, how, note}`: `project` is a short hash of the project's folder name,
`how` is `audited` (`append`) or `skipped` (`cover`). A stub is never stored: `uncovered` prints it as a
stub each run, from the file as it is then.

A session's cost is the **last** `total_cost_usd` of its log (the field is cumulative). A run record
carries `costMethod: "last"`; an older record without it is shown as "inflated (summed)", and no dollar
difference is shown between rows of different methods.

**Never edit `history.json` / `history.md` by hand — go through the CLI.** It is self-contained
(its own NDJSON parser; no import of the framework's `usage.js`) so the token loop can evolve its
metrics without touching framework code — leave the small parse duplication alone.

## Reading the trend

Each run covers **different** sessions, so raw `covered.cost` is not comparable run-to-run. The
trend lives in the **normalized** columns (`hitRate`, `$/turn`) and the **`global` snapshot** — the
longitudinal line that should improve as fixes land. An opportunity's `moved` + `deltaTok`/`deltaCost`
answers the only question that matters: _did the change actually reduce spend?_

Not a CI gate — this is a record, not a check. It is intentionally out of `npm run validate` so it
can never block or distract framework work.
