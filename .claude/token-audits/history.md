<!-- GENERATED from history.json by `npm run token-history` — DO NOT EDIT; edit via the CLI. -->

# Token history — spend trend

> PERMANENT append-only time-series, never pruned. Each run covers different sessions, so raw covered cost is NOT the trend — the comparable signals are the NORMALIZED columns (hitRate, $/turn) and the **global** snapshot line.

## Trend (newest first)

| date | #sess | covered $ | tok | hit% | $/sess | $/turn | global $ | global tok | global hit% |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-12-15 | 1 | 22.6094 | 19104k main only | 99 | 22.6094 | 0.595 | 4014.15 inflated (summed) | 65606k main only | 97 |
| 2026-12-15 | 1 | 20.5622 | 12079k main only | 99 | 20.5622 | 1.4687 | 5565.0622 inflated (summed) | 118521k main only | 97 |
| 2026-09-01 | 4 | 1057.7787 inflated (summed) | 32361k main only | 97 | 264.4447 | 18.8889 | 1057.7787 inflated (summed) | 32361k main only | 97 |
| 2026-08-13 | 5 | 4846.9933 inflated (summed) | 78913k main only | 97 | 969.3987 | 26.6318 | 5190.7555 inflated (summed) | 96627k main only | 96 |
| 2026-07-24 | 2 | 1534.3083 inflated (summed) | 60551k main only | 98 | 767.1541 | 31.9648 | 1535.8097 inflated (summed) | 61028k main only | 98 |
| 2026-07-11 | 2 | 475.8742 inflated (summed) | 3021k main only | 96 | 237.9371 | 0.2684 | 6535.0619 inflated (summed) | 75259k main only | 97 |
| 2026-07-10 | 2 | 475.8742 inflated (summed) | 3021k main only | 96 | 237.9371 | 0.2684 | 6535.0619 inflated (summed) | 75259k main only | 97 |
| 2026-07-09 | 3 | 27.5328 inflated (summed) | 2574k main only | 96 | 9.1776 | 0.1343 | 6535.0619 inflated (summed) | 75259k main only | 97 |
| 2026-07-08 | 7 | 3315.3861 inflated (summed) | 32857k main only | 95 | 473.6266 | 0.4514 | 6507.5291 inflated (summed) | 72685k main only | 97 |

## Opportunities (did the fix move the metric?)

| filed | id | est tok | landed | moved | Δtok | Δ$ | result |
|---|---|--:|:-:|:-:|--:|--:|---|
| 2026-07-08 | godot-docs-memoize | 55000 | ✓ | false | — | — | RETIRED — godot-only (dedups mcp__godot-docs__godot_docs_get_class). godot is upstream-only here; this fork runs webapp/app domains, so the marker never fires and it can never be confirmed in-fork. Its file-read successor was removed in #248 (2026-12-25); refile fresh under an agnostic id if a webapp docs-MCP needs it. |
| 2026-07-24 | read-dedup | 200000 | ✓ | true | 35000 | — | REMOVED 2026-12-25 (#248): the PreToolUse(Read) dedup hook was deleted. It keyed its state on session_id, which sub-agents share, so 780 of 791 refusals hit an agent that had never read the file; only 35 of 9,307 reads were real repeats (about 49k tok). Earlier credit: 25 denials x 1.4k = 35k tok (corrected 2026-09-01). |
| 2026-08-13 | pr-plumb-cli | 14000000 | ✓ | true | 3290000 | 231 | CONFIRMED 2026-09-01 across 4 sessions (08-21, 08-30 x3): merge/retarget/promote/prune Agent dispatches dropped from ~30/session (12-58) to 0; 9 issuekit ops ran in MAIN as ONE Bash call each (pr-merge x3, promote, branch-prune, pr-new, branch-sync, branch-new x2). Credited 7 (the previously-dispatched class; branch-new excluded) x 470k. Counted as RAW LINES with op=<verb> — the ..|strings path double-counts and doc mentions in orchestrator.md contaminate. Residual: 08-21 still dispatched a promote as two agents (FF development + push development). |
| 2026-08-13 | graphify-first | 80000 | ✓ | false | 0 | — | NO MOVE 2026-09-01: 3 fires across 4 sessions, EVERY one on a literal-identifier Grep (proposedCombos|onReserveCombo, resetIfNewLook, verifier-(ios|android)) and the subagent re-ran the identical Grep next turn — net cost one wasted turn per fire. Zero graphify conversions; rawsearch counts 19-21/session, unchanged vs pre-fix (20-44). The hook cannot tell a where/how question from an identifier lookup. Retire, or re-scope to fire only on a Read fan-out (>=N distinct Reads with no Edit) rather than the first Grep. |
| 2026-09-01 | commit-push-cli | 7500000 | ✓ | false | 0 | — | NO MOVE 2026-12-14. push-check is adopted (about 129 real fires; 72 of 75 push/publish dispatches call it; 80 PASS, 46 STOP) but the dispatch did not shrink: push/publish subtrees average 16 tool calls (before 13-37, expected about 3) and Publish subtrees are 1.1-2.3M cache-read tok counted the 09-01 way (before 1.15-2.12M); 0.2-0.9M when deduped by API message id. Commit half failed: 41 commit/stage dispatches across the Nov-Dec logs of four projects (20, 16, 3 and 2), avg 9 tool calls / 350k deduped cache-read; the commit-direct routing line exists only in domains/expoapp/orchestrator.md, not in webapp or coghatch. Applied 2026-09-02: issuekit push-check (ui/server/cli/issuekit-push.js). |
| 2026-09-01 | issue-digest | 40000 | ✓ | true | 905000 | — | CONFIRMED 2026-12-14: 362 raw ndjson lines with policy:"issue-digest" op=digest lane=<real lane> across 55 session logs of 5 projects since the fix (qa 132, review 86, analysis 62, all 67, prepr 2, attempts 2) x 2.5k tok = 905k. GLOBAL count over every project log (rg -uu), cumulative: a later run re-lands the new global count, never adds to this one. Adoption is half: Bash issue fetches in Dec = 879 issuekit show vs 938 raw gh issue view. The op=dedup hook is dead: 2 fires in total. Applied 2026-09-02: issuekit show --digest (ui/server/cli/issuekit-show.js) + plugin/hooks/issue-dedup.sh. |
| 2026-12-15 | tasks-ack | 67000 | — | — | — | — | — |

