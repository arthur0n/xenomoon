# Publish

Runner: in a project session the orchestrator calls the `publish` tool and the code does the work. In a terminal session with no project server: `senior-analyst` with the push skill, never the agent that wrote the code. Job: send the change as far as the contract allows, through the project's own path. Nothing here closes the issue. In a project with `github.noAgentPush` no agent pushes: see `plugin/docs/process/project-github.md`.

## Do

- `[judgment]` Read the "How far" line of the contract: a stop point of the route (no commit, commit, push, pull request opened, merged, and on the develop way pull request to main opened, merged to main; on a project that deploys through CI, `go live` after the point that lands on `main`). What each means in this project: `plugin/docs/process/ways-of-working.md`.
- `[judgment]` A move counts with what it sets off by itself. Anything that lands on `main` is the route's landing point: a push to `main`, or a merge into `main`. The landing point needs the approval of a deploy.
- `[code]` In a project session the step is one call: the `publish` tool (`mcp__ui__publish`, with `issue`), made once when the issue is at Publish. The orchestrator never types the push, the pull request, the review or the merge.
- `[code]` A question to the owner about an issue (`mcp__ui__ask`, `mcp__ui__form`, `mcp__ui__design`) is refused while one of its open pull requests has an unresolved review comment without both verdicts (fresh agent and Codex; with Codex off, two separate Claude reviewer runs) at the pull request's head; `mcp__ui__pr_comments` (with `issue`) builds the list: paste it, then ask.
- `[code]` The tool runs these parts in this order, as the way of working and the "How far" line allow, and stops at the first that fails.
  1. Push, with the security review of the exact commit before it (`plugin/docs/process/security-review.md`). A refusal is the block `security-review`: it is retryable and does not go to Fix by itself.
  2. Pull request. A merged pull request is never reused for new commits: a repair after a merge gets its own new pull request.
  3. Review of the pull request, pinned to the pushed commit. A push after the review needs a new review. A result that opens with `DEGRADED —` posts no receipt, so the merge stays refused.
     After a Publish fix round the review is a re-check: it reads only the fix and the callers of what it changed, with the earlier findings.
  4. CI wait, then the merge of the reviewed commit.
     A pull request the owner merged by hand at the reviewed commit is not judged by its checks: the CI wait reads "done", with the line "pull request #N is already merged at this commit; its checks do not count", and the merge is already done.
     The CI wait asks this first, and again after every end that is not ok. A red check on a pull request still open goes to Fix, as before.
     A pull request merged at another commit stops at the merge: BLOCKED `merge-other-commit`. A sub-agent brings that commit into the issue's folder, then publish is called again and the new head is reviewed.
     A merge by hand never replaces the review. The issue goes on only when a review let that exact commit through; else the review runs first.
     With no work folder left, in one repo or several: the merged commit is fetched and reviewed in a temporary folder. Its findings answer FINDINGS. With no folder nobody judges them: call publish again, and they go to Fix.
     An adopted pull request is one the owner picked from the open pull requests on the card. Merged by hand, it is reviewed the same way, and its checks and merge count as done. A closed one is dropped.
     A serious finding after a hand merge: Fix, then a new pull request that names the issue, then the adopt card from Fix. The owner's pick replaces the adopted list.
  5. On the develop way, with How far `pull request to main opened` or later: the pull request `develop` → `main`. With How far `merged to main` it is reviewed before its merge. Serious findings never go to Fix: the issue waits for the owner, whose card has two answers, "Merge as it is" (the next publish call merges it) or "Do not merge" (the issue goes to Ready, not published). A decline holds for every issue until a newer acceptance of that commit or a new commit on `develop`.
  6. Deploy check, only at `go live` (a route with a deploy, `goLive: ci`). The tool waits on the run that carries the issue's landing commit.
     No run yet: it reads again for up to 90 s, because the push run may still be starting.
     Still no run: it starts the deploy workflow once, with `deployInputs` of `.issuekit.json` as inputs, and waits on that run.
     `deployInputs` must be an object of strings, `{}` when the workflow needs no inputs. Otherwise the answer is BLOCKED `deploy-no-inputs`: the owner sets it, then repeats the call on his word: `retry: true`.
     At most one start per call. A run that deploys nothing is BLOCKED `deploy-unsettled`.
  7. Cleanup.
