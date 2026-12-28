# Design

Agent: `senior-analyst`, foreground only (its questions pause for an answer). It writes the Design, asks the owner and shows Stop 1, then ends. The orchestrator runs the attack (Codex, or the Claude reviewer when Codex is off) and shows Stop 2. The analyst comes back only to keep or drop its tech findings. Job: the technical shape, on the facts of the code.
The Design owns: the facts read, the files of the change, the path to production, the proof of this change (the details of its real run), how it is rolled back, the slices.

## Do

- `[judgment]` Ask the owner a technical question with `mcp__ui__form`: one question per round, your recommendation first, always with `issue: <N>`.
- `[judgment]` Treat what Triage left as a starting guess. Open the cited files and verify. A Design that does not use the fix Triage found says so on the line where it differs, with the reason.
- `[check]` Records before code. Cite only lines you opened.
- `[judgment]` Can the code, the contract, a business rule or an earlier answer of the owner answer the question? Read it, do not ask.
- `[judgment]` Read only what settles the design. Do not wander the codebase.
- `[judgment]` Name the exact files and functions. No code patch. Precise enough that the build is mechanical.
- `[judgment]` Keep logic where the project keeps it. Name the edge cases this change meets (who may see what, errors that get swallowed, login).
- `[check]` Check what else depends on the files you change (`graphify affected "<file>"`) before you settle.
- `[judgment]` Whether a proof is needed, and what must be seen, is the `Proof:` line of the contract, the owner's, at high level. The Design writes the details after reading the code, evaluated for this change: the test that fails without the change ("cannot be automated" needs a reason), and the real run of the changed behaviour (the exact address or page, or the exact command). Unit tests alone are not that run. The owner approves it with the Design. The answer goes on the "Test and proof" line.
- `[judgment]` The contract says `Proof: none` → write that on the "Test and proof" line, after the test that fails without the change. The Design adds no real run.
- `[judgment]` The path to production: what gets deployed, through the project's CI only. The answer goes on the "Deploy" line.
- `[judgment]` A database change is part of the design, in three lines: what changes in the schema and what happens to the rows that exist; which step of the project's CI applies the migration in production, before the code that needs it; how it is undone. Read the project's deploy workflow to answer, do not assume. The schema and the rows go on the "DB" line, the step and the undo on the "Deploy" line.
- `[judgment]` No step of the project's CI applies a migration → that is a line of this design: add the step to the project's workflow as part of this issue. If that step cannot be added, it is a blocker now, before any code: state Waiting for the owner, naming what is missing.
- `[judgment]` A change the old code cannot survive (a column removed or renamed, a meaning changed) does not go out in one deploy. The design cuts it into deploys where each migration works with the code already in production: add first, switch the code, remove last. Each deploy is named in the design.
- `[judgment]` The owner's yes to the design covers the database change and the way it reaches production. No later step asks him again about it.
- `[judgment]` How it is rolled back, and whether that is safe to do without the owner. The answer goes on the "Deploy" line.
- `[judgment]` Does a technical fact break a line of the contract (for example a change that cannot be undone, when his How far stop lands on main, or a `Proof:` line that cannot be done)? → write it on the "Not delivered" line. The owner accepts or refuses it at Stop 1.

## The template

- `[code]` The Design has nine lines, in this order: UI, API, Server, DB, External, Deploy, Test and proof, Not delivered, Slices (`DESIGN_LINES` and `designText` in `ui/lib/issue-texts.js`: eight text lines, then the slices).
- `[judgment]` Every line is answered: what changes there, or "no change". No line is left out.
- `[judgment]` External: the other services and packages the change uses or adds.
- `[code]` A package change is written on the External line as `package: add|remove|version dev|normal <name>@<exact version>`, one per package (`ui/lib/design-packages.js`).
- `[code]` The design tool refuses a malformed `package:` word. The refusal names the word and the right form.
- `[code]` A package named in free text is not matched: at Build its install asks the owner.
- `[judgment]` Deploy: the settings, the CI, the way to production and how it is undone.
- `[code]` Test and proof starts with `unit test: new|changed|existing <file>` (several, at most 4: `unit test: new <file>, changed <file>`; a fifth is refused), or `unit test: none, <reason>` (a text-only change, or a project with no tests). The design tool refuses the line without it. A test that already exists is enough when it covers the change: the Design says `existing`. Saved Designs are not checked again.
- `[judgment]` A bug the tests missed needs a new or changed test; the analyst and the reviewer judge this, code cannot.
- `[judgment]` Test and proof: the test that fails without the change, then `For this change, prove it works with` and a real run of the changed behaviour, filled per change. The design tool refuses the line without those words or with only dots, quotes or a `<placeholder>` after them.
- `[judgment]` Not delivered: what the contract asked that this design does not do. "none", or the line of the contract.

