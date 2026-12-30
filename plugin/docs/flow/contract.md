# Contract

Agent: the orchestrator. Job: write the issue, once, from what the owner confirmed at Direction. The product side only.

## The shape

The body of the issue is the contract and nothing else. `[code]` It is written with `issuekit record <N> --kind contract --from-file <json|->`, one field per line below: `what`, `why`, `doneWhen` (a list), `notInScope`, `howFar`, `proof`, `businessRules` (a list of quoted lines).

```
What: <at most 3 lines>
Why: <1 line>
Done when: <checks a person or a command can run: a state change, a response, a number>
Not in scope: <at most 2 lines, each with its reason>
How far: <a stop point of the project's route: no commit | commit | push | pull request opened | merged | pull request to main opened | merged to main | go live>, as the owner confirmed
Proof: <what must be seen, at high level; for an issue with no code, the page or the command too | none, the owner decided no proof is needed>, as the owner confirmed
Business rules: <the owner's words, quoted>
```

## Do

- `[code]` The "How far" value is written exactly as one label of the project's route (`STOP_LABELS`, `ui/lib/stop-points.js:33`; the route per way: `plugin/docs/process/ways-of-working.md`). `go live` is a real point of the route on a project that deploys through CI (`goLive: ci`), after the point that lands on `main`. On any other project the stored value `go live` still reads and means the route's last point. The old values `pull request opened` and `merged` still read. The source is the stop saved with the issue when it entered Contract: the owner's answer to the ask tool, `kind: "how-far"`, when one was asked for this issue, else the project's default stop (`plugin/docs/process/ways-of-working.md`). Code reads it. A line that differs, an unknown value, or an unfilled template cannot be read, and that stops the push.
- `[judgment]` Write only what the owner confirmed. No line of yours becomes his decision here.
- `[judgment]` No file list and no technical path. Those belong to Design.
- `[judgment]` "Done when" is written so it can be checked. Mark `[human check]` where only a person can judge.
- `[code]` Every line of the shape is filled: the tool refuses a missing field, a field over its limit, and a `howFar` that is not a label of the route.
- `[code]` The original text of the issue stays in the thread: the tool keeps it as one comment before it replaces the body.

## After this step

- `[judgment]` The contract changes only on the owner's word. Later steps add sections under it (facts, design, plan). They do not edit it.

## Next

Design. No stop.

- `[code]` On the small route: Build, with no Design and no Plan (`README.md`, "A small change takes the short path").
- `[code]` That move needs the Contract record on the issue. With none, or when the issue cannot be read, it is refused.
- `[code]` On that route a `unitTest` entry of QA and Review names a test file, or says `none — <why>`.

- `[code]` One other path (#219): an issue that needs no code but needs a check in production goes from Contract to Waiting for the owner, and the owner's pick "Go to Proof" on its card moves it straight to Proof, the same flow task with its history. No commit is needed. The move is refused when the contract's `Proof:` line says none, when it has no `Proof:` line, or when the issue cannot be read; the card stays open. An issue with nothing to check has no path to Done from this card: before Proof only an issue closed on GitHub before Contract closes, so from the wait it goes back to Contract and on to Design. Direction to Proof is refused.
- `[code]` In a project built outside the hub, an issue whose commit is already on main goes from Contract straight to Proof (`README.md`, "Work built outside the hub"). The main session makes the move once the contract is written. Elsewhere Contract to Proof without the wait is refused.
