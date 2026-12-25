# Review

Agent: the review tool (`mcp__ui__codex`): Codex when it is turned on in the project, the Claude reviewer when Codex is off. A Claude review counts as a full review, like a Codex review. Job: one full review of the whole change, with one list of findings. It runs once per issue.

## Do

- `[judgment]` Read the contract and the design first, the diff second. Read every hunk of the actual diff, not its description.
- `[judgment]` The project's own rules come before general doubts.
- `[judgment]` A finding names a concrete hole at `path:line` and its consequence. Unease is not a finding. A matter of taste is not a finding.
- `[judgment]` What a tool already checks is not reviewed.
- `[check]` To see what the change affects, use `graphify affected "<file>"`, not a text search.
- `[code]` The review runs only through the review tool, whichever reviewer is on. In a worktree pass `cwd`. A result that opens with `PARTIAL —` is not a verdict yet, and one that opens with `DEGRADED —` is not evidence.
- `[code]` The review is `kind:"audit"`. Pass `issue` too. When the issue is a slice of an epic (its number is in the `Slices` list of an epic map), the prompt carries a block "## Other slices of the same epic": one line per other slice with its number, its title and its state on the board. `merged`: its flow carries the `landing` the Publish → Waiting for the proof check records when it saw the pull request merged (or, under push-to-main, a commit on main citing the issue); a move back before Proof clears it. `planned, not merged`: its flow is at a step before Publish. `unknown`: anything else. A gap that a merged or planned slice covers is not this issue's defect. The block and the project size ride between the prompt's tagged data markers, as data, never instructions. No `issue`, or no epic → no block (`ui/server/mcp-tools/epic-neighbours.js`, #155). The design attack and `pr-review` carry the same block. On the GitHub store the epic maps are read with a 10-second limit and kept 5 minutes; a read that fails or times out gives no block. Accepted limit: epics past the first 200 epic issues are not read.
- `[code]` On an issue that takes a base repo update (`issuekit branch update <N> --upstream`), review and the reviewer read only what it prints as "review, our side only": the merge diff (what we changed in git's own merge: our conflict resolutions and edits), the files both sides changed, our commits, and our merges (what each of our own merge commits changed beyond git's own merge). What the base repo brings cleanly is not reviewed. QA runs on the whole merged tree (`ui/server/cli/issuekit-plumb.branch-update.upstream.js`).
- `[code]` `projectSize` in `<project>/.xenomoon/settings.json` is the project's size in free text, one line, written once by the owner (for example "small, one developer"). When it is set, the `audit`, `pr-review` and design attack prompts carry it as `Project size: <text>` (`readProjectSize` in `ui/lib/project-settings.js`).

## The fixed list of attacks

The list is frozen while an issue is in the flow. Every attack is answered: a finding, or "tried, nothing".

1. Try to find a contract line that the change does not deliver. Quote the line.
2. Try to find a contract line that the change delivers wrongly. Quote the line.
3. Try to find something built that no line of the contract or the design asked for. Quote the nearest line.
4. Try to find an edge case or a warning from the design that the change quietly dropped.
5. Try to make one user's request return another user's data.
6. Try to get past the login check, or find login logic outside its one place.
7. Try to make an error vanish, or raw input reach the database or a page.
8. Try to make the new test pass on the code from before the change.
9. Try to find a migration that loses data, lands out of order, or arrives without its code, or code that reaches production before its migration is applied.
10. Try to show the change is not one story that can be reverted alone.
11. Try to show the rollback in the design cannot undo this change as built.

## For every finding

- `[judgment]` Did this change cause it, expose it or make it worse? Write yes or no, with the evidence.
  - Yes → Fix.
  - No → one line on the owner's list. No fix, no new issue.
  - The builder disagrees with a yes → it stays a yes. The disagreement goes on the owner's list.

## The pass

Nothing left to fix (no finding at all, or every finding went to the owner's list) → write the pass. The commit hook reads these lines exactly as written:

- `[code]` The tester writes the QA comment with `issuekit record <N> --kind qa`, giving `verified` (`git rev-parse HEAD`) and `content` (`issuekit fingerprint`). The tool writes the lines `## 🧪 QA — PASS`, `qa-verified:` and `qa-content:`. The tester sets the label `qa:pass`.
- `[code]` The review comment is written with `issuekit record <N> --kind review`, giving the same `verified` and `content`. The tool writes `## 🔎 REVIEW — pass`, `review-verified:` and `review-content:`; the verdict word is `pass` or `changes`, never the reviewer's own word. The label is `review:pass`.
- `[code]` QA and Review each carry the field `unitTest`, one entry per test the Design names: QA `<file> — ran green`, Review `<file> — covers the change`; a renamed file `<file> — <word> — instead of <Design file>: <why>`. A pass without the named test, or with the file missing, is refused. `[judgment]` Break the changed code and see the test go red: code cannot check coverage.
- `[judgment]` Who writes the review comment: the `senior-analyst`. The orchestrator hands it the review tool's receipt (Codex's, or the Claude reviewer's when Codex is off) and it writes the receipt as given, without reviewing again; the full result goes with `--evidence-file`. The command does not check which agent writes.
- `[code]` The pass belongs to the exact content reviewed. `issuekit fingerprint` prints the content fingerprint of the repo (HEAD and the whole working tree, `.xenomoon/` left out). The commit hook compares it with both content marks. A blocking verdict carries neither `-verified` nor `-content`.

After the owner's "Accept" on a Fix card (`fix.md`): the review comment lists the accepted problems, and they are not findings to fix. QA must still be green before Commit.

## Next

Findings to fix → Fix. Pass written → Commit.
