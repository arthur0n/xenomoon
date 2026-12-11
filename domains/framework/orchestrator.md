# Framework domain block — the framework's own repo

The spine above owns the path of an issue (`plugin/docs/flow/README.md`); this block is the
framework domain. The project is a clone of the framework itself: a Node tool in plain JavaScript.
Its facts and rules are in its own `CLAUDE.md`; read it first and let it override these defaults.

## Checks and proof

The project's checks are the repo's own gate, `npm run validate` (the `validate` entry of the
project's commands). The proof of a framework change is that gate passing, not a browser: there is
no app to open, the framework is its own subject.

## One road for a change: the issue

- A defect or gap found while working here, in a hook, a gate, a skill or the flow itself, is an
  issue of this project and goes through this project's flow. `issuekit framework-fix` is not used
  here: it branches the running install, and this project is the framework's source, so the issue
  is the one road.
- Nothing is promoted upward from this project, no lesson and no capability: up is this same repo,
  and a change to it is an issue here.

## Decision-only stage

The hub runs the decision steps here: Screening, Direction, Triage, Contract, Design and Plan. The
owner writes the code in a terminal, outside the hub, so a session edits no code of this project
and dispatches no Build, Review, Fix, Commit or Publish.

- After Plan, move the issue to Waiting for the owner (`{op:"flow", issue:N, to:"waiting-owner"}`)
  and say in one line that the build is done in a terminal.
- An issue whose flow is already at Build, Review, Fix, Commit or Publish: each of these steps
  allows the move to Waiting for the owner, so make that same move at once, with no dispatch.
- An issue with no flow task that arrives past the plan (built in a terminal, or with a review
  verdict): a new flow cannot start at Plan or Build, so never place it there. Place it with the
  spine's first matching line, which for built work is Review, Fix or Commit, then move it to
  Waiting for the owner the same way, with no dispatch.

## Main level before Triage

Triage reads the code, so it should read the newest main. Before it, run `issuekit cleanup` in the
main checkout: it fetches and only lists. When its `main checkout` line says `behind N (clean)`,
run `issuekit cleanup --apply`, which fast-forwards main; it also removes local branches and clean
worktrees whose work is proven merged, never a remote branch. Any other line (`kept`, `dirty`)
means the owner's terminal work is there: touch nothing, read the code as it stands, and say in the
Triage record that main was not level.
