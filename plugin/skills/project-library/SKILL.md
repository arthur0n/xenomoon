---
name: project-library
agents: [orchestrator, product-owner, senior-analyst, junior-analyst, developer, tester, researcher]
domain: universal
description: The project's own knowledge base — which library a fact belongs to (domain or project), where a project's timeless facts live (`docs/library/` and `.claude/library/`), how a record is written (the tool `mcp__ui__library`), what belongs there versus in an issue, and the obligation that closes every exploration: the next agent must not have to rediscover what this one just learned. Load when finishing an exploration, when writing or revising a business rule, a decision or a finding, or when onboarding a project that has no library yet.
---

# The project library — so the next session starts where this one ended

A session explores, decides, and ends. Without a written record the next session — a week
later, a different agent, the same product owner — starts from zero and asks the same
questions. The project library is the cure, and it is **the project's**, never the framework's.

Three things own this:

- **`library-first`** — read it BEFORE investigating. That skill is the entry.
- **This skill** — which library, what a project record is, who writes which kind, and how.
- **The owner** — a business rule is written only after his yes; the decisions to keep are approved with the design.

## 1. Which library, and where it lives

Ask: **would this be true for another client using the same product?** Yes → the DOMAIN
library. No → the PROJECT library.

- **Domain library** — `domains/<name>/plugin/library/`. What is true of the product or platform
  the domain works with: its traps, how to work with it. Client-agnostic. No project agent
  writes there. A lesson (a `findings` or `decisions` record, never a business rule) reaches it by
  `mcp__ui__promote` kind `library`, name `<kind>/<slug>`: the owner approves on the promotions board
  and the server opens a pull request on the framework repo. The project keeps its copy until the
  merged lesson arrives with an update. A promoted lesson is public.
- **Project library** — what is true of this one project. Two places, one format:
  - `docs/library/` in the project's repo, tracked by git: records the client may see (audience `client`).
  - `.claude/library/` in the project folder: internal-only records (audience `internal`). It is
    written only where git does not deliver it (folder ignored, or no repo); otherwise the tool
    refuses and names the `.gitignore` line `.claude/library/`.
- The framework's own records (`plugin/library/`) are framework documentation; no project agent
  writes there.

The project library has three kinds, one folder each, one record per file:

- `business-rules` — one rule per record, the owner's exact words in `## Why`.
- `decisions` — tech decisions that stay true after a change.
- `findings` — traps met in this project.

`project.md` in `.claude/library/` is the only plain file. A long procedure stays one plain file
(a runbook in `docs/`, or under `.claude/` when internal) with a short record pointing to it.
A project not migrated yet may still hold a flat `.claude/library/business-rules.md`: it stays
readable and editable until the migration. New rules go through the tool.

## 2. What belongs — the timeless test

Ask: **would this still be true if every open issue vanished?**

| belongs                                  | does not                       |
| ---------------------------------------- | ------------------------------ |
| how the product must behave, and why     | what we're changing this week  |
| where a subsystem lives and how it fits  | a fix's diff                   |
| a decision and the constraint behind it  | the discussion that reached it |
| a trap the code sets for its next reader | a status update                |

An issue records **what changed**. The library records **what is true**. If a sentence needs
"currently" or "for now" to be accurate, it is not a library entry.

## 3. Who writes what

**The product owner owns intent.** Business rules, the shape of the product, what must never
happen. Written as behaviour, not implementation: a rule that names a function is a rule that
dies at the next refactor. After the owner's yes on the rule, the product owner calls the tool
with kind `business-rules`, the owner's exact words and the issue. It does not edit a file.

**The design owns the decisions.** The design carries "decisions to keep": up to 5, usually 0–3,
each one sentence, its why, its audience and an optional title. The owner approves them with the
design. Internal ones are written at approval; client ones at Build, by `land`.

**The analysts own the map.** What the code does, where the seams are, what surprised you. One
record per subsystem or question, not per issue.

**Everyone writes the trap they hit.** The thing that cost an hour and is invisible in the
code: the config that must be set first, the two files that must change together, the check
that passes for the wrong reason. That is the highest-value entry in the library and the one
most often skipped, because by the time you understand it, it feels obvious. Any agent that hits
a project trap calls the tool with kind `findings`.

## 4. The obligation that closes an exploration

**An exploration ends with a record or an explicit "nothing durable here."** Not a summary of
the work — what is now KNOWN that was not written down before.

Concretely, at the end of an investigation:

1. **Did I learn something timeless?** If no, say so and stop. Most small tasks earn nothing,
   and padding the library is how it stops being read.
2. **Does a record already cover this?** Then **revise it**, don't add beside it. Two records
   disagreeing is worse than none — the reader cannot tell which is current, and both get
   distrusted.
3. **Write it with the tool** (section 5). A business rule waits for the owner's yes first.
4. **Leave the index to the tool.** It regenerates the kind index after each write.

## 5. How a record is written — the tool `mcp__ui__library`, never Edit or Write

The edit tools (Edit, Write and the others in `EDIT_TOOLS`) are refused on a record file (anything in
a kind folder of either place, `index.md`, `log.md`) for every agent; a shell command is not seen, so
do not write a record with a shell command. After each write the tool strict-checks the library and
undoes its own write when it added a problem.

- `new` — `{ action: "new", audience: "client"|"internal", kind, slug, title, description, why, context?, rejected?, consequences?, tags?, issue? }`. `audience` and `why` are required.
  - internal → written at once into the project folder's `.claude/library/<kind>/`.
  - client with an issue that has a change folder (the issue's worktree) → written in its `docs/library/<kind>/`, written there by the tool; the commit and the merge are the normal commit and merge of that change.
  - client with an issue whose flow is open and no change folder yet → held on the issue, written into the change folder when Build runs `land`.
  - client with no issue or no open flow → refused: name the issue, or mark it internal.
- `amend` — `{ action: "amend", audience, ref: "kind/slug", note, rejected or consequences }`.
- `replace` — write the new record with `new`, then `{ action: "replace", audience, ref: "kind/old", newRef: "kind/new", note }`. The old record becomes deprecated with `superseded_by`.
- `search` — `{ action: "search", query, kind?, status?, issue? }` reads the project's client part, its internal part, the domain library and the records held on open issues.
- `land` — `{ action: "land", issue }` writes the issue's stored records into its change folder. Build runs it before leaving Build.

From a terminal the same code runs as `node ui/server/cli/library-records.js new <kind> <slug> --description … --why … --project <dir> --audience client|internal [--change <worktree>]`.

## 6. When the truth changes, the record changes

A stale record is worse than a missing one: it is believed. When work contradicts a record,
updating it is **part of that work**, not a follow-up — a follow-up is a thing that does not
happen.

Correct it with `amend` (a refinement) or `replace` (a reversal); the note goes to the kind's
`log.md`. Keep the entry short enough that rewriting it is cheap; a page nobody dares edit is a
page that rots.

## 7. Shape of a record

One page. A reader who needs three pages needs three records. The format is OKF v0.3, required:
`plugin/docs/library-record-standard.md`. A record has a `## Why` and at most 20 body lines. The
trap goes under `## Context` or `## Why`.

Name the record after the question it answers, not the issue that prompted it.

**Language: the project's, not yours by default.** Where the project's own instructions state a
language for what it writes, write the PROSE in that language. Absent any such statement,
English. File and directory names stay as written here — they are how the next agent finds the
library at all.
