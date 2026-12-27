---
description: Harvest past session logs for recurring framework friction — mine the bound project's .xenomoon/logs/session-*.ndjson (human corrections, agent errors, ask-storms) plus the human's recorded NOs (.xenomoon/promotions.json rejects, qa-divergence.md overrides), distil into framework findings, file them on the index issue as open findings. The automated sibling of /framework-feedback. Never auto-applies; the human applies via /framework-audit-fix. Manual, human-run. Forge-local (not shipped).
argument-hint: "[N | session-tag]"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, mcp__ui__ask
model: opus
---

# Harvest sessions — turn past session logs into framework findings (the river)

The automated, past-logs sibling of `/framework-feedback` (which distils the CURRENT conversation).
This one mines **finished session logs** for friction that recurs across sessions — a skill the human
keeps correcting, an agent that keeps stopping to ask, a rule that keeps getting re-stated, a tool
that keeps erroring — and turns the pattern into a framework finding. It is the Pillar 2+3 "river":
the loop only improves if the lake keeps filling, and your own sessions are the richest inflow.

This command is **forge-local and human-run**. It **reports + proposes only** — it does not auto-fix,
auto-file, schedule itself, or write under `plugin/`. Each finding gets a stable id; the human then
runs **`/framework-audit-fix <ids>`** to apply exactly the ones they agree to. Run it caveman.

## Why this exists

`/framework-audit` scans the spine cold (the files); `/framework-feedback` catches the conversation
you just had. Neither sees friction that only shows up as a **pattern across many past sessions**.
`/token-audit` already reads these same logs — but only for token _cost_. Nothing reads them for
framework _quality_. This command is that reader: logs → recurring friction → the same human-gated
bucket flow. No new infrastructure — it files to the SAME index issue (#202) and
is applied by the SAME `/framework-audit-fix`.

## Where the data lives (repo-relative; cwd = forge root)

- **Logs:** `<project>/.xenomoon/logs/session-*.ndjson` (`<project>` = a project's `dir` in the `projects` map of the install's
  `.xenomoon.json`; same source
  `/token-audit` mines). Filenames are ISO timestamps → a lexical sort is chronological; the **tag**
  is the part between `session-` and `.ndjson`. Sizes run 650 B → 16 MB — **never slurp one into
  context.**
- **Per-line schema** `{ts, dir, type, …}`. The friction signals are CHEAP to pull:
  - **`type=="user_input"` → `.text`** — the human's prompts, verbatim (often <10 lines in a
    multi-thousand-line session). A re-prompt, a "no / not like that / actually do X", a correction
    right after an agent finished = a framework artifact underdelivered. **Primary signal.**
  - **`type=="event"` → `.message`** — the wrapped SDK message. Failures live here:
    `.message.type=="result"` with `.subtype!="success"`; `SCRIPT ERROR` / engine errors in text;
    a `tool_result` with `is_error`; hook failures. (Same `.message.*` shape `/token-audit` uses.)
  - **`type=="ask"`** — an agent stopped to ask the human. A storm of asks in one domain = ambiguity
    in a skill/rule worth tightening.
- **Open findings (write here):** one line each on the index issue #202, written only by
  `node ui/server/cli/issuekit.js finding add | list | done`. Read FIRST with `finding list 202`
  (dedup); add AFTER with `finding add 202 --id <id> --verdict fix-now|later --line "<one sentence, max 200 chars>"`
  (it refuses a known id). The **dimensions D1–D10**, **buckets** (3/4/5/6) and **verdict** are those
  of `/framework-audit`; reuse them exactly — `/framework-audit-fix` resolves by id.
- **Fixed findings:** records in `docs/library/findings/` (`index.md` is the generated list).
  Search them before filing:
  `node ui/server/cli/library-records.js search --project . --kind findings --text <word>`.
- **Decision feedback (the second inflow):** the bound project's `.xenomoon/` (`<project>/.xenomoon/`) —
  `promotions.json` (each `{id, kind, name, reason, status}`; `status: "rejected"` = the human REFUSED
  a capability the framework offered) and `qa-divergence.md` (one line per verdict the human OVERRODE
  — a FAIL that was fine, a PASS that shipped a bug). These are the loop's only records of a human
  saying **no**, and nothing else reads them: they never reach the index issue, so a rejection that keeps
  recurring teaches the framework nothing. Small files — read them whole.
