# Proof

Agent: `uat-runner`. Job: confirm it works in production, as the Design's proof line says (the `Proof:` line of the contract when there is no Design). Only Proof delivers an issue to DONE (an issue closed on GitHub before Contract also reaches Done, but that early close is no delivery: README.md). Done has one exit, Proof failed, below.

## Do

- `[judgment]` Name the lane skill in the brief to the `uat-runner`.
- `[judgment]` Run the line of the Design that starts `For this change, prove it works with`. An issue that came from Contract straight to Proof has no Design: run what the `Proof:` line of the contract says, with the detail the confirmed contract names. A look at a named page through the browser is one way, the project's own test script is another. It is evidence, not an agent's word.
- `[judgment]` The agent cannot run the Design's line (no browser, no running app, no script)? It closes on the offline proof: the checks it can run, result `works`, and the field `notRun` names what was not run. Not for coghatch: the owner confirms production there, with no offline close.
- `[judgment]` Read the project's `CLAUDE.md` acceptance command first. It overrides the defaults here.
- `[check]` Proof by script: run the project's own script only, with its limits already in the config (headless, one worker, no retries, timeouts). No limits → do not run.
- `[judgment]` Never assume an address or a port: take it from the detail the Design named (with no Design, the confirmed contract) or from the project's `CLAUDE.md`. None names it → the setup is not ready: name the missing thing. Never start the app yourself. Never type a password or automate a sign-in.
- `[judgment]` Proof by a look through the browser: use the project's Chrome profile. Its id is `browser.deviceId` in the `.xenomoon/settings.json` the gate reads: the nearest folder that has `.xenomoon/`, searching up from the session's folder, and inside a git worktree from the main checkout. Not a workspace folder above the repo. A missing or unconnected id is "setup not ready", named with its one-line fix, not a failed proof.
- `[judgment]` Keep two answers apart: the product is wrong, or the setup is not ready (app down, profile not connected, no script). A setup problem is not a failed proof: name the missing thing and its one-line fix.
- `[judgment]` Always give evidence: the step, what was expected, what was shown. A look at a page gives evidence this way. On success, name a real element you saw.
- `[judgment]` A hang: let the timeout end it. Never retry in a loop.
- `[check]` Check that what runs in production is this change, not an earlier run.

## An issue built outside the hub

- `[code]` The hub moved the issue to Proof when its commit landed on main. The turn that starts Proof gives the repository, the ref and the sha of that commit. If no session is open, the hub starts one; it sends the turn again 30 minutes later while the issue is still at Proof, and never to a session that is busy.
- `[check]` Prove it in a detached worktree at that sha: in `<repo>`, `issuekit worktree <N> --at <sha>` makes `<repo>-<N>-proof` (a typed git worktree add is refused). Run the checks there, never in the main checkout, which may hold other code. Remove the worktree when done with the `git -C <repo> worktree remove <folder>` it prints.
- `[judgment]` Check the work against the contract. Partial work is not "works".
- Works → the orchestrator writes the result, closes the GitHub issue and moves the issue to Done, with no question to the owner; the report says it. `[code]` Done is refused while a stored client record held on the flow is missing at the landed ref; land it on main, then close.
- `[code]` Does not work, or only part of it → Proof failed, as below.

## The answer

- `[code]` The orchestrator writes each proof result with `issuekit record <N> --kind proof --from-file <json|->`. `result` is `works`, `failed`, `setup not ready` or `none`. `[code]` A `failed` proof on a closed issue reopens the GitHub issue first, then writes the comment; no owner card. If GitHub cannot be read or the reopen fails, nothing is written: run it again. The first three take `step`, `expected` and `shown`; `setup not ready` also takes `missing`, the missing thing and its one-line fix. `works` also takes `notRun` (label "Not run"), the part of the Design's line that was not run; no other result takes it. `works` and `none` remove the evidence folder of the issue. On `failed` and `setup not ready`, long output goes with `--evidence-file`.
- Works → the `uat-runner` reports it with the evidence and closes nothing. The orchestrator writes the result, closes the issue and its flow task, and shows the owner's list of outside findings. DONE.
- Does not work → state Proof failed, on the same issue. No new issue. This holds after Done too: with the newest proof comment `failed`, Proof failed is the one exit from Done, whether the Done task is still on the board or already left it (a new task then starts at Proof failed). From there the ways on are Fix (not counted, never refused by the fix count) or Waiting for the owner. If the Design marked the rollback as safe and the contract allows it, roll back. In every case tell the owner.
- A failure seen live after a close on the offline proof: record `failed`; the issue is reopened on GitHub, then it goes to Proof failed, as above.
- The Design's line cannot be run → close offline, as in Do. An issue with no Design whose contract `Proof:` line cannot be run stays in Waiting for the proof. A generic check does not count.
- `Proof: none` → the issue takes the same moves as every issue: Publish, Waiting for the proof, Proof. No agent is dispatched. The orchestrator records `{"result": "none"}` (the text says "no proof, the owner's decision"), closes the issue and its flow task. DONE.
