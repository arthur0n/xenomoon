# Library record standard

A record follows OKF v0.3. The spec requires one key, `type`. This library also requires
`title`, `description` and `generated`, and adds the body rules below (`## Why`, at most 20 lines).

## Frontmatter

- `type` — the kind folder name (`verdicts`, `findings`, `tools`, ...).
- `title` — the display name.
- `description` — the decision, one line.
- `status` — `draft`, `stable` or `deprecated`. Absent means `stable`.
- `tags: [a, b]` — inline list.
- `generated: { by: <who>, at: <ISO 8601 with offset> }` — author and time.
- `superseded_by: /kind/slug.md` — on the `deprecated` record, the one record that replaces it. A path
  without the leading `/` is read from the record's own folder.
- `x-xenomoon-amends: [kind/slug]` — records this one changes and does not replace. A bare slug means
  the same kind.
- `x-xenomoon-audience` — `internal` or `client`. Absent means `internal`. A client reads a record only
  when `client` and `stable`.
- `x-xenomoon-held-by` — what holds the record's rule, in one of three forms: `structure` (the layout
  makes the wrong way impossible), `check: <name>` (a check, hook or tool refuses it) or
  `text: <reason>` (only words hold it, and why). Optional: a record without it stays valid.
- Other keys are allowed. The strict check reports `supersedes`, `amends` and `audience`: run
  `migrate --v03` (below).

## Body

- The first line is the decision. No H1: the title is frontmatter.
- `## Why` is required, at most 3 non-blank lines.
- `## Context` is optional. No other `##` section.
- `## Rejected` at most 5 lines, one option per line.
- `## Consequences` at most 3 lines.
- At most 20 non-blank lines in total, headings and fenced lines included.

## Change rule

- `amend` and `supersede` refuse to finish without `--rejected "<text>"`, `--consequences "<text>"` or `--keep-sections`.
- The change note goes to `<kind>/log.md`, never into the body.
- `log.md` has `## YYYY-MM-DD` sections, newest first, with lines `- **Update** <slug> — <note>`.
- Amend keeps the status; `--via` adds the target to the via record's `x-xenomoon-amends`. Supersede makes the old record `deprecated` with `superseded_by: /kind/new.md`; exactly one record replaces it.
- `index.md` and `log.md` are generated. Never edit them by hand.

## CLI

`node ui/server/cli/library-records.js <command> [--root <library dir>]`:

- `new <kind> <slug> --description "<decision>" [--title] [--tags a,b] [--status draft|stable|deprecated] [--by <who>]`
- `new` also takes `--audience internal|client`, `--why`, `--context`, `--rejected`, `--consequences` (each also as `--why-file <path>` and so on, for a multi-line text).
- `new` also takes `--held-by "structure" | "check: <name>" | "text: <reason>"`; any other value is refused and nothing is written.
- `--project <dir> --audience client|internal` replaces `--root` on `new`, `amend`, `supersede` (never both): the project's library as the session tool writes it. `new` then needs `--why`; `--change <worktree>` sends a client record there.
- `search [--tag t] [--status s] [--kind k] [--text word] [--held-by structure|check|text]` — `--held-by` keeps the records of that class; a record without the key is in none.
- `amend <kind/slug> --note "<what changed>" [--via <kind/slug>] (--rejected|--consequences|--keep-sections)`
- `supersede <kind/old> <kind/new> [--note] (--rejected|--consequences|--keep-sections)`
- `check` — fields, body caps, links and index drift.
- `migrate [root...]` — rewrite legacy records (`name`, `kind`, `date`, old status words) to this standard.
- `migrate --v03 [--dry-run] [root...]` — move `supersedes` to `superseded_by` on the replaced record, `amends` to `x-xenomoon-amends`, `audience` to `x-xenomoon-audience`. Only key lines change. A root with a problem (a link to a missing record, two keys that disagree) is not written.

## Example

```markdown
---
type: verdicts
title: example-record
description: Use one retry with a cap of three for queue jobs.
status: stable
tags: [queue, retries]
generated: { by: human:example, at: 2026-11-08T18:01:42.227Z }
---

Use one retry with a cap of three for queue jobs.

## Why

A capped retry clears short outages and cannot loop forever.
```
