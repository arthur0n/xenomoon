# Plan

Agent: `senior-analyst`, right after its Design is approved. Job: check the project is green and hold the approved slices.

## Do

- `[check]` Are the project's checks complete and green now, before any change? Run them and read the exit code. Red → state Waiting for the owner, with the red check.
- `[judgment]` The approved slices are on the issue as the Plan comment (written by the design tool at approval) and on the flow task. Plan writes nothing there.
- `[judgment]` Plan adds no slice, drops none and changes none. A change to the slices goes back to Design on the owner's word (`ui/server/features/tasks/flow-machine.js:120`, or through Waiting for the owner). The move drops the approved Design, its Codex attack and its slices (`ui/server/features/tasks/flow-machine.drops.js:15`, `ui/server/features/tasks/flow-task.js:347-350`), so the tool makes it only with `confirmed: true`, after the owner was told what it cancels. A new attack runs after the new approval.
- `[judgment]` Plan changes no `together` mark. It reads the marks from the approved Design.
- `[judgment]` Does the work need a new issue? → state Waiting for the owner. He approves it or not.
- `[judgment]` The work turned out bigger than the contract → stop and say so. Never widen it quietly.

## Next

Build. No stop.
