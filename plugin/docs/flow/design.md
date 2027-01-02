# Design

Agent: `senior-analyst`, foreground only (its questions pause for an answer). It writes the Design, asks the owner and shows Stop 1, then ends. The orchestrator runs the attack (Codex, or the Claude reviewer when Codex is off) and shows Stop 2. The analyst comes back only to keep or drop its tech findings. Job: the technical shape, on the facts of the code.
The Design owns: the facts read, the files of the change, the path to production, the proof of this change (the details of its real run), how it is rolled back, the slices.

## Do

- `[judgment]` Ask the owner a technical question with `mcp__ui__form`: one question per round, your recommendation first, each option with what it does, its upside and its downside, always with `issue: <N>`.
- `[check]` Records before code. Cite only lines you opened.
- `[judgment]` Can the code, the contract, a business rule or an earlier answer of the owner answer the question? Read it, do not ask.
- `[judgment]` Read only what settles the design. Do not wander the codebase.
- `[judgment]` Name the exact files and functions. No code patch. Precise enough that the build is mechanical.
- `[judgment]` Keep logic where the project keeps it. Name the edge cases this change meets (who may see what, errors that get swallowed, login).
- `[check]` Check what else depends on the files you change (`graphify affected "<file>"`) before you settle.
- `[judgment]` A database change is part of the design, in three lines: what changes in the schema and what happens to the rows that exist; which step of the project's CI applies the migration in production, before the code that needs it; how it is undone. Read the project's deploy workflow to answer, do not assume. The schema and the rows go on the "DB" line, the step and the undo on the "Deploy" line.
- `[judgment]` No step of the project's CI applies a migration → that is a line of this design: add the step to the project's workflow as part of this issue. If that step cannot be added, it is a blocker now, before any code: state Waiting for the owner, naming what is missing.
- `[judgment]` A change the old code cannot survive (a column removed or renamed, a meaning changed) does not go out in one deploy. The design cuts it into deploys where each migration works with the code already in production: add first, switch the code, remove last. Each deploy is named in the design.
- `[judgment]` The owner's yes to the design covers the database change and the way it reaches production. No later step asks him again about it, except a change of records.
- `[code]` A change of records (old records filled in, created, changed or deleted) gets its own part on the "DB" line: ``records: <how many> run: `<command>` trial: `<trial run>` undo: `<undo>` ``. The number is the plan. A part in another form is refused.
- `[code]` That command waits for its own yes: the record card, right before the write (`build.md`). Until then the command is refused for every agent.

## The template

- `[code]` The Design has nine lines, in this order: UI, API, Server, DB, External, Deploy, Test and proof, Not delivered, Slices.
- `[judgment]` Every line is answered: what changes there, or "no change". No line is left out.
- `[judgment]` External: the other services and packages the change uses or adds.
- `[code]` A package change is written on the External line as `package: add|remove|version dev|normal <name>@<exact version>`, one per package.
- `[code]` A package named in free text is not matched: at Build its install asks the owner.
- `[judgment]` Deploy: the settings, the CI, the way to production and how it is undone.
- `[code]` Test and proof starts with `unit test: new|changed|existing <file>` (several, at most 4: `unit test: new <file>, changed <file>`; a fifth is refused), or `unit test: none, <reason>` (a text-only change, or a project with no tests).

## Decisions to keep

A decision to keep is a tech decision that stays true after the change. It becomes a `decisions` record of the project library (`project-library`).

- `[judgment]` The Design carries up to 5 entries, usually 0 to 3. Each is one sentence, its why, its audience (`client` or `internal`) and an optional title.
- `[judgment]` The owner approves them with the Design, on the design card. The eight lines and the slices stay temporary.
- `[code]` Client ones are written at Build by the library tool, action `land`.

## The slices

The slices are decided here and nowhere else.

- `[judgment]` A slice is one behaviour through every layer it needs (UI, API and DB together). A layer on its own is never a slice.
- `[judgment]` A small issue is one slice.
- `[judgment]` Check whether the work needs more than one slice. Write the slices on the Slices line, in the order they are built.
- `[judgment]` Each slice has a title and a text: what it delivers and how it is verified.
- `[judgment]` Every line that is not "no change" is delivered by a slice, the Deploy line included. The text of the slice names the lines it delivers. A line that no slice delivers is not built: add it to a slice, or write it on "Not delivered".
- `[judgment]` Mark which slices can be built at the same time. A slice can carry `together`: the numbers of the other slices it can be built together with.
- `[judgment]` Mark two slices together only when they change separate files and neither needs the other's result. No mark means the slice is built alone, in its order.
- `[judgment]` Slices marked together are built at the same time by one builder and its helpers.

## Stop 1: the owner approves the design

The analyst shows it and ends after the approval. The orchestrator only starts the step and moves the issue on. The project's settings cannot approve this stop.

