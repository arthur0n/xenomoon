---
name: triage-method
agents: [junior-analyst]
domain: universal
description: The method of two steps of the flow. Screening (short form) — duplicate and regression search, real and understandable, kind, fits one issue. Triage (deep form, on every issue before Direction and again when Direction returns to it) — what exists, already built or not, the report verdict, the cause disproved, the product questions with options, the fact check of Direction's questions, the sev:* rubric, the fields of the Triage record (`issuekit record --kind triage`) and the labels it records. Load for either step; the investigation discipline itself lives in code-investigation.
---

# Screening and Triage — the method

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/screening.md` or `plugin/docs/flow/triage.md`). This skill is the method.
When the two disagree on route or stops, the checklist decides.

Investigation discipline (falsify, cite, git archaeology, confidence) lives in
`code-investigation`. Records-before-code lives in `library-first`.

## Screening — the short form

A few minutes, no deep reading of the code.

1. Read the body and the comments.
2. Does it fit one issue? The unit is what one session can **close** end to end. Do not atomize
   into one issue per concern; do not bundle more than a session can finish. Coupled work rides
   together (a shared fix and its call sites). Bigger → propose the split.

Write it with `issuekit record <N> --kind screening --from-file <json|->`. Fields: `duplicate`
(yes|no), `searched` (at most 2 lines, 500 characters), `kind` (bug|behaviour), `fitsOneIssue`
(yes|no), `missing` (at most 2 lines, 800 characters; optional). `missing` names the facts the
issue lacks to be real and understandable, for example the steps, the account or what was
expected. Leave it out when nothing is missing. A text over its size is refused.
Screening writes no labels.

## Triage — the deep form

1. **Symptom or cause?** If the issue patches a symptom of a deeper problem, name the deeper
   problem: _would this issue exist if X worked as intended?_
2. **For a bug, the report** — try to reproduce it and answer one of `confirmed` (with the code
   path), `failed`, `not enough detail` (with the exact missing facts). This is about the report;
   the cause is separate.

### Severity rubric (for the `sev:*` label)

- `sev:critical` — crash on load, data loss, cross-user data leak, auth fully broken.
- `sev:high` — a core flow broken with no workaround.
- `sev:medium` — broken, but a workaround exists, or it hits a subset of users.
- `sev:low` — cosmetic, minor, or a rare edge case.

### Write-back

`issuekit record <N> --kind triage --from-file <json|->`. You give fields, one line each, verbatim
values; the tool builds the comment. **Omit any field you have nothing for.**

Each text field shows its size: a line count is the most lines (or list entries), and the
characters count every line together. The whole text is at most 43 lines, 7200 characters. A text
over its size is refused.

- Required: `summary` (at most 150 characters; the heading), `severity` (critical|high|medium|low),
  `area` (at most 70 characters), `confidence` (high|medium|low).
- Optional: `symptom` (at most 2 lines, 400 characters), `existsToday` (at most 9 lines, 900
  characters; a list: `<path>:<line> — <what it does, ≤8 words>`), `alreadyBuilt` (at most 200
  characters; `yes|no — <where you looked>`), `report` (at most 200 characters; confirmed + code
  path | failed | not enough detail), `rootCause` (at most 2 lines, 800 characters; sure only when
  traced end to end with the alternative ruled out), `cause` (found|not found; for a bug; found
  needs `rootCause`; on the bug route Direction opens only with found), `regression` (at most 200 characters;
  `introduced|exposed by <sha> — <one line>`), `deeperProblem` (at most 200 characters; only if
  this is a symptom), `productQuestions` (at most 5 lines, 1200 characters; a list:
  `<question> — options: <a> / <b> (checked at <path>:<line>)`), `record` (at most 200
  characters; the library hit that answers this, or `none found — propose <kind>/<slug>.md`),
  `needsFromReporter` (at most 2 lines, 300 characters), `factCheck` (at most 8 lines, 1600
  characters; a list, below).
- **Fact check.** The `product-owner` sends its numbered questions (Q1, Q2, ...) and the facts each
  rests on. Check each in the code and write one line per fact:
  `Q<n>[,Q<n>]: <fact> — holds|wrong|not found — <where read>`. The two of you talk, at most 2
  rounds. The owner's questions wait for this; the product-owner reads it with
  `issuekit show <N> --piece triage`.
- Long output (a trace, a search listing) goes in a file: `--evidence-file <path>` saves it and puts
  its path in the comment. Never type the `evidence` field.

A field over its limit is refused: the refusal names the field and the limit. Shorten it.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the field values in it; otherwise English. The tool writes the heading and the field
names, and every label stays as written, because code finds them by literal match.

### Labels — a record, not a gate

Add `triaged`, exactly one `sev:*`, at least one `area:*`, and `needs-info` when facts are missing
from the author: `issuekit patch <N> --add-label <a>,<b>`. They record what was found; no step waits on them. A label that does not exist
fails the edit: say so and name the label to create, never drop it silently.
