# Build

Agents: `developer` writes the code and its test. `tester` runs the checks and judges the test. Job: the code and its tests, one slice of the Design at a time. The change stays uncommitted.

## Built outside the hub

- `[code]` In a project whose `.xenomoon/settings.json` has `"build": "outside"`, an issue at Build waits quietly. There is no turn-end nudge, no card and no question about it, and a move to Waiting for the owner is refused. Stop; do not build, and do not move the issue.
- `[code]` The hub moves the issue to Proof by itself when its commit is on main. It looks at start and every 5 minutes; the commit cites the issue in the project's reference form. Nobody asks for it and nobody moves the issue by hand (`README.md`, "Work built outside the hub").
- `[code]` In every other project the hub builds, and everything below holds as written.

## Before the first slice

- `[code]` The first act of Build is `issuekit worktree <N>`. It prints the worktree path, the branch and the pinned `origin` sha it started from. Work in that path. When it says `build in the main checkout`, work there: on the issue branch it switched to, or on `main` under `push-to-main`. A refusal is a blocker: report it, never work around it. Never type `git worktree add`; the gate refuses it.
- `[code]` In a project built in worktrees, an edit of the main checkout by a sub-agent is refused (`mainCheckoutEditDeny` in `ui/lib/main-checkout-edit.js`). Build in the worktree. The refusal is the gate working.
- `[judgment]` Read the project's `CLAUDE.md` commands and its conventions before you write, not after.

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
- `[judgment]` No secrets, no `.env` values, no hand-edited generated files.
- `[judgment]` One builder at a time per worktree. Different issues build in parallel, each in its own worktree. The main checkout is one worktree.
- `[judgment]` Two developers run on one issue at the same time only when the Design marks their slices `together` and the file scope of each is stated separate in each brief. The orchestrator decides; the mark is the Design's suggestion, not an order.
- `[judgment]` Slices not marked together are built in the Plan's order.

## After each slice (tester)

- `[check]` Run the project's own check commands for every package the slice touched. One green package does not cover another. Never a bare or global compiler.
- `[judgment]` The diff of the slice stays inside the Design lines the slice delivers. Something outside it → the first line of your report.
- `[code]` After the checks are green for a slice, the tester marks it finished with the tasks tool: `{ op: "flow", issue: <N>, slice: <n> }`. It works only while the issue is in Build and cannot add, remove or rename a slice.

## When it is red

- `[code]` Checks red after a slice → the tester marks it red with the tasks tool: `{ op: "flow", issue: <N>, slice: <n>, red: true }`. Fix once. The second red of the slice moves the issue to Waiting for the owner and opens his card with the red slice (`RED_LIMIT`, `markSliceRed` in `ui/server/features/tasks/design-record.js`). The reds count per slice, apart from the fix rounds.

## Report

- `[code]` A builder in the background writes its report file last, the `gate:` line first, and answers only `<path> — gate PASS` or `gate FAIL`.

## Before leaving Build

- `[code]` Run the library tool (`mcp__ui__library`) with action `land` and the issue. It writes the issue's stored records (the Design's client decisions to keep, the records held on the issue) into the worktree's `docs/library/`. It can run again.
- `[code]` The move from Build to Review is refused while a stored record is not landed. An issue with no worktree: `land` refuses and names `issuekit worktree <N>`.

## Next

More slices → the next slice. None left → `land`, then Review.

- `[code]` The tasks tool refuses the move from Build to Review while a slice is open, and names the open slices. An issue with no approved Design on record is refused too; the refusal names the way: Waiting for the owner, then Design.
