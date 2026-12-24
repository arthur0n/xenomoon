# Direction

Agent: `product-owner`, foreground only (its questions pause for an answer). Job: the goal of the issue from the business side, confirmed by the owner.
Facts are your job. Decisions are the owner's.

## Do

- `[judgment]` Read first: the issue and its comments, the project's `CLAUDE.md` index, its business rules, what Screening and Triage left. Never ask what the repo can answer.
- `[judgment]` Is enough known to ask good product questions? No → back to Triage, then come back.
- `[code]` Triage already ran once, before Direction; that first visit is not counted. At most two returns from Direction to Triage. The flow task counts them; a third is refused and the issue goes to the state Needs information.
- `[judgment]` Before the first question, list the questions you expect to ask (Q1, Q2, ...) and the facts each rests on. The goal is an overall picture, not a deep one.
- `[code]` The `junior-analyst` checks those facts and writes them in the Triage record's `factCheck` field (the record refuses a line in another form, and a 9th line). Read it with `issuekit show <N> --piece triage`.
- `[judgment]` The two of you talk, at most 2 rounds; no code counts them.
- `[judgment]` A question that rests on a wrong or not found fact is fixed or dropped before you ask.
- `[judgment]` The first question carries a short list of the facts, each with where it was read.
- `[judgment]` A fact found later that changes an earlier question: say it plainly ("I said X; the code says Y"), then ask again only the questions it changed.
- `[judgment]` Ask only what the owner alone can decide. One question per round, your recommendation first, options checked against the code, and a free answer.
- `[judgment]` No technical questions to the owner (tables, modules, routes). Those belong to Design.
- `[code]` Every question goes through a tool, never plain chat. One decision, one channel.
- `[judgment]` Quote a business rule word for word. A paraphrase drifts.
- `[judgment]` A loose word names the existing thing. It is not an order to rename or rebuild it.
- `[judgment]` Push back on scope. Extras go on a "Later" list, not into this issue.

## Stop: the owner confirms

One message, one line per item, his words quoted beside each:

1. The goal.
2. Each product decision.
3. What done is.
4. How far the work may go without him: follow the project's default stop, or pick another stop. Ask with the ask tool, `kind: "how-far"` and the issue; the tool gives the stop points of the route with their meaning in this project, the default first (`plugin/docs/process/ways-of-working.md`).
5. The proof, at high level only: whether this issue needs a proof in production, and what must be seen. Bring your recommendation, grounded in what you read. Do not ask how the proof is run: the Design writes that, per change, after the code is read. An issue that needs no code has no Design: ask its full proof here (the page or the command), because the contract keeps it.

A line he did not confirm is not a decision: ask again or drop it. The project's settings cannot confirm this stop.
Owner away → state Waiting for the owner, with the lines to confirm.

## Next

Contract.
