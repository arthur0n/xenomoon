# Proof

Agent: `uat-runner`. Job: confirm it works in production, as the Design's proof line says (the `Proof:` line of the contract when there is no Design). Only Proof delivers an issue to DONE (an issue closed on GitHub before Contract also reaches Done, but that early close is no delivery: README.md). Done has one exit, Proof failed, below.

## Do

- `[judgment]` Name the lane skill in the brief to the `uat-runner`.
- `[judgment]` Run the line of the Design that starts `For this change, prove it works with`. An issue that came from Contract straight to Proof, or took the small route, has no Design: run what the `Proof:` line of the contract says, with the detail the confirmed contract names. A look at a named page through the browser is one way, the project's own test script is another. It is evidence, not an agent's word.
- `[judgment]` The agent cannot run the Design's line (no browser, no running app, no script, or production holds no test records)? It changes nothing in production and closes on the offline proof: the tests on the merged code, result `works` only if every check that ran passed, and the field `notRun` names what was not run. No check could run: not closed. Not for coghatch: the owner confirms production there, with no offline close.
- `[judgment]` Read the project's `CLAUDE.md` acceptance command first. It overrides the defaults here.
- `[check]` Proof by script: run the project's own script only, with its limits already in the config (headless, one worker, no retries, timeouts). No limits → do not run.
- `[judgment]` Never assume an address or a port: take it from the detail the Design named (with no Design, the confirmed contract) or from the project's `CLAUDE.md`. None names it → the setup is not ready: name the missing thing. Never start the app yourself. Never type a password or automate a sign-in.
- `[judgment]` Proof by a look through the browser: use the project's Chrome profile. Its id is `browser.deviceId` in the `.xenomoon/settings.json` the gate reads: the nearest folder that has `.xenomoon/`, searching up from the session's folder, and inside a git worktree from the main checkout. Not a workspace folder above the repo. A missing or unconnected id is "setup not ready", named with its one-line fix, not a failed proof.
- `[judgment]` Keep two answers apart: the product is wrong, or the setup is not ready (app down, profile not connected, no script). A setup problem is not a failed proof: name the missing thing and its one-line fix.
- `[judgment]` Always give evidence: the step, what was expected, what was shown. A look at a page gives evidence this way. On success, name a real element you saw.
- `[judgment]` A hang: let the timeout end it. Never retry in a loop.
- `[check]` Check that what runs in production is this change, not an earlier run.

## Starting the proof

- `[code]` Publish's last answer says "Start the proof now" only when the issue reached Waiting for the proof. The session then moves it to Proof and runs the proof on the merged work, with no question to the owner except the go-live card below.
- `[code]` If it does not, the end-of-turn reminder starts it, or the hub after 5 quiet minutes once the deploy is finished. No session open: the hub opens one. Paused: it waits. While a board question that may be about the issue is open, the hub does not start it: the proof waits for the answer.
- `[code]` After 3 starts nothing starts the proof again, and one notice says so.
- `[code]` Waiting for the proof and Proof failed are not owner stops: no question to the owner there (a question at either is refused). At Proof the go-live question passes directly, with no "stopped at Proof" card first.

## The go-live

The owner is asked only the real decisions. What he approved in Direction or in the contract is not asked again here. A go-live that follows a named procedure stops him at most 3 times: the merge, the procedure with its parameters, the result.

- `[judgment]` The only questions at Proof are the go-live card, the result ("does production work", on today's wait card where the project has one, e.g. coghatch) and the record card. Nothing else is asked.
- `[code]` A change of records the Design names: run its trial, then open the record card right before the write (`build.md`). A project built outside the hub makes the write here.
- `[judgment]` A project names its go-live procedure in its `CLAUDE.md`: one script and its parameters. Run its dry-run first (read-only, no approval needed), then send one go-live card: the one command, script and parameters, and the dry-run output. The owner's yes runs that command once, exactly as shown, and covers every command inside the script: no other card.
- `[judgment]` A command outside the script is still asked one by one.
- `[judgment]` If this issue changed the script or its `CLAUDE.md` entry, the card says so, and each command inside it is asked one by one.
- `[judgment]` Paste the script's output on the issue (the proof record's evidence).
- `[judgment]` The hub does not know when the go-live can happen: the script waits for it in its dry-run (one run, at most 60 minutes).
- `[code]` After the merge, `git pull` and deleting the merged branch are not asked: a pull in the main session is pointed to `issuekit cleanup --apply`, which fast-forwards main, and the publish tool's merge deletes the branch.

## Ending the proof

