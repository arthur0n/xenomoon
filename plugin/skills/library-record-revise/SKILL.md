---
name: library-record-revise
agents: [researcher]
domain: universal
description: Change a decision record that already exists — amend it (same record, change logged) or supersede it (a new record replaces it, both records edited). Use when a new verdict contradicts, refines or replaces a record found by `library-record-search`; a second record that silently contradicts the first is the failure this prevents.
---

# Amend or supersede a record

`REC` is `node "$XENOMOON_LIBRARY/../../ui/server/cli/library-records.js"`. `--root` defaults to the framework library. A project record is written with the tool
`mcp__ui__library` (`project-library`), never by Edit or Write; from a terminal, `--project <dir>
--audience client|internal` replaces `--root`. A project
record is changed with the tool's `amend` and `replace`. Records are named `kind/slug`.
A record that `search` shows from the domain library (`domains/<name>/plugin/library`) is
read-only here: `amend` and `supersede` refuse it (exit 1). It is changed in the framework repo.

## Pick one

- **Amend** — the decision stands, a detail changes (a number, a scope, a caveat). One record.
- **Supersede** — the decision itself changes. A new record replaces the old one.

## The tool asks first

`amend` and `supersede` refuse to finish until you answer two questions: what was rejected and
what follows. Answer with `--rejected "<text>"`, `--consequences "<text>"` or `--keep-sections`
(both sections stay as they are). The tool asks; do not rely on remembering. The change note goes
to the kind's `log.md`, never the body. Rules: `plugin/docs/library-record-standard.md`.

## Amend

A project record is changed only with the tool's `amend` or `replace` (or the CLI with `--project <dir>
--audience client|internal`); an Edit on it is refused. A framework record (`plugin/library`) is changed
with the records CLI. `amend` writes the note to the log and appends the `--rejected` / `--consequences` line to
its section; it does not change the rest of the body. When a framework record's rule text changes, edit that
text by hand first, then run `amend`.

1. `$REC amend <kind/slug> --note "<what changed and why>" (--rejected "…" | --consequences "…" | --keep-sections)`.
   When another record carries the reason, add `--via <kind/slug>`; that record gets `amends`.

## Supersede

1. Write the replacement with `library-record-create`.
2. `$REC supersede <kind/old> <kind/new> [--note "…"] (--rejected "…" | --consequences "…" | --keep-sections)`
   — old becomes deprecated, new gets `supersedes`. Leave the old body as history.

Done when: `$REC check` passes (it also fails on a broken `supersedes`/`amends` link).
