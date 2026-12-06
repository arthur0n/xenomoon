# Design

Agent: `senior-analyst`, foreground only (its questions pause for an answer). It writes the Design, asks the owner, shows both stops and runs the Codex attack itself. Codex attacks it. Job: the technical shape, on the facts of the code.
The Design owns: the facts read, the files of the change, the path to production, the technical part of the proof, how it is rolled back, the slices.

## Do

- `[judgment]` Ask the owner a technical question with `mcp__ui__form`: one question per round, your recommendation first, always with `issue: <N>`.
- `[judgment]` Treat what Triage left as a starting guess. Open the cited files and verify. A Design that does not use the fix Triage found says so on the line where it differs, with the reason.
- `[check]` Records before code. Cite only lines you opened.
- `[judgment]` Can the code answer the question? Read the code, do not ask.
- `[judgment]` Read only what settles the design. Do not wander the codebase.
- `[judgment]` Name the exact files and functions. No code patch. Precise enough that the build is mechanical.
- `[judgment]` Keep logic where the project keeps it. Name the edge cases this change meets (who may see what, errors that get swallowed, login).
- `[check]` Check what else depends on the files you change (`graphify affected "<file>"`) before you settle.
- `[judgment]` What proves the issue, and whether a proof is needed, is the `Proof:` line of the contract, the owner's. The Design does not decide it. The Design adds the technical part: the test that fails without the change ("cannot be automated" needs a reason), and what is needed to run what the `Proof:` line asks (the exact address or page, or the exact command). The answer goes on the "Test and proof" line.
- `[judgment]` The path to production: what gets deployed, through the project's CI only. The answer goes on the "Deploy" line.
- `[judgment]` A database change is part of the design, in three lines: what changes in the schema and what happens to the rows that exist; which step of the project's CI applies the migration in production, before the code that needs it; how it is undone. Read the project's deploy workflow to answer, do not assume. The schema and the rows go on the "DB" line, the step and the undo on the "Deploy" line.
- `[judgment]` No step of the project's CI applies a migration → that is a line of this design: add the step to the project's workflow as part of this issue. If that step cannot be added, it is a blocker now, before any code: state Waiting for the owner, naming what is missing.
- `[judgment]` A change the old code cannot survive (a column removed or renamed, a meaning changed) does not go out in one deploy. The design cuts it into deploys where each migration works with the code already in production: add first, switch the code, remove last. Each deploy is named in the design.
- `[judgment]` The owner's yes to the design covers the database change and the way it reaches production. No later step asks him again about it.
- `[judgment]` How it is rolled back, and whether that is safe to do without the owner. The answer goes on the "Deploy" line.
- `[judgment]` Does a technical fact break a line of the contract (for example a change that cannot be undone, when he approved "go live", or a `Proof:` line that cannot be done)? → write it on the "Not delivered" line. The owner accepts or refuses it at Stop 1.

## The template

- `[code]` The Design has nine lines, in this order: UI, API, Server, DB, External, Deploy, Slices, Test and proof, Not delivered.
- `[judgment]` Every line is answered: what changes there, or "no change". No line is left out.
- `[judgment]` External: the other services and packages the change uses or adds.
- `[judgment]` Deploy: the settings, the CI, the way to production and how it is undone.
- `[judgment]` Test and proof: the test that fails without the change, and what is needed to run what the `Proof:` line asks.
- `[judgment]` Not delivered: what the contract asked that this design does not do. "none", or the line of the contract.

## The slices

The slices are decided here and nowhere else.

- `[judgment]` A slice is one behaviour through every layer it needs (UI, API and DB together). A layer on its own is never a slice.
- `[judgment]` A small issue is one slice.
- `[judgment]` Check whether the work needs more than one slice. Write the slices on the Slices line, in the order they are built.
- `[judgment]` Each slice has a title and a text: what it delivers and how it is verified.
- `[judgment]` Every line that is not "no change" is delivered by a slice, the Deploy line included. The text of the slice names the lines it delivers. A line that no slice delivers is not built: add it to a slice, or write it on "Not delivered".
- `[judgment]` Mark which slices can be built at the same time. A slice can carry `together`: the numbers of the other slices it can be built together with.
- `[judgment]` Mark two slices together only when they change separate files and neither needs the other's result. No mark means the slice is built alone, in its order.
- `[code]` The design tool refuses a `together` number that is not a slice of this Design, the slice's own number and a duplicate.
- `[code]` The tool keeps the mark two-way: 2 with 3 means 3 with 2.
- `[code]` The owner sees the mark on the design screen. The Design and Plan comments carry it.

## Stop 1: the owner approves the design

The analyst shows it. The orchestrator only starts the step and moves the issue on. The project's settings cannot approve this stop.

