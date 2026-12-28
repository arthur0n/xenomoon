---
description: Compress the feedback loop — distill THIS conversation into one (or few) concrete framework finding(s) and file them on the index issue as open findings. Never auto-applies; the human applies via /framework-audit-fix. Manual, human-run. Forge-local (not shipped).
argument-hint: "[hint — e.g. 'the developer agent skipped the QA gate step']"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, mcp__ui__ask
model: opus
---

# Framework feedback — turn the conversation you just had into a finding

The third sibling of `/framework-audit` (scans the spine cold) and `/framework-audit-fix` (applies
agreed ids). This one is the **fast on-ramp**: instead of a full cold sweep, it **distills the
current conversation** into a concrete, framework-general improvement and records it — so a learning
that surfaced mid-session doesn't evaporate. Run it caveman + the moment a learning lands ("that
skill's steps were wrong", "this agent over-reached", "that command's path was stale").

This command is **forge-local and human-run**. It **reports + proposes only** — it does not auto-fix,
auto-file, schedule itself, or write under `plugin/`. Each finding gets a stable id; the human then
runs **`/framework-audit-fix <ids>`** to apply exactly the ones they agree to. **The human decides
every change.** Writing the finding IS the whole job here.

## Why this exists

Pillar 5 of the self-improvement framework is "compress your feedback loops": the loop only learns if
you feed it the moment you learn — _"based on this conversation, improve this skill."_ `/framework-audit`
is the heavy cold scan; without a cheap on-ramp, the in-the-moment learning is lost until the next
audit (or forever). This command is that on-ramp — one conversation → one (or few) honest findings →
the existing human-gated bucket flow. No new infrastructure: it files to the SAME index issue and is
applied by the SAME `/framework-audit-fix`.

## Where the data lives (repo-relative; cwd = forge root)

- **Open findings (write here):** one line each on the index issue #202, written only by
  `node ui/server/cli/issuekit.js finding add | list | done`. Read FIRST with `finding list 202`
  (dedup); add AFTER with `finding add 202 --id <id> --verdict fix-now|later --line "<one sentence, max 200 chars>"`
  (it refuses a known id). The **dimensions D1–D13**, the **buckets** (3 no-brainer · 4 improvement ·
  5 system/later · 6 skip) and the **verdict** (`fix-now` 3/4 · `later` 5 · `skip` 6, not filed) are
  those of `/framework-audit`; reuse them exactly — `/framework-audit-fix` resolves by id.
- **Fixed findings:** records in `docs/library/findings/` (`index.md` is the generated list).
  Search them before filing:
  `node ui/server/cli/library-records.js search --project . --kind findings --text <word>`.
- **Likely targets a finding points at:** `plugin/skills/*/SKILL.md`, `plugin/agents/*.md`,
  `ui/orchestrator-spine.md`, `domains/*/orchestrator.md`, and the forge-local
  `.claude/commands/*.md` themselves (this fork ships no command surface in the plugin).
- **Search with the Grep TOOL or `/opt/homebrew/bin/rg` (full path), NEVER bash `grep`** — the `rtk`
  hook silently drops/mangles matches, so a confirm-the-target sweep done with bash grep can miss the
  ref you're citing. Use the Grep tool / full-path `rg` / Read; don't slurp whole files.

## Steps

1. **Read the open findings and the records.** Run `finding list 202` and search
   `docs/library/findings/` for the topic — so you neither re-file a finding already open nor
   re-surface one a record shows as fixed.

2. **Distill the conversation's framework learnings.** Look back over THIS session for moments where a
   framework artifact under-delivered or a reusable lesson emerged — a skill whose steps were wrong /
   out of order / missing a step, an agent that over-reached or lacked a skill it needed, a command
   with a stale path or dead step, an orchestrator routing miss, a verify gap. Phrase each as ONE
   actionable statement tied to a real file. Aim for the **handful that matter** (usually 1–3), not a
   transcript of everything that happened.

