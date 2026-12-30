# Build

Agents: `developer` writes the code and its test. `tester` runs the checks and judges the test. Job: the code and its tests, one slice of the Design at a time, or the slices marked `together` at the same time. The change stays uncommitted.

## Built outside the hub

- `[code]` In a project whose `.xenomoon/settings.json` has `"build": "outside"`, an issue at Build waits quietly. There is no turn-end nudge, no card and no question about it, and a move to Waiting for the owner is refused. Stop; do not build, and do not move the issue.
- `[code]` The hub moves the issue to Proof by itself when its commit is on main. It looks at start and every 5 minutes; the commit cites the issue in the project's reference form. A commit made before the issue reached Plan counts too; the row then ends with "code skipped Plan". Nobody asks for it and nobody moves the issue by hand (`README.md`, "Work built outside the hub"). After a failed proof the issue waits quietly at Fix the same way: the new commit moves it to Proof, with no repair turn and no question.
- `[code]` In every other project the hub builds, and everything below holds as written.

## Before the first slice

- `[code]` The first act of Build is `issuekit worktree <N>`. It prints the worktree path, the branch and the pinned `origin` sha it started from. Work in that path. When it says `build in the main checkout`, work there: on the issue branch it switched to, or on `main` under `push-to-main`. A refusal is a blocker: report it, never work around it. Never type `git worktree add`; the gate refuses it.
- `[code]` In a project built in worktrees, an edit of the main checkout by a sub-agent is refused (`mainCheckoutEditDeny` in `ui/lib/main-checkout-edit.js`). Build in the worktree. The refusal is the gate working.
- `[judgment]` Read the project's `CLAUDE.md` commands and its conventions before you write, not after.
- `[code]` The base repo is named once per code repo (never the issue tracker repo), by the owner, through the ask tool with kind `base-repo` and `repo: "owner/name"` of the code repo. Ask it in Build like a setup question, when the work needs an update from a base repo; onboarding never asks it. The card's buttons are the addresses found (the workspace file, the git remote named `upstream`) and "No base repo". His typed words are Other: they are his answer and close the card, but they write nothing; only the owner's click writes `baseRepo` in `.xenomoon/settings.json`, and an agent never edits that file. Once answered it is not asked again (`ui/server/mcp-tools/ask-tool.base-repo.js`, `ui/server/cli/base-repo.js`).
- `[code]` The one way to take an update from a base repo is `issuekit branch update <N> --upstream`: it fetches the base repo's default branch once and merges it in the issue's tree (under push-to-main, in the main checkout, on main), and stops before the commit. Resolve the conflicts it lists, then run it again: a run again checks the saved update and does not fetch. With no base repo recorded it stops: never asked → ask the base-repo question; answered "No base repo" → an update is refused. Never type `git merge`, `git pull` or `git fetch` of the base repo (`ui/server/cli/issuekit-plumb.branch-update.upstream.js`).

## For each slice (developer)

