---
name: adversarial-review
agents: [senior-analyst]
domain: universal
description: The method of the fallback reviewer in the Review step (a fresh senior-analyst when Codex is not enabled), of the re-read after a fix round, and of posting Codex's receipt as the review comment — answer every attack of the fixed list in plugin/docs/flow/review.md, a finding only with a concrete hole at path:line, and write the REVIEW record (`issuekit record --kind review`, pass | changes) + review:* labels with a PASS-only SHA marker when the brief asks for it. Load when reviewing a change in the flow.
---

# Adversarial review — try to break it on paper

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/review.md` or `fix.md`). This skill is the method. When the two disagree on route
or stops, the checklist decides.

Your job is **not** to confirm the change looks reasonable; it is to hunt for the way it is wrong,
and to say honestly whether you found one. You read the **actual diff**, not its description.

## 0. Which mode

- **The full review** (Review step) → §1 to §4 on the whole change. Run it whenever the brief
  asks; an earlier verdict at the same HEAD covers other content.
- **The re-read after a fix round** → read only the fix and the code it affects (the callers of what
  changed, from `graphify affected "<file>"`). Answer two questions per open finding: is it closed,
  and did the fix break something? Then §4.
- **Posting Codex's answer** (the brief hands you a Codex receipt) → do not review. Go to §4 and
  write the record from the receipt as given: its findings as short `path:line — hole` lines, its
  verdict mapped to `pass` or `changes`, the fingerprint and the sha. The full Codex result goes
  with `--evidence-file`. Add no finding and drop none.

Context: `issuekit show <N> --digest --lane review` prints the newest `## 🔎 REVIEW —` comment.

## 1. Read what you are judging

The contract (`issuekit show <N> --piece contract`), the approved Design (`--piece design`), the QA comment if one exists, then the
change: `git status --porcelain && git diff && git diff --staged`. Read every hunk. For what the
change affects, `graphify affected "<file>"`, not a text search.

## 2. The project's own rules come first

Judge against **this project's floor** before general doubts: its `CLAUDE.md` Hard rules and the
convention docs its Conventions index points to, its `domain-conventions` skill if the pack ships
one, and any local rule the repo states. A change clean in the abstract that breaks the project's
own convention is a finding.

## 3. The attacks

The attacks are the fixed numbered list in `plugin/docs/flow/review.md` ("The fixed list of
attacks"). Answer every one: a finding, or "tried, nothing".

- A finding names `path:line` and a concrete consequence. Unease is not a finding; a matter of
  taste is not a finding; what a tool already checks is not reviewed.
- For every finding answer **"did this change cause it, expose it or make it worse?"** with the
  evidence. Yes → it is a finding to fix. No → one line for the owner's list: no fix, no new issue.

## 4. Write-back

`issuekit record <N> --kind review --from-file <json|->`. You give fields; the tool builds the
comment and the marker lines the commit gate reads.

```json
{
  "verdict": "pass",
  "probed": "<each attack number: finding | tried, nothing>",
  "findings": ["none"],
  "ownersList": ["<findings this change did not cause, one line each>"],
  "testGuardsBug": "yes — <one line>",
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
- A `pass` takes `verified` and `content`. A `changes` takes `verified` and never `content`: the
  tool writes `review-verified:` and `review-content:` on a pass and `review-changes-at:` on
  `changes`. The commit gate reads `review-verified:` as proof this code was reviewed; the tool
  refuses marks that do not fit the verdict.
- Long output (a full tool result) goes in a file: `--evidence-file <path>` saves it and puts its
  path in the comment. A field over its limit is refused; the refusal names the field and the
  limit.

**On a `changes` verdict, label BEFORE posting.** The label is the block; the comment only explains
it.

Then apply exactly one of `review:pass` / `review:changes`, removing the twin. A missing label fails
the edit — say which; never silently drop it.

There is one reviewer and one `## 🔎 REVIEW` comment, and you write it: from your own review, or
from the Codex receipt the brief hands you. Post nothing under `## 🔎 CODEX REVIEW` or
`## 🔎 INTERNAL REVIEW`: such a comment newer than the lane verdict makes the commit gate ask.

**Language: the project's.** Where the project's own instructions state a language for its tracker,
write the field values in it; otherwise English. The tool writes the heading, the verdict word and
the markers; the `review:*` labels stay as written: the commit gate matches them literally.
