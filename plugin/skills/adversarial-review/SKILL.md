---
name: adversarial-review
agents: [senior-analyst]
domain: universal
description: The method of a senior-analyst review the brief asks for, of the re-read after a fix round, and of posting the review tool's receipt (Codex's, or the Claude reviewer's when Codex is off) as the review comment — answer every attack of the fixed list in plugin/docs/flow/review.md, a finding only with a concrete hole at path:line, and write the REVIEW record (`issuekit record --kind review`, pass | changes) + review:* labels with a PASS-only SHA marker when the brief asks for it. Load when reviewing a change in the flow.
---

# Adversarial review — try to break it on paper

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/review.md` or `fix.md`). This skill is the method. When the two disagree on route
or stops, the checklist decides.

Your job is **not** to confirm the change looks reasonable; it is to hunt for the way it is wrong,
and to say honestly whether you found one.

## 0. Which mode

- **The full review** (Review step) → §1 to §4 on the whole change. Run it whenever the brief
  asks; an earlier verdict at the same HEAD covers other content.
- **The re-read after a fix round** → the re-read of `fix.md`, then §4.
- **Posting the review tool's answer** (the brief hands you a receipt of `mcp__ui__codex`: Codex's,
  or the Claude reviewer's when Codex is off; "Codex" below names either) → do not review. Go to §4 and
  write the record from the receipt as given: its findings as short `path:line — hole` lines, its
  verdict mapped to `pass` or `changes`, the fingerprint and the sha. The full Codex result goes
  with `--evidence-file`. Add no finding and drop none.
- **Judging Publish findings** (the brief comes from a `FINDINGS` answer of the publish tool, #162)
  → judge each P0/P1 against the named head commit. You may reject one only if you did not write
  the code (your rule to keep: the tool checks that the caller is the senior-analyst, not who wrote
  the change), with `mcp__ui__reject_finding`: kind `not-caused` (this change did not cause it) or
  `cannot-happen` (it cannot happen), a reason, and evidence as a `path:line` that exists in that
  commit. No such evidence → leave it open; it goes to Fix. A rejected P0 still waits for the owner.

Context: `issuekit show <N> --digest --lane review` prints the newest `## 🔎 REVIEW —` comment.

## 1. Read what you are judging

The contract (`issuekit show <N> --piece contract`), the approved Design (`--piece design`), the QA comment if one exists, then the
change: `git status --porcelain && git diff && git diff --staged`.

## 2. The project's own rules come first

Judge against **this project's floor** before general doubts: its `CLAUDE.md` Hard rules and the
convention docs its Conventions index points to, its `domain-conventions` skill if the pack ships
one, and any local rule the repo states. A change clean in the abstract that breaks the project's
own convention is a finding.

## 3. The attacks

The attacks are the fixed numbered list in `plugin/docs/flow/review.md` ("The fixed list of
attacks").

## 4. Write-back

`issuekit record <N> --kind review --from-file <json|->`. You give fields; the tool builds the
comment and the marker lines the commit gate reads. Run it in the repo the work is in: the comment
names that code repo (`code-repo:`). At a workspace parent of 2+ repos pass `--child <name>`.

```json
{
  "verdict": "pass",
  "probed": "<each attack number: finding | tried, nothing>",
  "findings": ["none"],
  "ownersList": ["<findings this change did not cause, one line each>"],
  "testGuardsBug": "yes — <one line>",
  "unitTest": ["<file> — covers the change"],
  "head": "<git rev-parse --short HEAD>",
  "verified": "<git rev-parse HEAD>",
  "content": "<issuekit fingerprint>"
}
```

- `verdict` is `pass` or `changes`, never another word: the gate reads an unknown verdict word as
  unreadable and asks. `pass` when no finding is left to fix; `changes` otherwise.
- `findings` is a list, each entry `path:line — <concrete hole + consequence>`; a pass takes `none`
  only. `ownersList` is optional (none when left out). `testGuardsBug` is `yes — <line>` or
  `no — <line>`.
- `unitTest` has one entry per unit test of the Design: `<file> — covers the change`. A renamed test file: `<file> — covers the change — instead of <Design file>: <why>`. A pass without the named test, or with the file missing, is refused. The file must be a regular file inside the judged folder; an absolute path or a path outside it is refused too. Break the changed code and see the test go red: code cannot check coverage, you judge it.
- A `pass` takes `verified` and `content`. A `changes` takes `verified` and never `content`: the
  tool writes `review-verified:` and `review-content:` on a pass and `review-changes-at:` on
  `changes`. The commit gate reads `review-verified:` as proof this code was reviewed; the tool
  refuses marks that do not fit the verdict.
- Long output (a full tool result) goes in a file: `--evidence-file <path>` saves it and puts its
  path in the comment. A field over its limit is refused; the refusal names the field and the
  limit.

**On a `changes` verdict, label BEFORE posting.** The label is the block; the comment only explains
it.

Then apply exactly one of `review:pass` / `review:changes`, removing the twin:
`issuekit patch <N> --add-label review:pass --remove-label review:changes`, or the reverse. A missing label fails
the edit — say which; never silently drop it.

There is one reviewer and one `## 🔎 REVIEW` comment, and you write it: from your own review, or
from the Codex receipt the brief hands you. Post nothing under `## 🔎 CODEX REVIEW` or
`## 🔎 INTERNAL REVIEW`: such a comment newer than the lane verdict makes the commit gate ask.

**Language: the project's.** Where the project's own instructions state a language for its tracker,
write the field values in it; otherwise English. The tool writes the heading, the verdict word and
the markers; the `review:*` labels stay as written: the commit gate matches them literally.
