---
description: Apply a token-audit opportunity by id — capture the BEFORE metric, apply the deterministic replacement, capture AFTER, and record the landed delta (or moved:false) in the permanent token history. Closes the token loop. Manual, human-run. Forge-local (not shipped).
argument-hint: "<opp-id>"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, Agent, Skill, mcp__ui__ask
model: opus
---

# Apply a token fix — close the loop with a measured before/after

FIRST load CAVEMAN and acknowledge to the user.
The fix arm of `/token-audit`. The audit **finds + measures**; this command **applies** exactly
the opportunity you name, then **proves** it with a before/after number. It never invents fixes and
never applies an id you didn't pass. Run it caveman.

## The loop this closes

`/token-audit` = Measure → File. This = Fix → Verify (Δ) → Adapt. The number is the point: an LLM
prose guess is not evidence — the `token-history` CLI supplies both the BEFORE and the AFTER, so we
can see whether the change actually moved spend.

## Where the data lives (repo-relative; cwd = forge root)

- **Opportunities:** `.claude/token-audits/history.json` — `records[].opportunities[]`, each `{id,
estSavingTok, landed, moved, deltaTok, deltaCost, result}`. This is the PERMANENT time-series
  (append-only; `history.md` is a generated view — never hand-edit). The one-sentence description of
  the id is its line on the framework repo's index issue (`node ui/server/cli/issuekit.js finding list 202`).
- **The measurement tool:** `node ui/server/cli/token-history.js` — `snapshot` (print metrics, write
  nothing), `land` (record the outcome). Never edit `history.json` by hand.
- **The fix record:** a landed fix is a `findings` record in `docs/library/findings/` (`index.md` is the
  generated list of what was fixed), written by `node ui/server/cli/library-records.js`.
- **Fix targets:** the deterministic replacement the opportunity named — a script, a `plugin/`
  tool entry, a hook, or an MCP-server config. Touching framework OR bound-project code here is
  fine: the domain-separation rule is about the loops staying separate, not a ban on token
  fixes editing code.
- **Search with the Grep TOOL or full-path `/opt/homebrew/bin/rg`, NEVER bash `grep`** (the `rtk`
  hook mangles matches).

## Steps

1. **Resolve the id.** Read `history.json`; find the `opportunities[]` entry with that id. If it's
   missing, or already `landed:true` with `moved` confirmed, **say so and stop**. Read its finding
   line (`issuekit finding list 202`) so you understand the deterministic replacement it proposed.

2. **Confirm the plan.** State: the id, the exact replacement, the files it will touch, and HOW the
   delta will be measured (see step 3). For a wide-blast or destructive change, confirm via
   `mcp__ui__ask` if available; else state plainly and proceed (the human agreed by passing the id).

3. **Capture BEFORE.** Pick the measure that this fix changes and snapshot it now:
   - **Computable-now fix** (the replacement's effect is measurable from current data — e.g. a script
     that shrinks a tool's output, a hook that filters payload): capture the concrete before-number
     (bytes/tokens) with a deterministic command, and note it.
   - **Forward-looking fix** (the effect only shows in FUTURE sessions — e.g. deduping an MCP docs
     lookup so later runs stop re-fetching): capture the global baseline
     `node ui/server/cli/token-history.js snapshot --global` — the trend line the next audit checks.
   - **Instrumented / countable-signal fix** (forward-looking, but the replacement emits a per-event
     marker — e.g. a `policy:"<name>"` line logged on each blocked/deduped repeat): no baseline
     snapshot needed. Note the marker string + its per-event token unit now — the AFTER is a direct
     COUNT of that marker in future logs × the unit, a deterministic actual rather than a trend.
     PREFER building the fix this way when you can (see `/token-audit` step 4): a counted proof beats
     hoping global drift moves.

4. **Apply the deterministic replacement.** Make the change the opportunity named — script / tool
   entry / hook / MCP config. Keep it minimal and deterministic; this is the whole point (no model in
   the hot path afterward).

5. **Verify the change is sound.** If a framework file changed: `rtk npm run validate` (tsc + eslint,
   zero warnings) and `rtk npx prettier --write` the touched files. If a script/hook: exercise it
   once and show it works. Never leave the gate red — fix or revert.

6. **Capture AFTER + record the outcome.** Re-run the same measure.
   - Computable-now: compute `Δtok`/`Δ$`, then
     `node ui/server/cli/token-history.js land --opp <id> --moved true|false --delta-tok <n> --delta-cost <n> --result "<one line>"`.
     `--moved false` (metric didn't move) is a valid, honest outcome — record it so the loop ADAPTS
     (revert or rethink) instead of assuming success.
   - Forward-looking: `... land --opp <id> --moved pending --result "applied <what>; Δ confirmed on the next /token-audit run"`.
     The next audit's `global` snapshot is the confirmation; a later run flips `pending → true|false`.
   - Instrumented / countable-signal: land it `pending` now (the marker hasn't fired in real sessions
     yet), recording the marker + per-event unit in the result so the next audit knows what to tally:
     `... land --opp <id> --moved pending --result "emits policy:\"<name>\" per denial; next audit tallies count × <unit> tok"`.
     A later `/token-audit` run counts the marker across the covered logs and flips it to a hard
     actual (`land --moved true --delta-tok <count×unit>`) — a deterministic count, not global drift.

7. **Write the fix record, then close the finding line.** The fix is a `findings` record that names what
   holds it (`structure`, `check: <name>` or `text: <reason>`; the hook, script or tool this fix added
   is the usual `structure` or `check`):
   `node ui/server/cli/library-records.js new findings <slug> --project . --audience client --description "…" --why "…" --held-by "<structure | check: <name> | text: <reason>>"`
   (the decision line says what was applied, or that it did not move). Then
   `node ui/server/cli/issuekit.js finding done 202 --id <id> --record findings/<slug>`:
   it refuses until the record exists with `held-by`. The `land` of step 6 and this record are one unit:
   do both before the report. `docs/library/findings/index.md` is regenerated by the records tool.

8. **Self-critique.** Improve the loop, not just the fix. Note anything that tripped the apply — a
   mis-scoped opportunity, a measure that wasn't actually computable, an adapt the history should make
   easier. Carry it into the run report + commit message. If a safe fix to THIS command or the CLI
   is obvious, make it here.

9. **Report — terse.** id · what was applied · files changed · BEFORE→AFTER (or `pending`) · verify
   result · record slug · self-critique note. This summary, the record and git are the fix record.

## Domain separation (positive rule)

- Token fixes are recorded ONLY in `.claude/token-audits/history.json` (numbers) and
  `docs/library/findings/` (the fix record). Keep self-improvement loops linked by REFERENCE, not by routing.
- If applying this fix reveals a framework-quality issue (a convention, an agent/skill defect), add it
  as a finding line (`issuekit finding add 202 …`) or hand it to the human in the report;
  never auto-apply it.

## Never

- Apply an id the human didn't pass, or invent an opportunity not in `history.json`.
- Edit `history.json` / `history.md` or the index issue's finding lines by hand — go through
  `token-history.js` (append/land) and `issuekit finding`.
- Claim a saving without a before/after number — `moved:false`/`pending` are honest; a guess is not.
- Leave `npm run validate` failing — green gate or revert.
- Run shell without `rtk`.
