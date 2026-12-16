# Fix

Agents: `developer`, then the same reviewer as in Review. Job: close the findings of the review. The open findings are the fix list, and nothing else is.

## The budget

- `[code]` Three rounds per issue, plus each round the owner grants with "One more fix round" on the card of a Publish review (`publish.md`). The flow task counts them: the move into Fix starts round one, and a move from Fix to Fix starts the next. A round past the limit is refused and the issue goes to Waiting for the owner. Name the round in the brief.
- `[code]` A round started by a Publish review: the next Publish review re-checks only the fix and its callers, with the earlier findings (`publish.md`, Review). A finding the fix caused counts like an earlier one still open.
- Rounds one and two are fixes.
- Round three is not a fix. It is a diagnosis.

## A fix round (one and two)

- `[judgment]` The developer fixes the open findings. The Build rules hold: no weakened check, no growth of the change, and a package change needs the Design's External line or the owner's yes (`build.md`).
- `[check]` The tester runs the project's checks again for every package touched.
- `[code]` The reviewer reads only the fix and the code it affects (the callers of what changed), not the whole change again. With Codex this is the `only` field of the tool. It answers two questions: is the finding closed, and did the fix break something?
- `[judgment]` The earlier pass or block comment does not count for the new content. Run the re-check even when a skill says "already done": tell it to run again.
- All closed and nothing broken → write the pass, as in Review, with a new `verified` and `content` in each record (`content` is the output of `issuekit fingerprint`). → Commit.

## Round three: the diagnosis

- `[judgment]` Which of three is it: the code is still wrong and the design holds, a gap in the design (it missed a case), or a bad design?
  - The code is still wrong, the design holds → state Waiting for the owner, with the open findings. The design is not opened again.
  - A gap → back to Design, for that line only. This move drops the approved Design, its Codex attack and its slices, so the tool makes it only with `confirmed: true`: tell the owner what it cancels first. It is allowed once, at round three. The budget does not start again: after the new build, a finding that is still open waits for the owner.
  - Outside round three, a return to Design from Fix is also open on the owner's word, with the same `confirmed: true`.
  - A bad design → state Waiting for the owner, with the open findings.
- `[judgment]` Write one lesson line: what would have caught this earlier. Name where it goes: a mechanical mistake → a check; a judgment call → one line in the standards the reviewer reads. It goes to the project's lessons queue. It becomes an issue only on the owner's word.

## Next

Pass written → Commit. Budget used → Waiting for the owner.