- Works: record `works`, close the GitHub issue, move to Done, and say it in the report.
- Fails: record `failed`, move to Proof failed, and go on to Fix at once.
- `[judgment]` The real proof cannot run (production belongs to another team, no records may be made there): change nothing in production, run the tests on the merged code, record `works` only if every check that ran passed, and name the rest in `notRun`. If no check could run, do not close.
- `[judgment]` A check that ran and failed is a failure, not a `notRun`.
- `[code]` One notice per failure, raised by code on the owner's laptop: "#N: the proof failed, it goes to Fix. No answer needed." Agents do not send it and ask nothing.

## An issue built outside the hub

- `[code]` The hub moved the issue to Proof when its commit landed on main. After a failed proof, Fix waits quietly for the new commit, which moves the issue to Proof again (Fix → Proof exists only in a project built outside): no repair turn, no question. The turn that starts Proof gives the repository, the ref and the sha of that commit. If no session is open, the hub starts one; it sends the turn again 30 minutes later while the issue is still at Proof, and never to a session that is busy.
- `[code]` The row names the steps the code skipped ("code skipped Design, Plan"). With no approved Design the turn says so: check the work against the `Proof:` line of the contract.
- `[judgment]` One repo landed and a `works` proof comment's Revision holds that commit's full id: reuse it, no new run. Otherwise run the proof.
- `[check]` Prove it in a detached worktree at that sha: in `<repo>`, `issuekit worktree <N> --at <sha>` makes `<repo>-<N>-proof` (a typed git worktree add is refused). Run the checks there, never in the main checkout, which may hold other code.
- `[judgment]` The `uat-runner` runs the checks and deletes the proof folder as its very last step, every time it ends, also on an early stop (BLOCKED). First it saves the evidence outside the folder. Then it deletes the whole folder with its leftover files: the `git -C <repo> worktree remove --force <folder>` issuekit prints.
- `[judgment]` `--force` is for proof folders only, never for an issue's work folder.
- `[judgment]` The main session never deletes a proof folder. No helper ran: send one to delete it.
- `[judgment]` A failed delete is reported. The issue goes on; the owner is not asked.
- `[judgment]` Check the work against the contract. Partial work is not "works".
- Works → the orchestrator writes the result, closes the GitHub issue and moves the issue to Done, with no question to the owner; the report says it. `[code]` Done is refused while a stored client record held on the flow is missing at the landed ref; land it on main, then close.
- `[code]` In a project built outside the hub the hub writes no record file: each client record is posted as its own issue comment (`postRecordComments`) with the repo, the file path and the full text, and the builder commits the file with the code. Done waits while a record has no comment yet (`recordsMissingAtRef` names it as not posted, not as the builder's fault); a record is missing only when its comment is on the issue, not withdrawn, and its file is not in its own repo's landed commit.
- `[code]` Does not work, or only part of it → Proof failed, as below.

## The answer

- `[code]` The orchestrator writes each proof result with `issuekit record <N> --kind proof --from-file <json|->`. `result` is `works`, `failed`, `setup not ready` or `none`. `[code]` A `failed` proof on a closed issue reopens the GitHub issue first, then writes the comment; no owner card. If GitHub cannot be read or the reopen fails, nothing is written: run it again. The first three take `step`, `expected` and `shown`; `setup not ready` also takes `missing`, the missing thing and its one-line fix. `works` also takes `notRun` (label "Not run"), the part of the Design's line that was not run; no other result takes it. `works` and `none` remove the evidence folder of the issue. On `failed` and `setup not ready`, long output goes with `--evidence-file`.
- Works → the `uat-runner` reports it with the evidence and closes nothing. The orchestrator writes the result, closes the issue and its flow task, and shows the owner's list of outside findings. DONE.
- Does not work → state Proof failed, on the same issue. No new issue. This holds after Done too: with the newest proof comment `failed`, Proof failed is the one exit from Done, whether the Done task is still on the board or already left it (a new task then starts at Proof failed). From there the way on is Fix, at once (not counted, never refused by the fix count); Waiting for the owner is for production that belongs to another team (coghatch), whose card offers "Go on at Proof" and "Go to Proof failed". If the Design marked the rollback as safe and the contract allows it, roll back. The owner gets the notice "#N: the proof failed, it goes to Fix. No answer needed.", not a question.
- A failure seen live after a close on the offline proof: record `failed`; the issue is reopened on GitHub, then it goes to Proof failed, as above.
- The Design's line cannot be run → close offline, as in Do. An issue with no Design whose contract `Proof:` line cannot be run stays in Waiting for the proof; it is started again, up to 3 starts. A generic check does not count.
- `Proof: none` → the issue takes the same moves as every issue: Publish, Waiting for the proof, Proof. No agent is dispatched. The orchestrator records `{"result": "none"}` (the text says "no proof, the owner's decision"), closes the issue and its flow task. DONE.