3. **Filter OUT project-specific learnings — this is the load-bearing guard.** A finding is only
   valid here if it improves the FRAMEWORK (general to any project). If the learning is about THIS
   project's content, names, or one-off facts, it is **NOT** a framework finding: say so and point it
   project-local (the project repo's `.claude/` / `design/` / its own `library/`). Never route a
   project fact into a `plugin/` skill or `plugin/library/` — that ships to every install (promotion
   rubric; audit **D2**). Drop these from the filing entirely.

4. **Map + write an explicit fix.** For each surviving finding:
   - Tag the **nearest dimension** `<Dn>` so `/framework-audit-fix`'s per-dimension playbook applies
     (D1 over-cap agent · D2 contamination · D3 name↔scope · D4 data-driven · D5 bloat/dup · D6
     orchestrator · D7 commands · D8 verify-flow · D9 harness · D10 abstraction-level/domain-layering ·
     D11 research-loop wiring · D12 supply chain · D13 constraints: a rule with two homes, a conflict,
     drift, unused text, an order the agent cannot follow).
     If none fits cleanly, pick the
     closest and make the fix **self-contained** — it's what actually drives the apply.
   - Name the **layer first**: what would hold the fix — a **structure**, a **check / hook / tool**,
     or **text only with the reason** ("judgment, because …"; the Dune layers of `/framework-audit`).
     A fix that is one more sentence where a check or a structure could do the job is rewritten first.
   - Write the **fix concretely**: target `file` + the operation (before→after, or the block to add).
     A vague finding can't be applied; an explicit one can. The detail goes in this run's chat
     output; the issue gets one sentence (step 5).
   - Assign **bucket** (3 mechanical / 4 needs-judgment / 5 later), **verdict** (`fix-now`/`later`),
     **id** `<Dn>-<slug>` (reuse an existing id if it's the same issue).

5. **File on the index issue — one sentence, dedup.** Per finding run
   `finding add 202 --id <Dn>-<slug> --verdict fix-now|later --line "<one sentence>"`: the problem,
   the layer and the proposed fix in at most 200 characters, no line break, no project name.
   `add` refuses an id already open, so a repeat is caught by the tool. The issue holds only what
   is open; once applied, the fix lives in a record (`/framework-audit-fix` writes it).

6. **Present — terse, then hand off.** Per finding: id · the one-line fix · verdict. Then tell the
   human to run **`/framework-audit-fix <ids>`** with the ids they agree to (recommend which). If a
   finding is genuinely ambiguous (needs a decision only the human can make), raise it with
   `mcp__ui__ask` rather than guessing. **Never auto-apply here.** If nothing framework-general
   survived step 3, say so plainly and write nothing — a false finding is worse than silence.

7. **Self-critique (in a subagent).** This is self-improvement — improve the loop, not just the
   finding. Dispatch this critique to a throwaway subagent so its reasoning never becomes main-window
   context debt: hand it the run's notes and have it propose one tweak to THIS command or the finding
   format (a clearer signal, a missing case), and if a fix is obvious and safe apply it there. It
   RETURNS ONLY the one-line verdict — put it at the end of the report as `Process note` (or
   `none`). Keep the verdict, not the critique transcript.

## Do this

- **Record; let the human apply.** File findings with `finding add`; `/framework-audit-fix` applies the
  agreed ids and the human decides (step 7's tweak to this command is the one exception —
  no other `plugin/` writes).
- **Keep findings framework-general** — a project-specific learning lives project-local
  (`plugin/library/` = AGNOSTIC records only); strip it to the general lesson or drop it.
- **File only fresh, real findings** — dedup against the open lines and the `findings` records, and distill what the conversation actually surfaced, don't pad.
- **Search with the Grep tool / full-path `rg`, and prefix shell with `rtk`** — bash `grep` is
  `rtk`-filtered and drops matches.
- **Write one-sentence findings** — brevity is the point; the next run reads this first.
