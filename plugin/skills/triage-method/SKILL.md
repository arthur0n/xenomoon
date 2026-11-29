---
name: triage-method
agents: [junior-analyst]
domain: universal
description: The method of two steps of the flow. Screening (short form) — duplicate and regression search, real and understandable, kind, fits one issue. Triage (deep form, when Direction asks) — what exists, already built or not, the report verdict, the cause disproved, the product questions with options, the sev:* rubric, the fields of the Triage record (`issuekit record --kind triage`) and the labels it records. Load for either step; the investigation discipline itself lives in code-investigation.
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
2. Search open **and closed** issues for the same symptom (`issuekit search`). A closed one whose
   symptom is back is a **regression**: say so, with its number.
3. Real and understandable? If not, say **exactly** what is missing, never "needs more info".
4. The kind: broken against how it works today, or how it should behave. A note that mixes both
   is two things: say so.
5. Does it fit one issue? The unit is what one session can **close** end to end. Do not atomize
   into one issue per concern; do not bundle more than a session can finish. Coupled work rides
   together (a shared fix and its call sites). Bigger → propose the split.

Write it with `issuekit record <N> --kind screening --from-file <json|->`. Fields: `duplicate`
(yes|no), `searched`, `kind` (bug|behaviour), `fitsOneIssue` (yes|no), `missing` (optional). A second
run replaces the one Screening comment. Screening writes no labels.

## Triage — the deep form

1. **Read it fully.** Body and comments first: earlier steps leave findings there.
2. **Records before code** (`library-first`), then the graph, raw search last.
3. **Already built?** Search by what it does, not by the words of the request. Say where you
   looked.
4. **Symptom or cause?** If the issue patches a symptom of a deeper problem, name the deeper
   problem: _would this issue exist if X worked as intended?_
5. **For a bug, the report** — try to reproduce it and answer one of `confirmed` (with the code
   path), `failed`, `not enough detail` (with the exact missing facts). This is about the report;
   the cause is separate.
6. **For a bug, the cause** — try to disprove it per `code-investigation`: if the known-good code
   has the same pattern, the cause is wrong. A regression → git log and blame: did the commit
   introduce the bug or only expose it?
7. **Product questions.** What the project already decided wins over what the code does; a
   conflict between the two is a product question. Write each with its options, each option
   checked against the code. You ask the owner nothing: a question for him is an output.
8. Cite only `path:line` you opened. Quote errors word for word. Keep "read" apart from "ran".
9. Stop at the facts and the cause. No patch, no plan.

### Severity rubric (for the `sev:*` label)

- `sev:critical` — crash on load, data loss, cross-user data leak, auth fully broken.
- `sev:high` — a core flow broken with no workaround.
- `sev:medium` — broken, but a workaround exists, or it hits a subset of users.
- `sev:low` — cosmetic, minor, or a rare edge case.

### Write-back

`issuekit record <N> --kind triage --from-file <json|->`. You give fields, one line each, verbatim
values; the tool builds the comment. **Omit any field you have nothing for.**

- Required: `summary` (the heading), `severity` (critical|high|medium|low), `area`, `confidence`
  (high|medium|low).
- Optional: `symptom`, `existsToday` (a list: `<path>:<line> — <what it does, ≤8 words>`),
  `alreadyBuilt` (`yes|no — <where you looked>`), `report` (confirmed + code path | failed | not
  enough detail), `rootCause` (sure only when traced end to end with the alternative ruled out),
  `regression` (`introduced|exposed by <sha> — <one line>`), `deeperProblem` (only if this is a
  symptom), `productQuestions` (a list: `<question> — options: <a> / <b> (checked at <path>:<line>)`),
  `record` (the library hit that answers this, or `none found — propose <kind>/<slug>.md`),
  `needsFromReporter`.
- Long output (a trace, a search listing) goes in a file: `--evidence-file <path>` saves it and puts
  its path in the comment. Never type the `evidence` field.

A field over its limit is refused: the refusal names the field and the limit. Shorten it.

A second visit from Direction runs the same command and replaces the one Triage comment: give the
full current facts.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the field values in it; otherwise English. The tool writes the heading and the field
names, and every label stays as written, because code finds them by literal match.

### Labels — a record, not a gate

Add `triaged`, exactly one `sev:*`, at least one `area:*`, and `needs-info` when facts are missing
from the author. They record what was found; no step waits on them. A label that does not exist
fails the edit: say so and name the label to create, never drop it silently.
