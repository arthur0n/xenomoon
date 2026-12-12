# Publish

Runner: in a project session the orchestrator calls the `publish` tool and the code does the work. In a terminal session with no project server: `senior-analyst` with the push skill, never the agent that wrote the code. Job: send the change as far as the contract allows, through the project's own path. Nothing here closes the issue. In a project with `github.noAgentPush` no agent pushes: see `plugin/docs/process/project-github.md`.

## Do

- `[judgment]` Read the "How far" line of the contract: a stop point of the route (no commit, commit, push, pull request opened, merged, and on the develop way pull request to main opened, merged to main). What each means in this project: `plugin/docs/process/ways-of-working.md`.
- `[judgment]` A move counts with what it sets off by itself. Anything that lands on `main` is the last point of the route: a push to `main`, or a merge into `main`. It needs the approval of a deploy.
- `[code]` In a project session the step is one call: the `publish` tool (`mcp__ui__publish`, with `issue`), made once when the issue is at Publish. The orchestrator never types the push, the pull request, the review or the merge.
- `[code]` The tool runs these parts in this order, as the way of working and the "How far" line allow, and stops at the first that fails. A part that finds its work already done is skipped.
  1. Push: `issuekit push-check`, then the one `git push` it prints.
  2. Pull request: `issuekit pr <N>` when the branch has no open pull request. Then the tool waits until GitHub shows the pushed commit (the head of the issue's worktree) as the pull request's head: one read every 5 s, at most 2 minutes per call in all. Review and merge use only that commit.
  3. Review: Codex reviews the pull request (codex tool kind `pr-review`) in the worktree of the pull request's branch, pinned to the pushed commit. When GitHub shows another head as the review starts, nothing is reviewed: the tool waits again, inside the same 2 minutes, then reviews. Its prompt carries the epic's other slices and the project size like an audit (`review.md`). It posts a receipt on the pull request: the head commit, the verdict and the counts of findings. The review result is read from the newest receipt of the head commit. A commit with a receipt is not reviewed again. The merge is pinned to the reviewed commit: a push after the review needs a new review. A result that opens with `DEGRADED —` posts no receipt, so the merge stays refused.
     After a Publish fix round (the flow task keeps `sentToFix`, #162) the review is a re-check: it reads only the fix (`git diff <reviewed head>..<head>`) and the callers of what it changed, with the earlier findings. Codex answers closed or open per earlier id and reports any new finding the fix caused under a new id; the verdict counts the earlier findings still open plus the new ones. An answer that misses an earlier id or names an unknown one posts no receipt, like an unreadable review.
  4. CI wait: the checks of the pull request, with a time limit.
  5. Merge: `issuekit pr merge <PR#> --when-green --expect-head <pushed commit>`, only when the newest receipt of the head commit is a pass, "accepted" or "rejected".
  6. On the develop way, with How far `pull request to main opened` or later: the pull request `develop` → `main` (`issuekit pr <N> --head develop --base main`). With How far `merged to main`: its checks are watched and it is merged the same way. This pull request has no Codex review.
  7. Deploy check: `issuekit deploy-check`, only at the route's last point and with a deploy (`goLive: ci`).
  8. Cleanup: `issuekit cleanup --apply` in the main checkout, judged by what is left, not by the exit code.
- `[code]` The tool answers with one of five words, and moves the issue on the board itself:
  - `PUBLISHED`: every part ran. The issue moves to the exit in "Next".
  - `FINDINGS`: the first answer to a review with P0/P1 findings on a head (#162). Nothing moves and no fix round is spent. It lists each P0/P1 with its id. Dispatch the `senior-analyst` (never the author) to judge them; it rejects one only with `mcp__ui__reject_finding` (kind `not-caused` or `cannot-happen`, a reason, a `path:line` of the reviewed commit). Then call the tool again, which routes once:
    - a rejected P0 not yet answered by the owner → it waits for the owner (`WAITING`); nothing moves;
    - else a finding still open → `BACK TO FIX` with only the open findings, the rejected ones named as rejected (one fix round);
    - else (every P0/P1 rejected) → the tool posts a "rejected" receipt for that commit, naming the rejected ids, and goes on to CI and the merge in the same call. A push after the review needs a new review: a rejection never reaches another commit.
  - `BACK TO FIX`: a P0 or P1 finding of the review (after `FINDINGS`, the open ones only), or a failed CI check. The issue moves to Fix (one fix round of the fix budget). After the fix, call the tool again.
  - `STOPPED`: a P0 or P1 finding of the review when the fix budget is used. The issue goes to Waiting for the owner, and his card opens (below). Stop there.
  - `BLOCKED`: a part no step can repair (a refused push or merge, a CI run cancelled or past its time limit, a deploy run undecided). The issue keeps a record of the refusal text and the head commit (`ui/server/features/tasks/flow-blocked.js`). The same refusal on the same head commit is not run again, and the tool answers "Nothing changed". A new commit clears it. A wait that ran out (CI, deploy run) may be called again. When GitHub still shows an old head after the 2-minute wait (`pr-head-time-limit`), nothing is reviewed or merged; the answer names the pushed commit and the last head read, and the session may call the tool again without the owner. For any other refusal the owner says retry: `retry: true`.
- `[code]` The pull request conflicts with its base (BLOCKED with `mergeable=CONFLICTING`): run `issuekit pr update <PR#> --resolve`. It merges the base into the branch in the issue's worktree, generates a conflicted library index again from its records, and commits the merge. When it lists other conflicted files, resolve them there, `git add` each, and run it again. Then call the tool again: it pushes the new head and reviews it.
- `[judgment]` A BLOCKED answer is told to the owner once, in the tool's words. No retry, no move, no card. The one exception is `pr-head-time-limit` (GitHub did not show the pushed commit in time): the session may call publish again. Waiting for the owner is for a decision that is the owner's, never for a tool refusal.
- `[code]` A merge typed by hand in a project session is refused, with a text that names the publish tool.

## The fix budget used at Publish

- `[code]` The tool keeps the review's findings on the issue's flow task before it moves the issue to Fix. When the fix budget is used, the move is refused and the issue goes to Waiting for the owner.
- `[code]` The owner's card shows the counts of findings, the commit and the complete text of the review. It has two answers:
  - "Merge as it is": the server checks that the pull request still has that commit and that review. It posts an "accepted" receipt for that commit on the pull request, closes the card and returns the issue to Publish. The next publish call does not review that commit again and goes on to the merge.
  - "One more fix round": the issue goes to Fix with one more round in its budget. The kept review is cleared.
- `[code]` The server posts the "accepted" receipt, on the owner's pick. No agent posts it.
- `[code]` When the pull request has a new commit, or the review changed since the card was made, nothing is accepted. The card is closed with that reason, the kept review is cleared and the issue returns to Publish. The next publish call reviews the current commit, and opens a new card if it still finds serious problems.
- `[code]` Words the owner types on the card move nothing. The card stays open with its findings.
- `[judgment]` The findings reach the owner on the card. Do not retype them in chat, and do not ask the owner in chat what to do. Wait for his answer on the card.
- `[code]` The tool compares the move with the "How far" line (`issuekit push-check` and `issuekit pr merge` do the same). A STOP → the part does not run. Only the owner changes the line. With `github.noAgentPush` the flow never enters Publish: the issue waits in Ready, not published for the owner's push.
- `[code]` A `git push` or a merge is held by the project's approvals (`policy.push`, `policy.merge`), not by the contract. The tool does not skip them.
- `[code]` The push has one of two routine shapes: `git push <remote> <branch>`, or `cd <absolute path of a checkout of the project> && git push <remote> <branch>`. No force, no tags, no other chained command. A routine push of the push lane that does not reach the deploy branch, inside the How far line, runs with no card.
- `[code]` Two layers check a push: the project server's permission gate and the hook. The hook cannot name the agent that runs the command. So both agree on the push's target and on the How far line; only the server checks that the agent is the push lane.
- `[code]` A push that lands on `main` follows the project's push setting (ask, or allow). A push prompt says a board approval does not reach the check (`ui/lib/consequential.js:66-67`). Approve in the prompt, or stop. This is a trial: we try it first, and we evaluate later whether a board approval should count.
- `[code]` While the project is paused, the tool refuses and runs nothing.
- `[judgment]` A problem is flagged, never fixed here. A dirty tree is flagged and not touched.
- `[judgment]` The pull request carries the before and after evidence, and what the Design said about undoing the change. It says `Refs #N`, never Closes.
- `[judgment]` Never deploy by hand. Deploy is the project's CI after the push.
- `[check]` The change has a migration → it reaches production the way the confirmed Design said, with no new question to the owner. With a deploy (`goLive: ci`), check that the run applied it before the code. With `goLive: none` there is no run: check it the way the Design's Deploy line names. Not applied → a blocker: state Waiting for the owner, with the step that is missing. Never a question about what to do.
- `[check]` With a deploy (`goLive: ci`), after a push or merge to `main`, the deploy check reports which step failed, if one did. With `goLive: none` there is no run to watch. "Merged" is not "shipped": the run that finished must be the one of this change.
- `[code]` Cleanup lists every worktree, local branch and origin branch, each merged, not merged, or kept with its reason (`cmdCleanup` in `ui/server/cli/issuekit-cleanup.js`). The tool runs it after the first merge on a pull-request way, and after the push on `push-to-main`.
- `[code]` Cleanup also lists the main checkout (`mainCheckoutSection` in `ui/server/cli/issuekit-cleanup.main.js`). `--apply` fast-forwards it to `origin/<main>`, or restores its leftover changes first, only when each file's content is in `origin/<main>`'s history (`proveWhy` in `ui/server/cli/issuekit-cleanup.main.js`). A file that is not there is kept, and cleanup names why, for example `nowhere in the history of <sha>`. Before a restore it copies the leftover changes to a backup folder and prints `backup: <path>`. The fast-forward never overwrites an ignored file. When git refuses the merge, cleanup stops and lists the paths. Otherwise it keeps the checkout and names the reason.
- `[code]` `--apply` removes only local branches and clean worktrees whose exact commit is proven inside `main`; it keeps the worktree it runs in. The step ends with the leftover list. Report anything left.
- `[code]` GitHub removes the remote branch at merge, by the repo setting `delete_branch_on_merge`. Cleanup only lists remote branches. When the setting is off, it prints the command to turn it on (`deleteOnMergeLine` in `ui/server/cli/issuekit-cleanup.js`). Run it only with the owner's approval.
- `[code]` On the develop way with How far `merged`, the work branch and its worktree stay, named "kept until it reaches main". Cleanup removes only work proven inside `main`.
- `[judgment]` Keep the issue open. If the project closes issues automatically on deploy, say so before the push: only Proof may close it.
- `[judgment]` A terminal session with no project server has no `publish` tool and no board. There the verbs are typed in this order: `issuekit push-check`, the push it prints, `issuekit pr <N>`, the codex tool with `kind:"pr-review"`, `issuekit pr merge <PR#> --when-green`, `issuekit deploy-check`, `issuekit cleanup --apply`.

## Next

- `[code]` The `publish` tool picks the exit (`exitOf` in `ui/server/mcp-tools/publish-tool.js`). How far is the route's last point (what lands on `main`) → Waiting for the proof → Proof. Any earlier stop → Ready, not published.

- `[code]` Publish expects what the stop reaches (`ui/server/features/tasks/publish-check.js:152-176`): nothing at `no commit` or `commit`; a push under `push-to-main` is the landing on `main`. The move to Waiting for the proof is refused until:
  - on a pull-request way, the newest pull request citing `#N` into the target branch is merged (`merged` or later); under `push-to-main` there is no pull request: a `main` commit whose subject cites `(#N)` is enough;
  - for the route's last point with a deploy (`goLive: ci`), the CI run of the landing commit is green: the merge commit of the pull request into `main`; on the develop way, of the `develop` → `main` pull request; under `push-to-main`, the newest `main` commit that cites `(#N)`. With `goLive: none`, landing on `main` is enough, no run;
  - the branch and the worktree are gone (not on the develop way with `merged`), and the main checkout is level with the remote `main` (`git rev-parse main` equals `git rev-parse origin/main`): a push from a worktree leaves it behind until `issuekit cleanup --apply` fast-forwards it.
- `[code]` The refusal names what is missing.
- `[code]` A run that is still running: the deploy check waits for it once. A run still undecided after that is a BLOCKED answer; a later call of the tool checks it again.
- `[code]` `issuekit deploy-check` reads the run of the exact head commit of the deploy branch, not the last completed run.