- `[code]` The call answers `STARTED` at once and the publish runs in the background (#345). Its result comes later as its own message in the chat, with one of the words below. Do other work meanwhile; never call publish again to look. A second call for the same issue, from any chat, is refused with since when the first runs and at which part. The publish shows in every open chat's running list with "part N of M" of the security review (M: the parts still to review) and a stop button. `stop: true` (or the button) ends it: nothing new starts and the issue stays at Publish. One exception: a push or merge already on its way is not cut. It ends within 60 s, and the answer says landed, not landed or not known. A test or deploy run already started on GitHub goes on.
- `[code]` More than 50 parts to review: the issue waits for the owner from Publish, his card asks "Review all N parts" or "Do not review now". His answer comes back to you: on yes call publish again; on no the issue is at Ready, not published.
- `[code]` The result moves the issue on the board itself, with one of five words:
  - `PUBLISHED`: every part ran. The issue moves to the exit in "Next". A WARNING line names what cleanup left; it is also in the task's note on the board.
  - `FINDINGS`: the first answer to a review with P0/P1 findings on a head (#162). Nothing moves and no fix round is spent. It lists each P0/P1 with its id. Dispatch a foreground `senior-analyst` (never the author) to judge them; it rejects one only with `mcp__ui__reject_finding` (kind `not-caused` or `cannot-happen`, a reason, a `path:line` of the reviewed commit). Then call the tool again, which routes once:
    - a rejected P0 not yet answered by the owner → `WAITING`: the issue goes to Waiting for the owner, with one card per rejected P0 ("Rejection stands" or "Fix it"). Stop there; the last answer comes back to you;
    - else a finding still open → `BACK TO FIX` with only the open findings;
    - else (every P0/P1 rejected) → the tool goes on to CI and the merge in the same call. A rejection never reaches another commit.
  - `BACK TO FIX`: a P0 or P1 finding of the review (after `FINDINGS`, the open ones only), a failed CI check, a pull request that conflicts with its base (below), or a failed deploy run of the issue's landing commit. The issue is at Fix. After the fix, call the tool again.
  - `STOPPED`: a P0 or P1 finding of the review when the PR review count is used. The issue goes to Waiting for the owner, and his card opens (below). Stop there. Also a refused push after 2 failed tries (below).
  - `BLOCKED`: a part no step can repair. The answer says when to call again. The session repeats the call by itself only when the answer says "the owner's retry is not needed". Any other blocked answer is repeated on the owner's word: `retry: true`. Without it, the same refusal on the same head commit can answer "Nothing changed"; a new commit clears it. A push refused by git or issuekit is the agent's own work: at "BLOCKED at push (try 1 of 2)" the session repairs the cause it names and calls the tool again, without the owner. After 2 failed tries the answer is "STOPPED at push after N failed tries" with one line naming the fault; the next call runs the push again.
- `[code]` A pull request that conflicts with its base goes back to Fix (`BACK TO FIX`), with the command `issuekit pr update <PR#> --resolve`. It merges the base into the branch and commits the merge. When it lists conflicted files, resolve them there, `git add` each, and run it again. Then call the tool again. The owner does not retry it.
- `[code]` The branch needs the base and has no pull request yet: the session runs `issuekit branch update <N>`, with no card for the owner. Conflicts work as above. A typed `git commit` stays refused. Both commands refuse while a base repo update is in progress; `issuekit commit <N>` finishes that update first. Then call publish, as above.
- `[judgment]` Any other BLOCKED answer than one that says "the owner's retry is not needed" is told to the owner once, in the tool's words. No retry, no move, no card. A push STOPPED after 2 tries is told to the owner in its one fault line; his retry is not needed. Waiting for the owner is for a decision that is the owner's, never for a tool refusal.

## The PR review count used at Publish

- `[code]` When the count is used, the owner's card shows the review. It has two answers:
  - "Merge as it is": the issue returns to Publish. The next publish call does not review that commit again and goes on to the merge.
  - "One more fix round": the issue goes to Fix with one more round in its PR review count.
- `[code]` The server posts the "accepted" receipt, on the owner's pick. No agent posts it.
- `[code]` When the pull request has a new commit, or the review changed since the card was made, nothing is accepted: the card is closed and the issue returns to Publish. The next publish call reviews the current commit.
- `[code]` Words the owner types on the card move nothing. The card stays open with its findings.
- `[judgment]` The findings reach the owner on the card. Do not retype them in chat, and do not ask the owner in chat what to do. Wait for his answer on the card.
- `[code]` The tool compares the move with the "How far" line. Only the owner changes the line. With `github.noAgentPush` the flow never enters Publish: the issue waits in Ready, not published for the owner's push.
- `[judgment]` A problem is flagged, never fixed here. A dirty tree is flagged and not touched.
- `[judgment]` The pull request carries the before and after evidence, and what the Design said about undoing the change. It says `Refs #N`, never Closes.
- `[judgment]` Never deploy by hand. Deploy is the project's CI after the push.
- `[check]` The change has a migration → it reaches production the way the confirmed Design said, with no new question to the owner. With a deploy (`goLive: ci`), check that the run applied it before the code. With `goLive: none` there is no run: check it the way the Design's Deploy line names. Not applied → a blocker: state Waiting for the owner, with the step that is missing. Never a question about what to do.
- `[check]` With a deploy (`goLive: ci`), `issuekit deploy-check <issue#>` prints deployed, waiting or failed. With `goLive: none` there is no run to watch. "Merged" is not "shipped": the deploy must contain this change's landing commit. A green run whose deploy jobs were skipped is not a deploy.
- `[code]` Cleanup removes local work only when it is proven inside `main`, and on origin only the issue's own branch, pushed and merged by this same call. The step ends with the leftover list. Report anything left. A leftover worktree and local branch with no work outside the merged pull request are removed by the step itself; one that stays (locked, or with tracked files git was told not to check) is a WARNING line, and the issue moves on. Any other leftover is BLOCKED. When it prints the command to turn on `delete_branch_on_merge`, run it only with the owner's approval.
- `[code]` On the develop way with How far `merged`, the work branch and its worktree stay, named "kept until it reaches main".
- `[judgment]` Keep the issue open. If the project closes issues automatically on deploy, say so before the push: only Proof may close it.
- `[judgment]` A terminal session with no project server has no `publish` tool and no board. There the verbs are typed in this order: `issuekit security-review`, `issuekit push-check`, the push it prints, `issuekit pr <N>`, the codex tool with `kind:"pr-review"`, `issuekit pr merge <PR#> --when-green`, `issuekit deploy-check <issue#>`, `issuekit cleanup --apply`.

## Next

- `[code]` The `publish` tool picks the exit. How far is the route's last point → Waiting for the proof → Proof. The last point is `go live` on a project that deploys through CI, else the landing point (what lands on `main`). Any earlier stop → Ready, not published.

- `[code]` A refused move to Waiting for the proof names what is missing.
- `[code]` At the landing point of a project that deploys through CI, Publish ends at the merge: the exit is Ready, not published, with the sentence "The change is on main and goes out with the next scheduled deploy."
- `[code]` When the tool is called again later for that issue and it is deployed, the exit is Waiting for the proof. The two calls: `mcp__ui__tasks` with `{op:"flow", issue:N, to:"publish"}`, then `publish` with `{issue:N}`.
- `[code]` The tool's last answer says "Start the proof now" only when the issue reached Waiting for the proof. Then move it to Proof and run the proof on the merged work, with no question (`proof.md`).
