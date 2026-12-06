# Publish

Agent: `senior-analyst` with the push skill. Never the agent that wrote the code. Job: send the change as far as the contract allows, through the project's own path. Nothing here closes the issue.

## Do

- `[judgment]` Read the "How far" line of the contract: pull request opened, merged, or go live. What each means in this project: `plugin/docs/process/ways-of-working.md`.
- `[judgment]` A move counts with what it sets off by itself. Anything that lands on `main` is `go live`: a push to `main`, or a merge into `main`. It needs the approval of a deploy.
- `[code]` `issuekit push-check`, `issuekit pr merge` and `issuekit promote` compare the move with the "How far" line. A STOP → state Ready, not published. Only the owner changes the line.
- `[judgment]` A `git push` or a merge typed by hand is held by the project's approvals (`policy.push`, `policy.merge`), not by the contract. Use these commands.
- `[check]` One call to `issuekit push-check`, then obey it. Exit 1 → stop and quote its STOP lines. Exit 0 → run the one command it prints, exactly.
- `[code]` The push is a bare `git push <remote> <branch>`. No force, no tags, no chained commands.
- `[code]` A push that lands on `main` follows the project's push setting (ask, or allow).
- `[judgment]` A problem is flagged, never fixed here. A dirty tree is flagged and not touched.
- `[judgment]` The pull request carries the before and after evidence, and what the Design said about undoing the change. It says `Refs #N`, never Closes.
- `[judgment]` Never deploy by hand. Deploy is the project's CI after the push.
- `[check]` The change has a migration → it reaches production the way the confirmed Design said, with no new question to the owner. Check that the run applied it before the code. Not applied → a blocker: state Waiting for the owner, with the step that is missing. Never a question about what to do.
- `[check]` After a push to `main`, watch the run and report which step failed, if one did. "Merged" is not "shipped": check that the run that finished is the one of this change.
- `[code]` A push prompt says a board approval does not reach the check (`ui/lib/consequential.js:54`). Approve in the prompt, or stop. This is a trial: we try it first, and we evaluate later whether a board approval should count.
- `[code]` After a merge, run `issuekit cleanup` from the main checkout (`cmdCleanup` in `ui/server/cli/issuekit-cleanup.js`). It lists every worktree, local branch and origin branch, each merged, not merged, or kept with its reason. `issuekit pr merge` prints it as the next step (`cmdPrMerge` in `ui/server/cli/issuekit-plumb.js`).
- `[code]` After a merge, run the board move that `issuekit pr merge` prints, in the same turn. Ask the flow with op `next`, then make the move with op `flow`.
- `[code]` `issuekit cleanup` also lists the main checkout (`mainCheckoutSection` in `ui/server/cli/issuekit-cleanup.main.js`). `--apply` fast-forwards it to `origin/<main>`, or restores its leftover changes first, only when each file's content is in `origin/<main>`'s history (`proveWhy` in `ui/server/cli/issuekit-cleanup.main.js`). A file that is not there is kept, and cleanup names why, for example `nowhere in the history of <sha>`. Before a restore it copies the leftover changes to a backup folder and prints `backup: <path>`. The fast-forward never overwrites an ignored file. When git refuses the merge, cleanup stops and lists the paths. Otherwise it keeps the checkout and names the reason.
- `[code]` Then run `issuekit cleanup --apply`. It removes only local branches and clean worktrees whose exact commit is proven inside `main`; it keeps the worktree it runs in. The step ends with the leftover list. Report anything left.
- `[code]` GitHub removes the remote branch at merge, by the repo setting `delete_branch_on_merge`. Cleanup only lists remote branches. When the setting is off, it prints the command to turn it on (`deleteOnMergeLine` in `ui/server/cli/issuekit-cleanup.js`). Run it only with the owner's approval.
- `[judgment]` Keep the issue open. If the project closes issues automatically on deploy, say so before the push: only Proof may close it.

## Next

Went live → state Waiting for the proof → Proof. Not allowed further → state Ready, not published.