## Decisions to keep

A decision to keep is a tech decision that stays true after the change. It becomes a `decisions` record of the project library (`project-library`).

- `[judgment]` The Design carries up to 5 entries, usually 0 to 3. Each is one sentence, its why, its audience (`client` or `internal`) and an optional title.
- `[judgment]` The owner approves them with the Design, on the design card. The eight lines and the slices stay temporary.
- `[code]` Internal ones are written at approval. Client ones are written at Build by the library tool, action `land`.
- `[code]` A re-design keeps the earlier decisions to keep: those of the approved Design (a rewrite after findings), else those of the Design approved before a return to Design, saved on the issue's flow task as `earlierKeep` by that return and cleared by the next approval (`flow-machine.drops.js` `applyDrop`, `design-record.js` `approve`).
- `[code]` Each earlier decision is in `keep` again (the same title, or the same sentence when it has no title) or named in `dropKeep` to remove it on purpose. `keep: []` removes them all. Otherwise the design tool refuses before the screen and names each missing decision, internal ones included; an unknown `dropKeep` name is refused too (`design-record.keep.js` `checkEarlierKeep`). The approval names the decisions removed on purpose.
- `[code]` Limit: an issue that went back to Design before this check existed has already lost its earlier decisions, so the tool cannot name them.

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
- `[code]` The design tool refuses a `together` number that is not a slice of this Design, the slice's own number and a duplicate.
- `[code]` The tool keeps the mark two-way: 2 with 3 means 3 with 2.
- `[code]` The owner sees the mark on the design screen. The Design and Plan comments carry it.

## Stop 1: the owner approves the design

The analyst shows it and ends after the approval. The orchestrator only starts the step and moves the issue on. The project's settings cannot approve this stop.

- `[code]` Tool `mcp__ui__design`, `op: "design"`, with `issue`, `title`, the eight text lines, the slices and the decisions to keep (`keep`, optional) and the earlier ones to remove (`dropKeep`, optional). It refuses a Design with a line empty or with no slice, and an issue that is not at Design.
- `[code]` The design tool allows the main session and the foreground `senior-analyst` only, except op `drop`, which the `product-owner` and the `senior-analyst` also call, foreground or background, and the `product-owner` calls nothing else (`session-permissions.js:166-190`). Another agent is refused.
- `[code]` `op: "publish"` stays with the main session.
- `[code]` One design screen per issue at a time, inside one running server. An answer to a screen older than the record is refused.
- `[code]` One slice: the owner gives one answer for the whole design. More than one slice: one answer per slice. The Design is approved only when every slice is approved.
- `[code]` Shown again over an approved Design (a rewrite after the findings), only what changed is asked (`design-tool.reapprove.js`). A part is unchanged only word for word at its place (`design-record.compare.js`).
- `[code]` An unchanged slice is folded as "Approved before", with no buttons. Changed lines and decisions to keep are marked "Changed"; removed slices are listed.
- `[code]` No slice changed but a line or a decision did: one answer, "Approve the changed lines" or "Change".
- `[code]` Nothing changed and nothing of the owner's open against the approval: no screen. The approval is renewed under the same lock and stale check, and the reply says so.
- `[code]` Open against the approval means Other on the findings, a finding answered "Change the design", or an unreadable approval time, each not older than the approval (`design-record.js` `openAgainstApproval`, also read by `designReady`). Then the unchanged Design is shown, folded, with one answer.
- `[code]` A slice approved on a re-showing stays approved (`partApproved` on the flow task), also when another part was sent back. The next whole approval clears it; a return to Design drops it.
- `[code]` An unchanged "Not delivered" line keeps its accepted loss: no loss box.
- `[code]` "Not delivered" is not "none": the owner accepts that loss with an answer of its own, or the Design is not approved.
- `[code]` The tool writes the approval on the flow task of the issue. An approval given in free text or through another tool writes nothing.
- `[code]` At approval the tool writes two comments on the issue from the approved record: `## 🔬 DESIGN — #N` (the eight lines and the slices) and `## 📋 PLAN — #N` (one line per slice, no ticks). A new approval replaces both.
- `[code]` A failed write is named in the tool's reply. `mcp__ui__design` with `{ op: "publish", issue: <N> }` writes them again.
- `[code]` Limits: each of the eight lines at most 3 lines and 400 characters; a slice title 1 line and 80 characters; a slice text 3 lines and 400 characters; the whole Design 40 lines and 8000 characters. A text with `<!--` or `-->` is refused.
- `[code]` A Design over a limit is refused before the approval screen. The refusal names the field and the limit.
- `[judgment]` The answer "Change", or a closed screen, is not an approval. The analyst rewrites the Design and shows it again, in the same run.