- `[code]` Tool `mcp__ui__design`, `op: "design"`, with `issue`, `title`, the eight text lines and the slices. It refuses a Design with a line empty or with no slice, and an issue that is not at Design.
- `[code]` The design tool allows the main session and the foreground `senior-analyst` only. A background run or another agent is refused.
- `[code]` `op: "publish"` stays with the main session.
- `[code]` One design screen per issue at a time, inside one running server. An answer to a screen older than the record is refused.
- `[code]` One slice: the owner gives one answer for the whole design. More than one slice: one answer per slice. The Design is approved only when every slice is approved.
- `[code]` "Not delivered" is not "none": the owner accepts that loss with an answer of its own, or the Design is not approved.
- `[code]` The tool writes the approval on the flow task of the issue. An approval given in free text or through another tool writes nothing.
- `[code]` At approval the tool writes two comments on the issue from the approved record: `## 🔬 DESIGN — #N` (the eight lines and the slices) and `## 📋 PLAN — #N` (one line per slice, no ticks). A new approval replaces both.
- `[code]` A failed write is named in the tool's reply. `mcp__ui__design` with `{ op: "publish", issue: <N> }` writes them again.
- `[code]` Limits: each of the eight lines at most 3 lines and 400 characters; a slice title 1 line and 80 characters; a slice text 3 lines and 400 characters; the whole Design 40 lines and 8000 characters. A text with `<!--` or `-->` is refused.
- `[code]` A Design over a limit is refused before the approval screen. The refusal names the field and the limit.
- `[judgment]` The answer "Change", or a closed screen, is not an approval. The analyst rewrites the Design and shows it again, in the same run.

## The attack

- `[code]` One attack by Codex on the approved design, before any code, through the Codex tool, run by the analyst: `kind: "adversarial-review"`, the design text in its `design` field and the number of the issue in `issue`. Without `issue` the call is refused for a sub-agent. With `issue`, the tool saves the findings for Stop 2.
- `[code]` For a Design with exactly one slice, the Codex tool adds one fixed sentence to the attack's instructions: this is a small change, attack it as fully as any other, judge each finding by what the change needs, do not propose a bigger scope.
- `[code]` The rubric, the effort and the one attack are the same for every size. The analyst does not write that sentence; the tool does.
- `[code]` The tool refuses before it runs when the issue is not at Design, has no approved Design or was already attacked; that refusal names its reason and starts nothing. Every run that started and saved nothing says "design attack NOT saved for #N", why, and how to run it again. This covers Codex off, the wrong folder, a crash, no result, a degraded run, a text the tool cannot read and a Design changed while Codex ran.
- `[judgment]` A degraded result is not evidence: report it, do not use it.
- `[judgment]` There is no second attack.

## Stop 2: the owner reads the findings

The analyst shows them, with `mcp__ui__design`, `op: "findings"`.

- `[code]` The call carries `issue` and `findings`: one entry per saved finding, `{ id, wrong, happens, suggests, view, why }`. The ids are F1, F2, and so on, in the order of Codex's text. An attack with no findings takes no list.
- `[judgment]` The three sentences are plain: `wrong` what is wrong, `happens` what would happen, `suggests` what Codex suggests.
- `[judgment]` `view` is the analyst's honest read after reading Codex's text: "agree" (the finding is right, change the Design) or "disagree". `why` is one sentence. The tool cannot judge the view.
- `[code]` The tool refuses a finding with no `view` or a blank `why`, and names the ids.
- `[code]` The screen shows "Agent: agrees/disagrees — <why>" under each finding. Group buttons "Change all <seriousness>" and "Leave all <seriousness>" fill in answers. The owner can flip any one and presses Submit himself.
- `[code]` The tool saves the views with the owner's answers. The reply names the findings he answered against the agent's view ("Against your view: …").
- `[code]` How serious a finding is comes from Codex's own grade and is set by the tool. The tool refuses a list with a saved finding missing, an unknown id or an empty sentence, and names the ids: correct the list and call again.
- `[judgment]` A closed screen answers nothing: show the findings again.
- `[judgment]` The owner answers each finding: "Change the design" or "Leave it". Nothing is applied before that.
- `[judgment]` A finding answered "Change the design" → the analyst rewrites the Design and shows it again at Stop 1 for a new approval.
- `[judgment]` No findings → the screen says so and the owner continues.

## Next

Plan.

- `[code]` The tasks tool refuses the move from Design to Plan unless the owner approved the Design through the design tool, the attack is saved, every finding has an answer, and no finding answered "Change the design" is newer than the last approval. The refusal says what is missing.
- `[code]` Back in Design from a later step (from Fix, or from Waiting for the owner entered from Build), the old approval is dropped. The attack and its answers stay and the counters keep their count. The move to Plan waits for a new approval at Stop 1. There is no second attack.
- `[code]` A new approval starts every slice open again, also the ones that were finished. The tester runs the checks again before marking a slice.
