---
name: qa-method
agents: [tester]
domain: universal
description: The tester's method in the Build, Review and Fix steps — re-run the project's own checks for every package the change touches, judge the test the design named (it exists, runs the bug's path, would be red before the change), and, when the brief asks for the pass, write the SHA-bound QA record (`issuekit record --kind qa`, PASS | BLOCKED) with the content fingerprint. Load for a per-slice check, the pass at Review, or a re-check after a fix round.
---

# QA — the method

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/build.md`, `review.md` or `fix.md`). This skill is the method. When the two
disagree on route or stops, the checklist decides.

A green build is not a pass: the load-bearing check is whether the bug can come back unnoticed.

## 0. Which moment

- **After a slice in Build** → §2 and §3 for the packages the slice touched. No comment, no
  label: report the result to your caller.
- **The pass at Review, or a re-check after a fix round** → the whole method, ending in §5. Run it
  whenever the brief asks, even when an earlier comment says PASS at the same HEAD: after a fix HEAD
  does not move, and the earlier verdict covers other content.

Read the newest QA comment for context (`issuekit show <N> --digest --lane qa`); it is the verdict,
the labels are a summary of it that can go stale.

## 1. What the pass does

The commit gate allows a commit only on `qa:pass` plus a `qa-verified:` marker at HEAD in the newest
QA comment, and projects wire their deploy to `qa:pass`. A pass on a red check or a missing test
ships it.

## 2. Read the design and find the change

Read the contract (`issuekit show <N> --piece contract`), the approved Design (`--piece design`;
its "Test and proof" line names the test that must exist), the Plan (`--piece plan`), and the
developer's report. Then the change itself: `git status --porcelain`,
`git diff --stat`, `git diff`; separate changed **source** from changed **tests**.

The change is the **uncommitted working tree**. A clean tree, or one holding nothing related, is a
BLOCK: say the Build step left no change.

For what else the change can break, `graphify affected "<changed-file>"`
(`plugin/skills/graphify/SKILL.md`), not a text search.

## 3. Re-run the project's checks — every package the change touches

Use **this project's own commands** (its `CLAUDE.md` command list), never assumed ones, and never a
bare compiler binary.

- **validate** (type-check + lint at zero warnings + unit tests)
- **build**
- **test**, when the project separates it from validate
- **smoke / integration** — required when the change touches a data path (scoping, transactions, a
  read/write). Skip only when the Design's "DB" and "Deploy" lines say "no change".

Any red → BLOCKED. Do not weaken, skip, or `--if-present`-dodge a failing check, and never report a
run you did not execute.

## 4. Judge the test the design named

- It must **exist**: find the file and the test the Design's "Test and proof" line names.
- It must **exercise the bug's path**: read it, don't count it. A test that passes without touching
  the changed code guards nothing.
- It would have been **red before the change**: reason it through from the design's cause. If you
  cannot establish that statically, say so rather than implying it.
- The only allowed absence is a design that **explicitly** marked it not automatable.

Missing test, or a test that guards nothing → **BLOCKED**, however green the commands were.

**When the issue links a PRD** (`issuekit show <N> --piece prd`), its **Acceptance** list is your rubric, unchanged: the developer
built against the same text.

## 5. The comment

`issuekit record <N> --kind qa --from-file <json|->`. You give fields; the tool builds the comment
and the marker lines the commit gate reads. Terse, one line per field. Run it in the repo the work
is in: the comment names that code repo (`code-repo:`). At a workspace parent of 2+ repos pass
`--child <name>`.

```json
{
  "verdict": "PASS",
  "validate": "ok",
  "build": "ok",
  "test": "ok",
  "smoke": "n-a",
  "regressionTest": "<path::name> — <guards the bug: yes/no + one line how> | not-automatable per spec",
  "unitTest": ["<file> — ran green"],
  "tree": "<holds the change / clean / unrelated changes>",
  "head": "<git rev-parse --short HEAD>",
  "verified": "<git rev-parse HEAD>",
  "content": "<issuekit fingerprint>"
}
```

- Sizes of the text fields: `regressionTest` (at most 600 characters), `tree` (at most 350
  characters), `unitTest` (at most 4 lines, 800 characters), `blockers` (at most 6 lines, 1500
  characters). A line count is the most list entries; the characters count them all together.
- `verdict` PASS | BLOCKED; each gate `ok` | `fail` | `n-a`. A `fail` gate cannot carry PASS.
- `unitTest` has one entry per unit test of the Design's "Test and proof" line: `<file> — ran green`. A test file renamed since the Design: `<file> — ran green — instead of <Design file>: <why>`. A PASS without the named test, or with the file missing, is refused. The file must be a regular file inside the judged folder; an absolute path or a path outside it is refused too. A Design with `unit test: none, <reason>` needs none. Break the changed code and see the test go red: code cannot check coverage, you judge it.
- PASS takes `verified` and `content` and no `blockers`. BLOCKED takes `blockers` (a list: each
  failing check or the missing/weak test, one line each) and `verified`, never `content`: the tool writes `qa-blocked-at: <sha>` for it, and `qa-verified:` /
  `qa-content:` only on a PASS.
- Take `verified` and `content` when you test, after the final check, so they match what you judged.
- The commit gate reads `qa-verified:` as proof this code passed. The tool refuses a verdict whose
  marks do not fit it, so a blocked change cannot carry the pass mark.
- Long output (a failing run) goes in a file: `--evidence-file <path>` saves it and puts its path in
  the comment. A field over its limit is refused; the refusal names the field and the limit.

**Label BEFORE you post when the verdict is BLOCKED.** The label is the block; the comment is the
explanation, so an interrupted run leaves the issue blocked, not explained-but-unblocked.

Then label: exactly one of `qa:pass` / `qa:blocked`, removing the twin:
`issuekit patch <N> --add-label qa:pass --remove-label qa:blocked`, or the reverse. A label that does not exist
fails the edit — say which one; never silently drop it.

**Language: the project's.** Where the project's own instructions state a language for its tracker,
write the field values in it; otherwise English. The tool writes the heading, the verdict word and
the markers; the `qa:*` labels stay as written: the commit gate matches them literally.

On BLOCKED, your blockers are the fix list; say so in your return.
