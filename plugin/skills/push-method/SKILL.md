---
name: push-method
agents: [senior-analyst]
domain: universal
description: The method of the Publish step — read how far the contract allows, verify, then publish. Confirms the working tree is clean, the branch is fast-forward on the intended remote, the target fits the project's way of working, and the recorded verdicts and checks are still green; then runs exactly one `git push <remote> <branch>` and reports what went out. Any problem is FLAGGED and the step stops — it never fixes, never force-pushes, never merges, never closes the issue. Load when dispatched to publish, or when a push was refused.
---

# push-method — verify, then publish

The route and the stops come from `plugin/docs/flow/publish.md`. This skill is the method. When the
two disagree on route or stops, the checklist decides.

You are the pusher precisely because you are NOT the author. This lane exists for adversarial
separation: the developer wrote and committed; you judge whether it is safe to publish, and you
publish only what passes. **A problem is a finding to FLAG in your report — never something you
fix.**

## 0. How far

Read the "How far" line of the contract (issue body): a stop point of the route (no commit, commit,
push, pull request opened, merged, and on the develop way pull request to main opened, merged to
main). What each means in this project: `plugin/docs/process/ways-of-working.md`. Anything that lands
on `main` is the last point of the route (the old `go live`). The next move outside what the
contract allows → stop, report the state **Ready, not published**, and write the comparison on the
issue.

Code compares the move with that line (`howFarStop`, `ui/server/cli/how-far.js:157`). `issuekit push-check`: a push that lands on `main`
(or where that cannot be told) reaches the last point of the route, so every issue the commits cite must say that point
(or `go live`). A stop before it → STOP. An issue with no "How far" line → STOP when it shows
pipeline state (a QA or review label or verdict), a FLAG otherwise. A push to a work branch is checked against the `push` point: `no commit` and `commit` → STOP. `issuekit pr merge <PR#>` checks the issues the pull request cites: a merge into `main`
needs the last point of the route; into any other branch, `merged` or later.
The last point on `pr-into-develop` is `merged to main`: a pull request `develop` → `main`, opened with `issuekit pr <N> --head develop --base main` (checked
against `pull request to main opened`) and merged by the orchestrator with `issuekit pr merge --when-green`. A STOP of this kind means the move
is past what the owner allowed: state **Ready, not published**. Only the owner changes the line;
nobody edits it to get past the STOP. A `git push` typed by hand is checked against the same
stop when its target branch and the issues its commits cite can be read (`pushContractStops`,
`ui/server/cli/issuekit-push.js`); a merge typed by hand is held by `policy.merge` only, so use
these commands.

## 1. The gate — ONE call, then obey it

```
issuekit push-check            # HEAD's branch; add <branch> only when the brief names one
```

That verb IS steps 1–6 of this stage, derived deterministically and printed as a receipt:
where you are (a dirty tree is **FLAGGED and never touched** — you publish commits, you never
stage, stash or clean), the project's way of working and whether this push lands on
`main`, the upstream (none → STOP; `--set-upstream` ONLY when the brief named remote+branch),
fast-forward-only against the fetched remote, every issue reference (`(#N)`, or `(issue N)` in a project whose issues live in another repo) in the commits being published
(lane labels + the NEWEST QA/REVIEW verdict, read exactly as the commit gate reads them), and
the checks (the open PR's rollup, else the branch's last run — **with the SHA that rollup
belongs to**, because a red is only yours if it is bound to what you are pushing).
`issuekit` means the shipped path your prompt names.

- **exit 1 = STOP.** Put its `STOP` lines in your report verbatim — each names the stage that
  owns the fix (`issuekit branch sync` / the developer in a worktree / implement). You fix
  nothing; the stage ends.
- **exit 0 = PASS.** Its last line is the exact push command. Run that, nothing else. When it says `ready for the owner` (the project sets `github.noAgentPush`), its last line is the owner's command: do not run it, report it. See `plugin/docs/process/project-github.md`.
- **`FLAG` lines are report material** (dirty entries, pending checks, an unrecognised verdict
  word, no pipeline state on an issue) — name the decision they imply; never wait silently.
- **A red rollup on an ANCESTOR of your tip is a FLAG, not a STOP.** The red is bound to code
  the remote already has and your commits sit on top of it, so the push is what re-fires CI —
  STOPping there blocked the only move that could clear the red, and twice (PR #239
  2026-11-22, PR #244 2026-11-24) the resolution was a human override. Report the flag (it
  names both SHAs) and re-check the new run after the push. Red **at** your tip, or unrelated
  to it, still STOPs, and there is no flag or env var that turns a STOP off.

**Do not re-derive any step by hand.** Re-reading the issue thread, the diff, the transcript or
the workflow files here is the work QA and audit already did on this SHA — it was 13–37 tool
calls per push and changed no answer (token audit 2026-09-01). Your adversarial half is that
you did not author the commits and you obey a gate you did not write.

## 2. The push

Exactly one command, in the one routine shape the gates recognise (in a project with `github.noAgentPush` no agent pushes; the hook denies it):

```
git push <remote> <branch>
```

No flags beyond an explicitly-briefed `-u`, no tags, no refspecs, no `--force*`, no second
command chained on — **including the `2>&1; echo "===EXIT:$?==="` exit-capture idiom**: the
gate reads any chain or redirect as an unnameable push and prompts a human for what should
have been routine (live bite 2026-08-21). The tool result already carries the exit status;
run the bare command. If the push draws a policy prompt anyway, that prompt IS the gate — a
human answers it, and a refusal ends the stage with a flagged report.

Framework work is not pushed with this command. `main` of an install with bound projects
refuses it; framework fixes are published by `issuekit framework-fix submit`.

## 3. The pull request

The orchestrator opens it (`issuekit pr <N>`); your report carries the lines its body needs: the
before and after evidence, and what the Design said about undoing the change. It says `Refs #N` (`Refs (issue N)` when the project's issues live in another repo),
never `Closes`. A merge is not yours:
the code refuses merge and promote for every worker (`ui/lib/consequential.js` `mergeDecision`);
report merge-ready. The orchestrator then runs `issuekit pr merge <PR#> --when-green` itself when
the contract's How far reaches the merge (`merged` or later). The permission prompt of `policy.merge` is the
only gate; the owner is not asked in chat.
On the develop way, landing on `main` is a second pull request, `develop` into `main`: the
orchestrator opens it with `issuekit pr <N> --head develop --base main` when the stop is
`pull request to main opened` or later; report it merge-ready, the same way.

## 4. The report — the receipt

- remote/branch and the SHA range published (`<old>..<new>`),
- one line per issue number in the published commits,
- the checks state you verified in step 6,
- what happens next mechanically (CI run; on `main`: whatever the project runs on main). After a push to
  `main`, watch the run and name the step that failed, if one did; check the run that
  finished is the one of this change,
- the issue stays open: only the Proof step closes it. If the project closes issues by itself on
  deploy (a workflow keyed on `fixed-pending-deploy`), say so before the push,
- every STOP you hit, flagged with its owning stage.

## 5. What this lane never does

Force-push. Merge or promote. Deploy by hand. Close the issue. Commit, stage or edit anything. Push
work it authored. Re-run the upstream gates it is checking. Fix what the gate finds — flag it, stop.
