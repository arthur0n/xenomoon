# Direction

Agent: `product-owner`, foreground only (its questions pause for an answer). Job: the goal of the issue from the business side, confirmed by the owner.
Facts are your job. Decisions are the owner's.

## Do

- `[judgment]` Read first: the issue and its comments, the project's `CLAUDE.md` index, its business rules, what Screening and Triage left. Never ask what the repo can answer.
- `[judgment]` Direction treats the issue's Expected lines as already decided, and asks only about what they leave open. The same holds for a business rule and for an earlier answer of the owner: on the issue, in the brief, or in the contract of an issue this one names. When a checked fact speaks against a decided line, say it plainly and ask that one point.
- `[judgment]` Is enough known to ask good product questions? No → back to Triage, then come back.
- `[code]` Triage already ran once, before Direction; that first visit is not counted. At most two returns from Direction to Triage. The flow task counts them; a third is refused and the issue goes to the state Needs information.
- `[judgment]` Before the first question, list the questions you expect to ask (Q1, Q2, ...) and the facts each rests on. The goal is an overall picture, not a deep one.
- `[code]` The `junior-analyst` checks those facts and writes them in the Triage record's `factCheck` field (the record refuses a line in another form, and a 9th line). Read it with `issuekit show <N> --piece triage`.
- `[judgment]` The two of you talk, at most 2 rounds; no code counts them.
- `[judgment]` A question that rests on a wrong or not found fact is fixed or dropped before you ask.
- `[judgment]` The first question carries a short list of the facts, each with where it was read.
- `[judgment]` A fact found later that changes an earlier question: say it plainly ("I said X; the code says Y"), then ask again only the questions it changed.
- `[judgment]` Ask only what the owner alone can decide. One question per round, your recommendation first, options checked against the code, each with what it does, its upside and its downside, and a free answer.
- `[judgment]` No technical questions to the owner (tables, modules, routes) and no detail of the solution (a rare case, the text of a button). Those belong to Design. A question is about the problem or the goal.
- `[code]` Every question goes through a tool, never plain chat. One decision, one channel.
- `[judgment]` Quote a business rule word for word. A paraphrase drifts.
- `[judgment]` A loose word names the existing thing. It is not an order to rename or rebuild it.
- `[judgment]` Push back on scope. Extras go on a "Later" list, not into this issue.

## Stop: the owner confirms

One short form: one note with a line per item, the owner's words quoted where they gave them, and under it one `confirm` field for all of it (the tool writes its picks: Right, Something is wrong, Not needed). Never a question per line. The note holds what he said and what you read; a suggestion goes in a select of its own on the same form. Nothing left open → this form is the only one. How far has no card of its own: it follows the project's default. The items:

1. The goal.
2. Each product decision.
3. What done is.
4. How far the work may go without him: the project's default stop, for any stop of the route (also `merged` and `go live`). No How far card is asked. The note names the stop the issue follows. Only when the owner says this issue is different, ask with the ask tool, `kind: "how-far"` and the issue; the tool gives the stop points of the route with their meaning in this project, the default first (`plugin/docs/process/ways-of-working.md`). A project with no default stop is asked once, with `kind: "default-stop"`; every later issue follows it. The stop is saved with the issue when it enters Contract: the answered card, else the default.
5. The proof, at high level only: whether this issue needs a proof in production, and what must be seen. Bring your recommendation, grounded in what you read. Do not ask how the proof is run: the Design writes that, per change, after the code is read. An issue that needs no code has no Design: ask its full proof here (the page or the command), because the contract keeps it.

## Stop for a bug on the bug route

The cause is written in the Triage record. The owner was not asked before it.

- `[judgment]` One short form (a note and its `confirm`, as above), and nothing else: the goal, what done is, the proof.
- `[judgment]` No product questions, no interview rounds, no fact check first. How far follows the project's default, as above.
- `[judgment]` Each bug gets its own form, one issue at a time.

## Stop for a small change

- `[judgment]` One short form (a note and its `confirm`, as above), and nothing else: the goal, what done is, the proof.
- `[judgment]` Ask the full proof, as for an issue with no code: the page or the command. There is no Design to write it later.
- `[judgment]` Each small change gets its own form.

A line he did not confirm is not a decision: ask again or drop it. The default stop is the one exception: it stands without a confirmation on each issue. The project's settings confirm no other stop.
Owner away → state Waiting for the owner, with the lines to confirm.

## Next

Contract.