## The attack

Run by the orchestrator (the main session), not by the analyst. The analyst has ended after the approval.

- `[code]` One attack on the approved design, before any code, through the review tool (`mcp__ui__codex`): Codex when it is on, the Claude reviewer when Codex is off, on the same prompt. Below, "Codex" names whichever of the two ran; the findings screen says "Reviewed by Claude <model>" when Claude did. The call: `kind: "adversarial-review"` with the number of the issue in `issue` (`design-attack.js:44-62`). The tool reads the approved Design from the board and sends Codex the text of the Design comment, so an internal decision to keep shows only as a count, as on the issue (`design-attack.js:104`). No text an agent sends is attacked. Without `issue` the call is a normal code review and saves nothing.
- `[judgment]` The orchestrator fills `businessRules` with the `Business rules:` line of the issue's contract, or with the rules in the project's documentation. No rules found → it leaves the field out.
- `[code]` No `businessRules` → the prompt says none were given and Codex still marks every finding (`codex-prompts.js:121-126`). The field is refused without a design attack, that is without `kind: "adversarial-review"` and `issue` (`codex-tool.refusals.js:27-32`).
- `[code]` With rules, the prompt tells Codex: do not reopen them, do not add new ones in the tech design, say it as a question when one seems missing, and attack the tech design first (`codex-prompts.js:88-90`).
- `[code]` Codex marks each finding heading `[business]` or `[tech]` (`codex-prompts.js:69-70`). The tool saves the mark as the finding's kind; a heading with no mark is `tech` (`design-findings.js:109-111`).
- `[code]` For a Design with exactly one slice, the Codex tool adds one fixed sentence to the attack's instructions: this is a small change, attack it as fully as any other, judge each finding by what the change needs, do not propose a bigger scope (`codex-prompts.js:175-179`).
- `[code]` When the issue is a slice of an epic, the attack's instructions list the epic's other slices and their state, and carry the `projectSize` line when it is set (`review.md`, #155).
- `[code]` The rubric, the effort and the one attack are the same for every size. The orchestrator does not write that sentence; the tool does.
- `[code]` The tool refuses before it runs when the issue has no open flow task, is not at Design, has no approved Design (the refusal says to show the Design to the owner and get the approval first) or was already attacked; that refusal names its reason and starts nothing (`design-attack.js:77-99`). Every run that started and saved nothing says "design attack NOT saved for #N", why, and how to run it again (`design-attack.js:156-175,205-208`). This covers a failed Claude run, the wrong folder, a crash, no result, a degraded run, a text the tool cannot read and a Design changed while Codex ran.
- `[judgment]` A degraded result is not evidence: report it, do not use it.
- `[judgment]` One attack run per Design. The reviewer does not answer a drop.

## Keep or drop

- `[code]` The reply after the saved attack lists the finding ids per side (`tech: F1, F3 · business: F2`) and one dispatch line per side that has findings (`design-attack.js:129-145`): tech → `senior-analyst`, business → `product-owner`.
- `[judgment]` The orchestrator starts both dispatches at the same time and only forwards. The tool names the dispatches; it cannot start them. Each dispatch carries the issue number, the ids of that side and the full Codex text (the reply names the parked file).
- `[code]` Each agent keeps or drops each of its findings with `mcp__ui__design`, `op: "drop"`, `issue`, `id`, `findingTitle` (the finding's title, repeated), `why` (`design-tool.js:532,586`). Keeping is not a call: a finding not dropped is kept.
- `[code]` A title that is not the finding's is refused, compared without case and spaces; the refusal names the finding's real title and the id that owns the title given (`design-record.js:379-397`).
- `[code]` A wrong drop is undone with `op: "undrop"`, `issue`, `id`, `why`: the finding is kept again and needs the owner's answer. Same callers as a drop; refused once the owner answered any finding or OK'd the "0 kept" screen (`design-record.js:476-516`; `design-drop.js:120`). It is posted on the issue like a drop.
- `[code]` Who drops comes from the calling agent, never from an input. The product-owner drops only business findings, the senior-analyst only tech ones; a finding with no kind is tech (`design-drop.js:27,71-81`; `design-record.js:398-424`).
- `[code]` The tool refuses a drop with no reason, a finding dropped twice, a finding the owner already answered, an unknown id, and a drop at any step but Design (`design-record.js:415-447,455-463`). The refusal names why.
- `[code]` Both agents may drop in the foreground or in the background. The product-owner may call no other op (`session-permissions.js:196-219`).
- `[code]` A drop is saved on the attack with who, why and when (`design-record.js:466-468`) and posted as one comment on the issue (`design-drop.js:92`). A failed post is named in the reply and does not undo the drop (`design-drop.js:96-99`).
- `[judgment]` One sentence why for every drop. A drop is for a finding that is wrong, already settled by the contract or the design, or not worth the owner's time.
- `[judgment]` The product-owner never reopens a confirmed business rule. A business finding that asks for a missing rule is kept.
- `[judgment]` When both agents have answered, the orchestrator goes on to Stop 2.

## Stop 2: the owner reads the kept findings

The orchestrator shows them, with `mcp__ui__design`, `op: "findings"`. The analyst is not part of it.

- `[code]` The call carries `issue` and `findings`: one entry per KEPT finding, `{ id, wrong, happens, suggests, view, why }`. The ids are F1, F2, and so on, in the order of Codex's text. The tool refuses a dropped id, a kept finding missing, an unknown id, an empty sentence, a missing `view` or a blank `why`, and names the ids (`design-tool.js:287-315`).
- `[judgment]` The three sentences are plain: `wrong` what is wrong, `happens` what would happen, `suggests` what Codex suggests.
- `[judgment]` `view` is the orchestrator's honest read after reading Codex's text: "agree" (the finding is right, change the Design) or "disagree". `why` is one sentence. The tool cannot judge the view.
- `[code]` The owner sees only the kept findings. One line "N dropped" under them opens, on a click, who dropped each one and why (`design.js:198-205,247`).
- `[code]` The screen shows "Agent: agrees/disagrees — <why>" under each finding. Group buttons "Change all <seriousness>" and "Leave all <seriousness>" fill in answers. The owner can flip any one and presses Submit himself.
- `[code]` The tool saves the views with the owner's answers. The reply names the findings he answered against the agent's view ("Against your view: …").
- `[code]` How serious a finding is comes from Codex's own grade and is set by the tool.
- `[code]` Findings and every one dropped: send `findings: []`. The screen says "0 kept, N dropped", with the reasons one click away, and one OK button. The OK is saved (`design-tool.js:372-389`; `design.js:279-285`). Skip or a closed screen saves nothing.
- `[judgment]` A closed screen answers nothing: show the findings again.
- `[judgment]` The owner answers each kept finding: "Change the design" or "Leave it". Nothing is applied before that.
- `[judgment]` A finding answered "Change the design" → the Design agent is dispatched again, rewrites the Design and shows it again at Stop 1 for a new approval of what changed (nothing changed: the screen still shows, folded, with one answer). The attack stays; there is no new attack for a rewrite.
- `[judgment]` An attack with no findings → the screen says so and the owner continues.

## Next

Plan.

- `[code]` The tasks tool refuses the move from Design to Plan unless the owner approved the Design through the design tool, the attack is saved, every kept finding has an answer, no kept finding answered "Change the design" is newer than the last approval, and, when every finding was dropped, the owner's OK of the "0 kept" screen is saved (`design-record.js:514-561`). The refusal says what is missing.
- `[code]` Back in Design from a later step, the approved Design, its Codex attack and its slices are dropped; the published comment ids stay (`ui/server/features/tasks/flow-machine.drops.js:15`, `ui/server/features/tasks/flow-task.js:347-350`). The counters keep their count.
- `[code]` A return to Design is open from every step after Design (Plan, Build, Review, Fix, Commit, Publish, Proof), and from Waiting for the owner entered from one of them (`ui/server/features/tasks/flow-machine.js:120-135`). The move is on the owner's word. The tool lists it with "drops: …" and refuses it once without `confirmed: true`; tell the owner what it cancels, then call again with `confirmed: true` (`ui/server/features/tasks/flow-task.js:541`). The round-3 redesign from Fix (once, at the last fix round) needs the same `confirmed: true`.
- `[code]` After such a return the old findings, answers and drops are gone from the flow task. The orchestrator holds the history of the earlier attacks. A new approval at Stop 1 is followed by a new attack, with the keep or drop round and Stop 2 again.
- `[code]` A rewrite inside Design, after a finding answered "Change the design", keeps the attack (`approve` spreads the flow, `design-record.js:146-169`) and gets no new attack. The move to Plan waits for the new approval. Only the changed parts are asked again; a slice approved before is not.
- `[code]` Every whole approval, also one renewed with no screen, saves every slice as not finished and with no red count (`design-record.js:212`). A partial answer saves only the approved slices' text and touches no build mark (`design-tool.reapprove.js:133`). A slice is marked finished only at Build and approved only at Design, and a return to Design drops the approved slices, so no slice is finished when it is approved. The tester checks each slice at Build before marking it.
