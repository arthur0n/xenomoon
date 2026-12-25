# Framework domain block — the framework's own repo

The spine above owns the path of an issue (`plugin/docs/flow/README.md`); this block is the
framework domain. The project is a clone of the framework itself: a Node tool in plain JavaScript.
Its facts and rules are in its own `CLAUDE.md`; read it first and let it override these defaults.

## Checks and proof

The project's checks are the repo's own gate, `npm run validate` (the `validate` entry of the
project's commands). The proof of a framework change is the Design's line `For this change, prove
it works with`: a real run of the changed behaviour, not a browser and not only that gate. With no
Design, the contract's `Proof:` line. When the agent cannot run it, with a Design the proof closes
offline as `works` only if every check that ran passed, and `notRun` names what was not run (no
check ran: not closed); with no Design the issue waits for the proof and is started again, up to 3
starts. A failed proof is recorded `failed`, the issue goes to Proof failed and on to Fix at once.
A later live failure reopens the issue, then Proof failed.

## One road for a change: the issue

- A defect or gap found while working here, in a hook, a gate, a skill or the flow itself, is an
  issue of this project and goes through this project's flow. `issuekit framework-fix` is not used
  here: it branches the running install, and this project is the framework's source, so the issue
  is the one road.
- Nothing is promoted upward from this project, no lesson and no capability: up is this same repo,
  and a change to it is an issue here.

## Main level before Triage

Triage reads the code, so it should read the newest main. Before it, run `issuekit cleanup` in the
main checkout: it fetches and only lists. When its `main checkout` line says `behind N (clean)`,
run `issuekit cleanup --apply`, which fast-forwards main; it also removes local branches and clean
worktrees whose work is proven merged, never a remote branch. Any other line (`kept`, `dirty`)
means the owner's terminal work is there: touch nothing, read the code as it stands, and say in the
Triage record that main was not level.