- `[code]` Tool `mcp__ui__design`, `op: "design"`, with `issue`, `title`, the eight text lines, the slices and the decisions to keep (`keep`, optional) and the earlier ones to remove (`dropKeep`, optional).
- `[code]` `op: "publish"` stays with the main session.
- `[code]` Shown again over an approved Design (a rewrite after the findings), only what changed is asked. Nothing changed: the approval can be renewed with no screen, and the reply says so.
- `[code]` The tool writes the approval on the flow task of the issue. An approval given in free text or through another tool writes nothing.
- `[code]` Limits: each of the eight lines at most 3 lines and 400 characters; a slice title 1 line and 80 characters; a slice text 3 lines and 400 characters; the whole Design 40 lines and 8000 characters.
- `[judgment]` The answer "Change", or a closed screen, is not an approval. The analyst rewrites the Design and shows it again, in the same run.

## The attack

Run by the orchestrator (the main session), not by the analyst. The analyst has ended after the approval.

- `[code]` One attack on the approved design, before any code, through the review tool (`mcp__ui__codex`): `kind: "adversarial-review"` with the number of the issue in `issue`. Without `issue` the call is a normal code review and saves nothing. Below, "Codex" names whichever reviewer ran.
- `[judgment]` The orchestrator fills `businessRules` with the `Business rules:` line of the issue's contract, or with the rules in the project's documentation. No rules found → it leaves the field out.
- `[code]` A run that saved nothing says "design attack NOT saved for #N", why, and how to run it again.
- `[judgment]` A degraded result is not evidence: report it, do not use it.
- `[judgment]` One attack run per Design. The reviewer does not answer a drop.

## Keep or drop

- `[judgment]` The reply after the saved attack lists the finding ids per side: tech → `senior-analyst`, business → `product-owner`. The orchestrator starts both dispatches at the same time and only forwards. Each dispatch carries the issue number, the ids of that side and the full Codex text (the reply names the parked file).
- `[code]` Each agent drops a finding with `mcp__ui__design`, `op: "drop"`. Keeping is not a call: a finding not dropped is kept. A wrong drop is undone with `op: "undrop"`. Both agents may drop in the foreground or in the background.
- `[judgment]` One sentence why for every drop. A drop is for a finding that is wrong, already settled by the contract or the design, or not worth the owner's time.
- `[judgment]` The product-owner never reopens a confirmed business rule. A business finding that asks for a missing rule is kept.
- `[judgment]` When both agents have answered, the orchestrator goes on to Stop 2.

## Stop 2: the owner reads the kept findings

The orchestrator shows them, with `mcp__ui__design`, `op: "findings"`. The analyst is not part of it.

- `[code]` The call carries `issue` and `findings`: one entry per KEPT finding, `{ id, wrong, happens, suggests, upside, downside, view, why }`. Every one dropped: send `findings: []`.
- `[judgment]` The three sentences are plain: `wrong` what is wrong, `happens` what would happen, `suggests` what Codex suggests.
- `[code]` `upside` and `downside`: what the owner gains and loses by doing what Codex suggests, in your own reading, each at most 140 characters. A finding without them is refused.
- `[judgment]` `view` is the orchestrator's honest read after reading Codex's text: "agree" (the finding is right, change the Design) or "disagree". `why` is one sentence.
- `[judgment]` A closed screen answers nothing: show the findings again.
- `[judgment]` The owner answers each kept finding: "Change the design" or "Leave it". Nothing is applied before that.
- `[judgment]` A finding answered "Change the design" → the Design agent is dispatched again, rewrites the Design and shows it again at Stop 1 for a new approval of what changed. The attack stays; there is no new attack for a rewrite.
- `[judgment]` An attack with no findings → the screen says so and the owner continues.

## Next

Plan.

- `[code]` The tasks tool refuses the move from Design to Plan unless the owner approved the Design, the attack is saved, every kept finding has an answer, no kept finding answered "Change the design" is newer than the last approval, and, when every finding was dropped, the owner's OK of the "0 kept" screen is saved. The refusal says what is missing.
- `[code]` In a project built outside the hub, an issue whose commit is already on main goes from Design straight to Proof, also with no approved Design (`README.md`, "Work built outside the hub"). The main session makes the move, with no question. The row then names Design and Plan as skipped.
- `[code]` A return to Design is open from every step after Design, and from Waiting for the owner entered from one of them, on the owner's word. Tell the owner what it cancels, then call with `confirmed: true`. The round-3 redesign from Fix (once, at the last fix round) needs the same `confirmed: true`.
- `[code]` After such a return the old findings, answers and drops are gone from the flow task. The orchestrator holds the history of the earlier attacks. A new approval at Stop 1 is followed by a new attack, with the keep or drop round and Stop 2 again.