- **Coverage sidecar:** `.claude/framework-audits/harvested-sessions.txt` — one session-tag per line,
  the sessions already harvested. Read first so you never re-scan; append after. Create it if absent.

**Filter with `jq select(...)` directly (grep only on jq's text output) to pull only the lines you need — NEVER read a whole multi-MB log.**
(For a literal contamination sweep you'd use full-path `rg`, but here you're extracting a few typed
lines, which `rtk grep`/`jq` handle.)

## Steps

1. **Read coverage + open findings.** Open `harvested-sessions.txt` if it exists (absent = nothing
   covered yet; step 8 creates it), run `finding list 202`, and search `docs/library/findings/` for
   each candidate's topic. So you neither re-scan a covered session nor re-file a finding already
   open or already fixed.

2. **Pick scope.** List `<project>/.xenomoon/logs/session-*.ndjson`, drop tags already in the coverage file, take the
   newest **2** of what remains. `$ARGUMENTS` overrides: a bare number sets the count (e.g. `4`); a
   session-tag harvests exactly that session. Skip the tiny stub logs (a few hundred bytes = a session
   that opened and closed with no work). If nothing uncovered remains, say so and stop — don't invent.

3. **Extract the cheap slices with `jq` — don't slurp, and do NOT pipe `rtk grep` into `jq`.** `jq`
   reads ndjson line-by-line and emits only the fields you ask for, so it never loads the transcript
   into context. Do **not** prefilter with `rtk grep` — rtk's grep filter mangles JSON and breaks
   `jq` parse (verified). Filter with `jq select(...)` directly. Per chosen log (`$L` = the file):
   - human turns: `jq -r 'select(.type=="user_input") | .text' "$L"`
   - failures: `jq -c 'select(.type=="event" and .message.type=="result" and .message.subtype!="success") | .message.subtype' "$L" | sort | uniq -c`
   - text errors: `jq -r 'select(.type=="event") | (.message|tostring)' "$L" | grep -iE 'SCRIPT ERROR|is_error' | head` (grep on `jq`'s TEXT output is fine — never on raw JSON lines)
   - ask volume: `jq -s '[.[]|select(.type=="ask")]|length' "$L"`
     Read those slices, not the transcript.

4. **Mine the decision feedback — where the human said NO.** Read the project's `.xenomoon/promotions.json`
   and `.xenomoon/qa-divergence.md` (absent = skip, silently; a fresh install has neither). Two patterns,
   both **recurrence-weighted** exactly like the log friction — a single no is a judgment call, a
   REPEATED no is a framework defect:
   - **repeated rejects** — the same `kind`/`name`, or several rejects sharing a theme (their `reason`
     text rhymes), means the framework keeps proposing something the human keeps refusing: the skill or
     agent that PROPOSES it is mis-scoped, or the promotion rubric's bar is wrong. File it against that
     artifact (usually **D3** name↔scope or **D7** the promoting command), quoting the reasons.
   - **repeated QA divergence** — several overrides of the same flavour (false-FAIL vs false-PASS, or
     the same criterion) means the rubric or a QA check/assertion is mis-tuned, not that one build
     was odd. File against the rubric/check (usually **D8**). One-off divergences are `xenomoon:bug-triage`'s
     job (orchestrator.md), not a framework finding — leave them.

   A reject/override the human already explained as a one-off, or that turns on THIS project's content,
   is project-specific → step 6 drops it. Carry survivors into step 5 alongside the log friction.

5. **Distil recurring friction.** From the human turns + failures, find where a FRAMEWORK artifact
   underdelivered: a correction that implies a skill's steps were wrong/missing; the same instruction
   repeated across turns/sessions (a rule that isn't loading or isn't clear); an agent erroring or
   asking on something a skill should have settled. Phrase each as ONE actionable statement tied to a
   real file. Weight **recurrence** — a one-off is noise; a pattern across turns/sessions is signal.
   Aim for the handful that matter (usually 1–3), not a transcript paraphrase.
   **Classify each survivor's SCOPE** (`plugin/docs/process/updates-routing.md`): FRAMEWORK
   (spine defect) → a line on the index issue, below. A recurring pattern that's really a missing
   DOMAIN capability (a technique/record the active pack should carry) → do NOT file it —
   emit the draft content in the run report for the human to materialize through the
   promotions board. PROJECT-only friction routes per step 6.

6. **Filter OUT project-specific friction — the load-bearing guard.** A finding is valid here only if
   it improves the FRAMEWORK (general to any project). Friction about THIS project's content/names/
   one-off facts is NOT a framework finding: say so and point it project-local (the project repo's
   `.claude/` / `design/` / its own `library/`). Never route a project fact into a `plugin/` skill or
   `plugin/library/` — it ships to every install (promotion rubric; audit **D2**). Drop these from the
   filing.

7. **Name the layer, map + write an explicit fix; dedup; file.** For each surviving finding: first
   name what would hold the fix — a **structure**, a **check / hook / tool**, or **text only with
   the reason** ("judgment, because …"; the Dune layers of `/framework-audit`); a fix that is one
   more sentence where a check or a structure could do the job is rewritten first. Tag the **nearest
   dimension** `<Dn>` (D1 over-cap agent · D2 contamination · D3 name↔scope · D4 data-driven · D5
   bloat/dup · D6 orchestrator · D7 commands · D8 verify-flow · D9 harness · D10
   abstraction-level/domain-layering) so `/framework-audit-fix`'s
   playbook applies; write the **fix concretely** (target `file` + before→after / block to add) in
   this run's chat output; assign **bucket**/`verdict`/**id** `<Dn>-<slug>` (reuse an existing id
   for the same issue). Then file ONE line per finding:
   `finding add 202 --id <Dn>-<slug> --verdict fix-now|later --line "<one sentence>"` (problem,
   layer and fix in at most 200 characters, no line break, no project name). `add` refuses an id
   already open.

8. **Record coverage.** Append every scanned tag to `harvested-sessions.txt` (even ones that yielded
   no finding — they're covered). The next run skips them.

9. **Present — terse, then hand off.** Per finding: id · the one-line fix · verdict. Sessions covered,
   top recurring friction, plus the decision feedback read (rejects / divergences seen, and which
   recurred). Then tell the human to run **`/framework-audit-fix <ids>`** with the ids they agree to
   (recommend which). If nothing framework-general survived step 6, say so plainly and write no
   findings (still record coverage). **Never auto-apply.**

10. **Self-critique (in a subagent).** This is self-improvement — improve the loop, not just the
    findings. Dispatch this critique to a throwaway subagent so its reasoning never becomes main-window
    context debt: hand it the run's notes and have it propose one tweak to THIS command or the finding
    format (a better signal to grep, a missing case), and if a fix is obvious and safe apply it there.
    It RETURNS ONLY the one-line verdict — put it at the end of the report as `Process note` (or
    `none`). Keep the verdict, not the critique transcript.

## Coghatch lessons

A session of a project on the coghatch domain can teach the framework something. Take from it only a framework
lesson or an Inngest-on-Kubernetes lesson, written without any client name. This section is outside
the publishing step: nothing from it is published; it is read and reported like the rest of the run
and filed only by the same human-gated finding flow.

## Do this

- **Filter logs to the typed slices** — `jq select(...)` directly on the multi-MB log; grep only on
  jq's text output (never read the whole log into context).
- **Scan only fresh sessions** — skip any tag already in `harvested-sessions.txt`.
- **Read the human's NOs too** — `promotions.json` rejects + `qa-divergence.md` overrides, weighted by
  recurrence; they are decision feedback nothing else in the loop reads.
- **Record; let the human apply.** This command files findings; `/framework-audit-fix` applies the
  agreed ids and the human decides (step 10's tweak to this command is the one exception —
  no other `plugin/` writes).
- **Keep findings framework-general** — a project-specific learning lives project-local
  (`plugin/library/` = AGNOSTIC records only).
- **File only fresh, real friction** — dedup against the open lines and the `findings` records, and file only what
  the logs actually show.
- **Search with the Grep tool / full-path `rg` (or `jq`), and prefix shell with `rtk`** — bash
  `grep` is `rtk`-filtered and drops matches.
- **Write one-sentence findings** — brevity is the point; the next run reads this first.
