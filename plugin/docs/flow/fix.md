# Fix

Agents: `developer`, then the same reviewer as in Review. Job: close the findings of the review. The open findings are the fix list, and nothing else is.

## The budget

- `[code]` Only the review tool's loops are counted (Codex, or the Claude reviewer when Codex is off), three rounds each. The code review count: Review → Fix and Fix → Fix. The PR review count: Publish → Fix with the review's findings kept, plus each round the owner grants with "One more fix round" on the card of a Publish review (`publish.md`). A round past its count's limit is refused and the issue goes to Waiting for the owner. Name the count and the round in the brief.
- `[code]` Every other move into Fix is free: never counted, never refused (Commit, Ready, not published, Proof failed, and Publish with no kept review, e.g. a failed CI check). The status line of the tasks tool says how Fix was entered.
- `[code]` A round started by a Publish review: the next Publish review re-checks only the fix and its callers, with the earlier findings (`publish.md`, Review). A finding the fix caused counts like an earlier one still open.
- Rounds one and two of a count, and every free entry, are fixes.
- Round three of the count Fix was entered by is not a fix. It is a diagnosis. A free entry into Fix is never round three, whatever the counts show.

## A fix round (one and two, or a free entry)

- `[judgment]` The developer fixes the open findings. The Build rules hold: no weakened check, no growth of the change, and a package change needs the Design's External line or the owner's yes (`build.md`).
- `[code]` A change of records the Design names opens the record card right before the write, as at Build (`build.md`). Built outside the hub, it waits for Proof.
- `[check]` The tester runs the project's checks again for every package touched.
- `[code]` The reviewer reads only the fix and the code it affects (the callers of what changed), not the whole change again. This is the `only` field of the review tool, whichever reviewer is on. It answers two questions: is the finding closed, and did the fix break something?
- `[judgment]` The earlier pass or block comment does not count for the new content. Run the re-check even when a skill says "already done": tell it to run again.
- All closed and nothing broken → write the pass, as in Review, with a new `verified` and `content` in each record (`content` is the output of `issuekit fingerprint`). → Commit.

## Round three: the diagnosis

Only at round three of the count Fix was entered by (the code review or the PR review).

- `[judgment]` Which of three is it: the code is still wrong and the design holds, a gap in the design (it missed a case), or a bad design?
  - The code is still wrong, the design holds → state Waiting for the owner, with the open findings. The design is not opened again.
  - A gap → back to Design, for that line only. This move drops the approved Design, its attack and its slices, so the tool makes it only with `confirmed: true`: tell the owner what it cancels first. It is allowed once, at round three of the count Fix was entered by. The counts do not start again: after the new build, a finding that is still open waits for the owner.
  - Outside round three, a return to Design from Fix is also open on the owner's word, with the same `confirmed: true`.
  - A bad design → state Waiting for the owner, with the open findings.
- `[judgment]` Write one lesson line: what would have caught this earlier. Name where it goes: a mechanical mistake → a check; a judgment call → one line in the standards the reviewer reads. It goes to the project's lessons queue. It becomes an issue only on the owner's word.

## Asking the owner to accept known problems

- `[judgment]` Set `accept: true` on the move to Waiting for the owner when the problems left are known and the owner may live with them. Name them in `why`. A wait for something missing carries no `accept`.
- `[judgment]` "Go on at Fix" on this card means repair, also at round three; no new round is counted. After "Accept" nobody fixes these problems: the work goes on to Commit, and the review pass lists them as accepted (`review.md`).

## Next

Pass written → Commit. A count used → Waiting for the owner.
