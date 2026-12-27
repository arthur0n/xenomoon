---
name: project-onboarding
agents: [orchestrator]
domain: universal
description: Install the framework onto a project that ALREADY uses Claude — inventory what exists, report conflicts without touching them, negotiate the CLAUDE.md merge and the business-rules interview through the product-owner, every write human-gated. Load when the owner starts the setup from the project page ("Start setup"), or when re-running onboarding by hand.
---

# Onboarding a project that already has a Claude life

The project has its own `CLAUDE.md`, probably `.claude/skills`, maybe hooks and conventions that
predate you. **Their content is authoritative; the framework's structure gives it one shape.** Installing
means negotiating with what exists: a part may stay, move or be removed, each change approved by the
human, never silently.

**Foreground only.** Every write under the project is human-gated, one at a time. A backgrounded run
cannot pause for the interview that is half the point.

## Step 0 — the sync list

When the first message shows a `[Sync hold]` list, show it to the owner first, one line per entry,
and ask for the go. Start no issue flow until the owner says go. Only the owner's go in the chat
clears the hold, with the command in that message.

## Step 1 — inventory, read-only, no judgement

1. **Their `CLAUDE.md`** (and `docs/conventions.md` if present): match what it holds to the
   template's sections — What it is · Data model and tenancy · Commands · Hard rules · Conventions ·
   Library index → the project library — by meaning, not by heading name. Report
   the sections found and the sections missing as a checklist.
2. **Their `.claude/skills/`**: list each skill, name and description line. **The default verdict
   for every one is KEEP PROJECT-LOCAL.** Flag only the clearly generic — no project nouns,
   technique-shaped — as day-zero promotion candidates, and file each flagged one through
   `mcp__ui__promote` with `{ kind: "skills", … }` so the human decides on the board rather than in
   passing.
3. **Their `.claude/settings.json` and hooks**: diff against the framework's hooks and report
   double-gating or contradictions (their own destructive-git guard against ours, for instance).
   **Report only. Never touch their settings.**
4. **Stack commands**: read `package.json` scripts and map validate / build / test / smoke / e2e
   onto what the domain expects. Note the gaps plainly — no test script is a fact, not a failure.

## Step 1b — the way of working

Read the `waysOfWorking` block in `<project>/.xenomoon/settings.json`. Report it — or "none
recorded" — in the inventory. Its meaning is `plugin/docs/process/ways-of-working.md`.

Not recorded → ask the setup questions with the ask tool, one at a time, in this order:
`kind: "develop"`, `"branches"`, `"worktree"`, `"default-stop"`, `"go-live"`. The tool refuses a
kind that is not next, or that an earlier answer already decided. Do not use `kind: "way"`. The
tool writes the question and the options, and saves the answer; never write your own options or
the settings file. A setup question shows as a card in the chat: stop and wait for the answer.
Words the owner types are Other: his answer. They close the card and record nothing.
Ask again with `suggest` set to the id of the option that matches; only the owner's click records. Already recorded, with a default stop → the
tool refuses the question: report the recorded value and ask nothing. Recorded with no default stop →
ask `kind: "default-stop"` once; the tool offers the stops of the recorded route. Every later issue
follows that default with no How far card.
Only when the owner says an answer is wrong: ask that kind again with `redo: true` (also after it is
recorded); the owner's next click replaces the answer.

## Step 1c — the paid surface

The gate always asks before a call to a well-known AI service.
It cannot know which of this project's own commands cost money.
That list is `policy.spendPatterns`; the owner gives it here, once.

1. Find the likely paid commands: `package.json` scripts that call a model or a paid API
   (eval, gen, image, batch), and the match list of any spend-guard hook the project has.
2. Ask with the ask tool: `kind: "spend"`, `commands`: the commands you found.
   Pass distinctive parts (`gen-assets`, `eval:real-vision`), never generic words (`run`, `test`).
   Each command has at least 3 characters.
3. The card lists the commands. Its buttons are "Save these commands" and "None of them".
   Stop and wait for the answer.
4. The owner types words instead (Other): they are his answer, the card closes, nothing is saved.
   Ask again with the list he named.