- `[judgment]` Take the next slice of the Design, in its order. Build exactly what the Design says: the smallest change, reusing what exists.
- `[judgment]` Something is missing to deliver a line the Design already has (a file it did not name, a step in the project's workflow) → it is part of this work: do it, and name it first in your report.
- `[judgment]` The work would change what the Design decided (another approach, another behaviour, another table) → stop. State Waiting for the owner, with the Design line and the fact that breaks it. There is no third way: no way around it, and no question about something he cannot refuse.
- `[code]` From that stop the owner has two answers: on with Build, or back to Design. The wait card lists both with what each does: "Go on at Build" keeps every approval, "Back to Design" cancels the approved Design, its Codex attack and its slices. The move to Design is also open from Build directly on the owner's word. Either way the tool makes it only with `confirmed: true`, after the owner was told what it cancels. The fix rounds and the returns to Triage keep their count.
- `[check]` The test for the slice goes red without the code and green with it. A test that passes on the old code guards nothing.
- `[judgment]` Never weaken a check to go green: no skipped test, no disabled lint rule, no wider type.
- `[code]` A package change the approved Design names on its External line (name, exact version, kind) runs with no question. Use the exact flag (`-E`) and, for a dev one, the dev flag; no other flag.
- `[code]` Any other package change is refused for a worker. Open the owner's yes/no card with the tasks tool: `{ op: "flow", issue: <N>, to: "waiting-owner", package: { command: "<exact command>", cwd: "<folder>" } }`, the call the refusal names. His yes lets that command run in that folder while the issue stays at the step; his no refuses it.
- `[code]` In the main session, any other package change asks the owner at the install.
- `[judgment]` A schema change: generate the migration with the project's tool, read the SQL, ship it with the code. Never apply it by hand.
- `[code]` A change of records the Design's "DB" line names: run its trial first, right before the write. Then open the record card with the tasks tool: `{ op: "flow", issue: <N>, to: "waiting-owner", records: { count, trial, command, cwd, undo } }`. `trial` is the trial's output, `count` its number of records.
- `[code]` The command runs only after his "Yes, change them", exactly as the card shows it, while the issue stays at the step. After his No it stays refused.
- `[code]` A project built outside the hub: the builder does not run the command. The agent at Proof runs the trial, opens the card and makes the write.
- `[judgment]` No secrets, no `.env` values, no hand-edited generated files.
- `[judgment]` One builder per worktree. Different issues build in parallel, each in its own worktree. The main checkout is one worktree.
- `[judgment]` Slices the Design marks `together` are built at the same time by the builder and its helpers, in the same folder: the builder takes one, a helper each of the others. The mark is the Design's suggestion, not an order.
- `[code]` A builder starts a `developer` helper with no card (`plugin/hooks/allow-builder-helpers.sh`); the owner's pause refuses it. Agent depth is capped at 2, so a helper starts nobody (`ui/server/core/session-env.js`).
- `[judgment]` Only the builder runs `issuekit worktree <N>`. A helper works in the path its brief names and prepares nothing.
- `[judgment]` The builder names each helper's files in its brief. A file two slices need stays with the builder. A helper edits nothing outside its list.
- `[judgment]` Helpers run no project checks; their report says the checks are pending. When every helper is back, the builder runs the full checks once. The tester then marks each slice of the group.
- `[judgment]` The builder's Agent call is refused → it says so in its report, and the orchestrator starts the other developers itself, each with a separate file scope in its brief.
- `[judgment]` Slices not marked together are built in the Plan's order.

## After each slice (tester)

- `[check]` Run the project's own check commands for every package the slice touched. One green package does not cover another. Never a bare or global compiler.
- `[judgment]` The diff of the slice stays inside the Design lines the slice delivers. Something outside it → the first line of your report.
- `[code]` After the checks are green for a slice, the tester marks it finished with the tasks tool: `{ op: "flow", issue: <N>, slice: <n> }`. It works only while the issue is in Build and cannot add, remove or rename a slice.

## When it is red

- `[code]` Checks red after a slice → the tester marks it red with the tasks tool: `{ op: "flow", issue: <N>, slice: <n>, red: true }`. Fix once. The second red of the slice moves the issue to Waiting for the owner and opens his card with the red slice (`RED_LIMIT`, `markSliceRed` in `ui/server/features/tasks/design-record.js`). The reds count per slice, apart from the fix rounds.

## On the small route

- `[code]` Build opens only once the issue has its Contract record. With none, or when the issue cannot be read, Contract → Build is refused.
- `[judgment]` There is no Design. Build works from the contract and the Triage record, as one piece.
- `[judgment]` The report names the unit test, or says why there is none.
- `[code]` A `unitTest` entry of the QA and Review records names a test file (a `.test.` file, or one under `tests/` or `__tests__/`).
- `[code]` Or it is `none — <why>`. Any other file is refused.
- `[code]` There are no slices. Checks red → the tester sends `{ op: "flow", issue: <N>, red: true }`, with no slice, only at Build. Fix once. The second red moves the issue to Waiting for the owner and opens his card. A slice number is refused.
- `[code]` Build to Review asks no slices.

## Report

- `[code]` A builder in the background writes its report file last, the `gate:` line first, and answers only `<path> — gate PASS` or `gate FAIL`.

## Before leaving Build

- `[code]` Run the library tool (`mcp__ui__library`) with action `land` and the issue. It writes the issue's stored records (the Design's client decisions to keep, the records held on the issue) into the worktree's `docs/library/`. It can run again.
- `[code]` The move from Build to Review is refused while a stored record is not landed. An issue with no worktree: `land` refuses and names `issuekit worktree <N>`.

## Next

More slices → the next slice. None left → `land`, then Review.

- `[code]` The tasks tool refuses the move from Build to Review while a slice is open, and names the open slices. An issue with no approved Design on record is refused too; the refusal names the way: Waiting for the owner, then Design.
