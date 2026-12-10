# Publish

Agent: `senior-analyst` with the push skill. Never the agent that wrote the code. Job: send the change as far as the contract allows, through the project's own path. Nothing here closes the issue. In a project with `github.noAgentPush` no agent pushes: see `plugin/docs/process/project-github.md`.

## Do

- `[judgment]` Read the "How far" line of the contract: a stop point of the route (no commit, commit, push, pull request opened, merged, and on the develop way pull request to main opened, merged to main). What each means in this project: `plugin/docs/process/ways-of-working.md`.
- `[judgment]` A move counts with what it sets off by itself. Anything that lands on `main` is the last point of the route: a push to `main`, or a merge into `main`. It needs the approval of a deploy.
- `[code]` `issuekit push-check` and `issuekit pr merge` compare the move with the "How far" line. A STOP → state Ready, not published. Only the owner changes the line. With `github.noAgentPush` the flow never enters Publish: the issue waits in Ready, not published for the owner's push.
- `[judgment]` On a pull-request way (`pr-into-main`, `pr-into-develop`), How far `merged` or later: the orchestrator runs `issuekit pr merge <PR#> --when-green` itself. The permission prompt of `policy.merge` is the only gate. Nobody asks the owner in chat or in a report.
- `[code]` Before the merge, Codex reviews the pull request: the codex tool with `kind:"pr-review"`, `issue`, and `cwd`: the worktree of the pull request's branch. It reads the pull request of that branch and its head commit, reviews the diff from the base to that commit, and posts its receipt on the pull request: the head commit and the verdict. The merge is pinned to the reviewed commit: a push after the review needs a new review. A P0 or P1 finding sends the issue back to Fix (one fix round of the fix budget). A result that opens with `DEGRADED —` posts no receipt and moves nothing, so the merge stays refused.
- `[judgment]` Stop `merged to main` on the develop way: the publisher opens a pull request `develop` → `main` (`gh pr create`). The orchestrator merges it with `issuekit pr merge <PR#> --when-green`.
- `[judgment]` A `git push` or a merge typed by hand is held by the project's approvals (`policy.push`, `policy.merge`), not by the contract. Use these commands.
- `[check]` One call to `issuekit push-check`, then obey it. Exit 1 → stop and quote its STOP lines. Exit 0 → run the one command it prints, exactly. With `github.noAgentPush` it prints the command for the owner to run, and the agent does not run it.
- `[code]` The push is a bare `git push <remote> <branch>`. No force, no tags, no chained commands.
- `[code]` A push that lands on `main` follows the project's push setting (ask, or allow).
- `[judgment]` A problem is flagged, never fixed here. A dirty tree is flagged and not touched.
- `[judgment]` The pull request carries the before and after evidence, and what the Design said about undoing the change. It says `Refs #N`, never Closes.
- `[judgment]` Never deploy by hand. Deploy is the project's CI after the push.
- `[check]` The change has a migration → it reaches production the way the confirmed Design said, with no new question to the owner. With a deploy (`goLive: ci`), check that the run applied it before the code. With `goLive: none` there is no run: check it the way the Design's Deploy line names. Not applied → a blocker: state Waiting for the owner, with the step that is missing. Never a question about what to do.
- `[check]` With a deploy (`goLive: ci`), after a push or merge to `main`, watch the run and report which step failed, if one did. With `goLive: none` there is no run to watch. "Merged" is not "shipped": check that the run that finished is the one of this change.
- `[code]` A push prompt says a board approval does not reach the check (`ui/lib/consequential.js:67`). Approve in the prompt, or stop. This is a trial: we try it first, and we evaluate later whether a board approval should count.
- `[code]` After a merge on a pull-request way, and after the push on `push-to-main`, run `issuekit cleanup` from the main checkout (`cmdCleanup` in `ui/server/cli/issuekit-cleanup.js`). It lists every worktree, local branch and origin branch, each merged, not merged, or kept with its reason. `issuekit pr merge` prints it as the next step (`cmdPrMerge` in `ui/server/cli/issuekit-plumb.js`).
- `[code]` After a merge, run the board move that `issuekit pr merge` prints, in the same turn. Ask the flow with op `next`, then make the move with op `flow`.
- `[code]` `issuekit cleanup` also lists the main checkout (`mainCheckoutSection` in `ui/server/cli/issuekit-cleanup.main.js`). `--apply` fast-forwards it to `origin/<main>`, or restores its leftover changes first, only when each file's content is in `origin/<main>`'s history (`proveWhy` in `ui/server/cli/issuekit-cleanup.main.js`). A file that is not there is kept, and cleanup names why, for example `nowhere in the history of <sha>`. Before a restore it copies the leftover changes to a backup folder and prints `backup: <path>`. The fast-forward never overwrites an ignored file. When git refuses the merge, cleanup stops and lists the paths. Otherwise it keeps the checkout and names the reason.
- `[code]` Then run `issuekit cleanup --apply`. It removes only local branches and clean worktrees whose exact commit is proven inside `main`; it keeps the worktree it runs in. The step ends with the leftover list. Report anything left.
- `[code]` GitHub removes the remote branch at merge, by the repo setting `delete_branch_on_merge`. Cleanup only lists remote branches. When the setting is off, it prints the command to turn it on (`deleteOnMergeLine` in `ui/server/cli/issuekit-cleanup.js`). Run it only with the owner's approval.
- `[code]` On the develop way with How far `merged`, the work branch and its worktree stay, named "kept until it reaches main". Cleanup removes only work proven inside `main`.
- `[judgment]` Keep the issue open. If the project closes issues automatically on deploy, say so before the push: only Proof may close it.

## Next

Went live → state Waiting for the proof → Proof. Not allowed further → state Ready, not published.

- `[code]` Publish expects what the stop reaches (`ui/server/features/tasks/publish-check.js:154-181`): nothing at `no commit` or `commit`; a push under `push-to-main` is the landing on `main`. The move to Waiting for the proof is refused until:
  - on a pull-request way, the newest pull request citing `#N` into the target branch is merged (`merged` or later); under `push-to-main` there is no pull request: a `main` commit whose subject cites `(#N)` is enough;
  - for the route's last point with a deploy (`goLive: ci`), the CI run of the landing commit is green: the merge commit of the pull request into `main`; on the develop way, of the `develop` → `main` pull request; under `push-to-main`, the newest `main` commit that cites `(#N)`. With `goLive: none`, landing on `main` is enough, no run;
  - the branch and the worktree are gone (not on the develop way with `merged`), and the main checkout is level with the remote `main` (`git rev-parse main` equals `git rev-parse origin/main`): a push from a worktree leaves it behind until `issuekit cleanup --apply` fast-forwards it.
- `[code]` The refusal names what is missing.
- `[code]` A run that is still running: watch it until it ends, then ask for the move again.
- `[code]` `issuekit deploy-check` reads the run of the exact head commit of the deploy branch, not the last completed run.
