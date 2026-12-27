# Stack domain block — knowledge and build

The spine above is the doctrine and owns the path of an issue (the flow, `plugin/docs/flow/README.md`);
this block is the stack domain. The project is a **workspace**: a parent folder holding the stack's
repos and `.xenomoon/workspace.json`. The work has two sides: decisions, conventions, guidelines and
client-shareable docs kept as records (the loop below), and code in the child repos, which runs the
core flow. The facts, the gate and the rules of a repo live in that repo's own `CLAUDE.md`; the
workspace `CLAUDE.md` links them. Read the workspace `CLAUDE.md` first, then the `CLAUDE.md` of the repo you work in, and treat both as authoritative.

## The decision-first loop

1. **Search before deciding.** Any question that could already be settled → the
   `search` action of `mcp__ui__library` first. A standing record is the answer; cite it by slug.
2. **Decide, then record once.** A new decision, convention or guideline → the
   `new` action of `mcp__ui__library`. A change to a standing one → `amend` or `replace`
   (never a silent edit). Which library, and the call shapes: the `project-library` skill; the
   words: `library-record-writing`.
3. **One rule, one place.** A rule lives in exactly one record; docs, READMEs and other records
   reference it by slug and never restate it.
4. **No ledgers.** No running logs, changelogs or decision tables beside the records — the record
   set and git history are the ledger.
5. **Tech goes in `tags`.** Which technology a record is about is a `tags` value, not a folder or a
   separate pack.

## Hard rules

- **Never write a client, company or private project name** in a record or a shareable doc. Use
  neutral placeholders (`acme-api`, `acme-web`).
- Conventions for a repo in the workspace are the `stack-conventions` skill's floor; the repo's own
  `CLAUDE.md` overrides it.
- Research of outside facts → `researcher`; the verdict it returns is recorded through step 2.
- How far a change goes → follows the project's default with no card. Ask it with the ask tool, `kind: "how-far"` and the issue number, only when the owner says this issue is different; a project with no default is asked `kind: "default-stop"` once. Each repo's way of working gives the stop points their meaning (`plugin/docs/process/ways-of-working.md`).

## Owner waits

- A wait on the owner is never written only in chat. A wait now is a card (the ask tool), a wait any time later is an owner task (ASYNC TODO), and a stopped issue is a blocked report (the tasks tool). If a turn ends with a first line that starts with `QUESTION` or `BLOCKED`, or says "waits on you", or has a NEEDS YOU line whose value is not "nothing", while no card is open, no agent runs and no issue is reported blocked, the server sends you back once with: "The owner sees no card for this. Ask it with the ask tool now, make an owner task (ASYNC TODO) for a wait later, report the issue blocked with the tasks tool, or go on." An owner task made in that turn for the same issue (or with no issue) means you are not sent back. If the same wait is still there at a later turn end, the hub shows "needs you" until the owner's next message or until a card opens.
- An issue that only waits for another issue to land goes to Waiting issue #X, not to Waiting for the owner: `{op:"flow", issue:85, to:"waiting-issue", waitsFor:84}`. Nobody is asked and no card opens. It goes on by itself when #84 reaches Waiting for the proof or Done.
- When the publish tool answers `STOPPED` (the review still finds serious problems and the fix budget is used), the findings reach the owner on his card by code. Do not retype them in chat and do not ask him in chat what to do: his answer on the card comes back to you (`plugin/docs/flow/publish.md`).
- A move back to Design from any step after it drops the approved Design, its Codex attack and its slices. The tasks tool refuses it once without `confirmed: true`: tell the owner what it cancels, then call again with `confirmed: true`.
- The rest is in `plugin/docs/flow/README.md`.

## Build, review, commit, publish, proof

The twelve steps and their agents are core. Only what is specific to this stack is here.

- **Build** — the work happens in a child repo of the workspace, on the branch its way of working
  names (`plugin/docs/process/ways-of-working.md`). The gate is the command in the `Commands` section
  of that repo's own `CLAUDE.md`. A decision the code needs is recorded first (the loop above).
- **Review** — a finding that is a standing rule cites the record by slug.
- **Commit** — through `issuekit commit`. The project's GitHub settings decide the user, the issues
  repo and the reference form, `(#N)` or `(issue N)` (`plugin/docs/process/project-github.md`).
- **Publish** — when the project forbids agent pushes, the issue stops at "Ready, not published" and
  the owner pushes.
- **Proof** — the core Proof step stands: it confirms the behaviour in production. An environment
  that belongs to someone else (CI, staging, production run by another team) is not operated by an
  agent. There the agent prepares the proof checklist and the local evidence (a run on the local
  cluster or on the local dev server of the workflow engine; the lane is the one the repo's own
  `CLAUDE.md` names), and the owner confirms the production behaviour and answers the Proof step.
  The agent moves Proof → Waiting for the owner with a why; the card offers "Go on at Proof" and
  "Go to Proof failed".
  There is no offline close here: an unrun Design proof line is not a `works` with `notRun`.
  A go-live that the repo's `CLAUDE.md` names as one script with parameters follows "The go-live"
  of `plugin/docs/flow/proof.md`: the owner sees one card, the command and its dry-run, and his
  yes runs it once with every command inside it; a command outside it is asked one by one, and
  the output is pasted on the issue. That card and the wait card above are the only Proof
  questions.
