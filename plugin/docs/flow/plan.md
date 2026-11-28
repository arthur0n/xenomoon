# Plan

Agent: `senior-analyst`, right after its Design is approved. Job: check the project is green and write the approved slices on the issue.

## Do

- `[check]` Are the project's checks complete and green now, before any change? Run them and read the exit code. Red → state Waiting for the owner, with the red check.
- `[judgment]` Write the approved slices on the issue as a checklist, in the order of the Design. The slices live on the flow task: the board drops nothing here.
- `[judgment]` Plan adds no slice, drops none and changes none. A change to the slices goes back to Design and to the owner.
- `[judgment]` One builder at a time. Two only when their files are clearly separate.
- `[judgment]` Does the work need a new issue? → state Waiting for the owner. He approves it or not.
- `[judgment]` The work turned out bigger than the contract → stop and say so. Never widen it quietly.

## Next

Build. No stop.