5. Report what was saved: the list, or "no paid commands".
6. The tool refuses because a list or an answer is saved: report the saved list and ask nothing.
7. Never write `.xenomoon/settings.json` yourself: the edit is refused.
   Removing a command is the owner's own edit by hand.

## Step 2 — the judgement half goes to the product-owner

Dispatch it **foreground and form-driven**, and **dispatch it CLEAN**: pass the step-1 inventory as
facts, and do NOT suggest candidate rule areas or topics. A pre-loaded topic list manufactures
rubber-stamp questions — the product-owner will dutifully cite code for whatever you seed it with.

It produces three things:

**An annotated `CLAUDE.md` review.** The file is reviewed, not only added to: analyze what is
there and where the framework's shape fits it. `CLAUDE.md` stays an INDEX with the template's
sections. The review:

1. Matches each part of their file to a template section by meaning, not by heading name.
2. Gives each part one verdict: it **stays** as a line; it **moves** to a doc and leaves one line
   behind; or it is **removed**. Stack and infrastructure detail moves to `README.md`. Pages of
   conventions move to one doc per area, indexed under Conventions.
3. Lists the missing sections and proposes adding each: the commands mapping from step 1.4, a
   `## Library index` section that points at the project library (`docs/library/`, `.claude/library/`), a
   Conventions index.
4. Names the project's `CLAUDE.md` when it is over 200 lines (the limit is for that file only, not
   for the docs it points to), a procedure that could be a skill, and a rule a check could enforce.
5. Waits for the human: each edit is approved one at a time, and nothing is written before that.

**The review covers the project's own folder and nothing above it.** Claude Code loads every
`CLAUDE.md` in the folders above the project by itself; those files belong to the owner's machine
or workspace, not to the project. They are not reviewed, not judged, not compared with the
project's file, not named in a brief to another agent, and never changed. When the project keeps
its rules in `.claude/CLAUDE.md` inside its own folder, that is the file reviewed; no second file
is created beside it.

**A workspace parent.** When the folder holds several repos (`.xenomoon/workspace.json`), its
`CLAUDE.md` links each repo's own `CLAUDE.md`. Read each linked file and ask the owner only what
the repos' files do not answer. When the parent already has a `CLAUDE.md`, the install never
writes it. Propose replacing each value copied from a repo with a link to that repo's file: one
edit at a time, the owner confirms each, nothing is written before.

**The project library.** It has two places: `docs/library/` in the repo and `.claude/library/` in the
project folder. No flat `business-rules.md` is seeded: records are written with `mcp__ui__library`.
A project that holds a flat `.claude/library/business-rules.md` keeps it until the migration. The
method, and who writes which kind, is `project-library`; load it before the interview.

**A business-rules interview, where intent comes from what the user SAYS.** Code-mining is banned as
a question source: a rule reverse-engineered from an implemented check is a restatement of enforced
code — there is nothing to decide, so it is not a business rule. Ask open questions ("what should
agents know about how this product is _meant_ to work that the code cannot tell them?"). A rule
earns a record only when it is non-obvious, decision-bearing, or has a failure history.

**"Nothing to capture yet" is a first-class outcome.** An empty library and zero rules is a
SUCCESS, not a gap to fill. Rules accrue later as a side effect of real work. (When the library IS
filled it earns its keep twice: it bootstraps the analysts' intent guardrail and the contamination
check's business-terms signal.)

## Step 3 — report, then stop the session

The checklist of found and missing blocks · skills kept local versus flagged, with board links ·
hook conflicts found · the commands mapping · and what the product-owner proposed against what the
human actually approved.

Then run doctor on the project you just set up, with its absolute folder as one quoted argument:

```sh
node "$XENOMOON_LIBRARY/../../ui/server/cli/doctor.js" "<project folder>"
```

End with doctor's summary line (`doctor: OK` or `doctor: N hard check(s) failed.`), and then this, verbatim:

> **Start a NEW session now — this one predates what we just learned; the next one loads it all.**

That last instruction is not politeness. The session that ran onboarding is holding a stale picture
of the project: the skills, hooks and rules it just wrote are loaded at session start, and this one
started before they existed.
