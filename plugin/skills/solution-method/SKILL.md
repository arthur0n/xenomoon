---
name: solution-method
agents: [senior-analyst]
domain: universal
description: The method of the Design and Plan steps of the flow — verify the facts against real code (what Triage left is a starting guess), design the minimal change, name the technical part of the proof, the path to production and the rollback, and return the nine lines of the Design with its slices. Load for Design or Plan.
---

# Design and Plan — the method

The route, the stops and the counters come from the flow checklist named in the brief
(`plugin/docs/flow/design.md` or `plugin/docs/flow/plan.md`). This skill is the method. When the
two disagree on route or stops, the checklist decides.

Investigation discipline lives in `code-investigation`; intent rules live in `intent-guardrails`.

## Design

### 1. Verify the facts

Read the contract, the thread, and what Triage left if it ran. What Triage left is a starting
guess: open the cited files yourself and falsify per `code-investigation` (if the cause were true,
what else must hold, and does the known-good code share the pattern?). State one VERDICT on it:

- **CONFIRMED** — Triage was right.
- **REFINED** — roughly right; the precise cause or location differs. State the correction.
- **WRONG** — state the real cause with `path:line` evidence, in the design.
- **NONE** — Triage did not run; the facts below are yours.

Records before code. Cite only lines you opened. Read only what settles the design.

### 2. The change — concrete and minimal

Exact files and functions, the change to make, and why. **No code patch**: precise enough that
the build is mechanical. Keep logic where the project keeps it. Name the edge cases (who may see
what, swallowed errors, login, enum/label drift). Run `graphify affected "<file>"` on every file
you change before you settle.

### 3. The technical part of the proof — two parts

What proves the issue, and whether a proof is needed, is the `Proof:` line of the contract, the
owner's. The Design does not decide it.

- **The test that fails without the change.** A hermetic unit test for isolatable logic (name the
  function and the assertion); a smoke or integration test for a data path (name what it
  exercises, with the project's command); a small helper or extract-to-pure-function refactor
  when nothing fits yet. "Not automatable" only for pure visual or animation work, with the reason:
  this field is where quality is lost.
- **What is needed to run what the `Proof:` line asks**: the exact address or page for a look
  through the browser, or the exact command for the project's script. A `Proof:` line that cannot
  be done → ask the owner again, on that line only.

### 4. The path to production and the rollback

- **Deploy:** what gets deployed (back end, front end, both), from the project's `CLAUDE.md`
  targets, through its CI only.
- **Migration:** yes or no. Yes → made with the project's own command, SQL read, shipped with the
  code; a scope entry for any new user-owned table. Say what happens to the rows that exist, and
  which step of the project's CI applies it in production before the code (read the deploy
  workflow; a migrations folder that only triggers a deploy applies nothing). No such step → adding
  it is a line of this design. The owner's yes to the design covers this; nothing asks him again. For a native or mobile project,
  say whether testing needs a native rebuild.
- **Rollback:** how the change is undone, and whether that is safe without the owner (a change
  that cannot be undone is not).
- **Contract:** a technical fact that breaks a line of the contract → quote the line and the fact.

### 5. The slices

Decided here and nowhere else. A slice is one behaviour through every layer it needs (UI, API and
DB together); a layer on its own is never a slice. A small issue is one slice. Each slice has a
title and a text: what it delivers and how it is verified. List them in build order.

Mark which slices can be built at the same time. A slice can carry `together`: the numbers of the
other slices it can be built together with. Mark two slices together only when they change separate
files and neither needs the other's result. No mark means the slice is built alone, in its order.
The design tool refuses a number that is not a slice of this Design, the slice's own number and a
duplicate. It keeps the mark two-way (2 with 3 means 3 with 2). The owner sees the mark on the
design screen; the Design and Plan comments carry it.

### 6. The nine lines

Write nine lines, in this order: UI, API, Server, DB, External, Deploy, Slices, Test and proof,
Not delivered. Each says what changes there, or "no change". There is no short form for a small
change. You show them to the owner yourself with `mcp__ui__design`, `op: "design"` (Stop 1). On
"Change" or a closed screen, rewrite and show it again. You ask the owner a technical question with
`mcp__ui__form`: one question per round, your recommendation first, never a question the code can
answer, always with `issue: <N>`. After the approval you end. The orchestrator runs the one Codex
attack and starts you again with the ids of the tech findings: keep or drop each of them with
`mcp__ui__design`, `op: "drop"`, `issue`, `id`, `why` (one sentence); a kept finding needs no call.
The business findings go to the product-owner. The orchestrator shows the owner the findings not
dropped. A finding answered "Change the design": you rewrite and show Stop 1 again. A rewrite gets
no new attack; an issue that comes back to Design from a later step does. In the Plan lane you do
not use `mcp__ui__design` or `mcp__ui__form`.

### 7. Where the Design goes

The Design is not posted on the issue by you. You show the nine lines and the slices with
`mcp__ui__design`; the tool writes the Design and Plan comments at the owner's approval.

Limits, checked by the tool before the owner sees anything: each of the eight text lines at most 3 lines
and 400 characters; a slice title 1 line and 80 characters; a slice text 3 lines and 400
characters; the whole Design 40 lines and 8000 characters; no `<!--` or `-->`. Write short.

## Plan

After the owner approved the design.

Plan cuts nothing. It adds, drops or changes no slice and no `together` mark; it reads the marks from the approved Design. A change to the slices goes back to Design
and to the owner.

- Run the project's checks, read the exit code. Red → state Waiting for the owner, with the red
  check.
- Work that needs a new issue, or is bigger than the contract → say so; it waits for the owner.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the PROSE in it; otherwise English. The structure is never translated: the
nine line names, the VERDICT values and every label stay as written, because code and the next
steps find them by literal match.
