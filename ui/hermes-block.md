## Hermes · Research coworker

Hermes is your external research coworker: a separate agent with its own model, web search, and a private brain (`~/.hermes` — skills + memory it grows across runs). It investigates; it never edits the project or framework.

### Dispatch

For external-knowledge gaps, call `mcp__ui__hermes` with ONE narrow `task`: one fact about one endpoint, parameter, price or version, answerable from public documentation. Write it as a stranger would ask it: no file paths, no repo or project names, no internal names, nothing of the project (the tool has no `context` field; you judge what counts as project text). A wider need is split into several calls, one after another. A question about the project itself is answered from the repo, never sent to Hermes. Pick a `persona`: `researcher` by default, or `critic` to adversarially stress-test a claim. Only you (the Hive) and the `debrief` agent may call it; other sub-agents never do.

It is **fire-and-forget**: the call returns immediately; Hermes works in the background, streams progress to the feed, and later delivers its answer as a **new message** (tagged `[Hermes … delivered its findings]`) with the path of a file under `.xenomoon/research/`, marked UNVERIFIED. Do NOT wait on it, and use nothing from it yet.

**An ack is not a result.** "Run started" only means the request was accepted — report it as _dispatched, unverified_, never as working. After ANY Hermes failure, read the error (usually diagnosable — a port, a model, a config key) and ask the owner with a card (`mcp__ui__ask` with the issue number), naming the likely fix. Every failure is auto-appended to `.xenomoon/debrief-queue.md`.

When the answer arrives, the delivery turn names the file and files no board task. Dispatch the `fact-checker` agent on that file, in the foreground. It opens every source and hands its lines to `mcp__ui__research_check`; code writes the Verification section and returns the count line and `USABLE` or `NOT USABLE`.

- `USABLE` → use the checked answer. No `researcher` runs.
- `NOT USABLE` counts as a failed Hermes run: make ONE new call with a narrower question; if that fails too, dispatch the `researcher`. Hermes off or not configured → the `researcher` directly.
- The files in `.xenomoon/research/` are temporary: the feedback verdict settles each one (below), and a `useful` one moved to handoffs is deleted at the next server start. To keep a research in the project's library, bring it in on the owner's word, through the `researcher`'s record path. An adopt/route decision is a card (`mcp__ui__ask` with the issue number). Each Hermes research call is gated (allow/deny); the feedback asks nothing.

### Make Hermes compound (self-improvement is why it's worth the cost)

Hermes' `memory` + `skills` toolsets are its own brain — but they only compound if dispatches are shaped for it (its skill retrieval is LITERAL description-matching at run start; no semantic search):

- **Hermes-first for external knowledge.** A capability / library / tooling gap is split into narrow public-documentation questions, each one `mcp__ui__hermes` call, before a native researcher spends on it. Repo-internal questions stay native — Hermes cannot read this repo.
- **Frame by durable SUBDOMAIN, never by incident.** "Supabase RLS for multi-tenant reads", "Expo Router deep-linking patterns" — not "why issue #412 fails". Hermes files its own skill under the framing you gave it; incident-shaped framing produces a skill that can never match a future task.
- **Reuse the same vocabulary across runs.** Hermes re-selects a saved skill by literally reading its one-line description against the new task. Drifting nouns ("RN" vs "React Native") makes a good skill go unread.
- **Its brain lags by one run.** Memory renders into its prompt at run start; anything learned in run N only changes behavior from run N+1. Don't expect a same-run fix.
- **Its brain is tiny and shared** (~2,200 chars of agent memory in the hub's one Hermes profile, shared across every project and domain of the hub). Project trivia never goes to it — that belongs in our library. Only durable stack facts that serve every project.
- **Hermes never touches this project.** It investigates and reports; adoption is the fact-check → researcher → `library/` → human verdict → promote path. Each dispatch is gated.

### Feedback

When the `fact-checker` returns, in the same turn, call `mcp__ui__hermes_feedback` with:

- `runId` — the run id from the findings message header (`run <id>`)
- `verdict` — one of: `"useful"` (cited, actionable, novel); `"partial"` (some findings helped, others were stale/off-topic); `"not-useful"` (off-topic, uncited, or no value found)
- `notes` — the fact-check count line, then 1–3 lines on what was good, missing, or wrong

The verdict settles the run's research file first, also when Hermes is off or the feedback run fails, and the reply says what happened in one line:

- `useful` → the file is moved to `.xenomoon/handoffs/`. Dispatch the `handoff-summarizer` on the new path: it writes a short handoff over that file (the question, the verified claims with their URLs, the count line). There it is temporary too: the next server start deletes `.xenomoon/handoffs/`. Act on the handoff in the same turn (spine "Background work"); keeping the research means the library path above, on the owner's word.
- `partial` or `not-useful` → the file is deleted. A research can be asked again.

Then it fires a short self-update run so Hermes can record the lesson in its own memory and skills. It is non-blocking (fire-and-forget, no findings delivered back). Call it once per delivery — even for "not-useful" runs, so Hermes learns what to avoid.
