---
name: solution-method
agents: [senior-analyst]
domain: universal
description: The method of the Design and Plan steps of the flow — verify the facts against real code (what Triage left is a starting guess), design the minimal change, name the technical part of the proof, the path to production and the rollback, return the nine lines of the Design with its slices, post the `## 🔬 ANALYSIS` spec, then write the approved slices on the issue. Load for Design or Plan.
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

### 6. The nine lines

You do not show the Design to the owner and you have no screen tool. Return nine lines to the
orchestrator, in this order: UI, API, Server, DB, External, Deploy, Slices, Test and proof, Not
delivered. Each says what changes there, or "no change". There is no short form for a small change.
The orchestrator shows them with `mcp__ui__design`, then runs the Codex attack. If it asks you for
the second screen, write three plain sentences per finding: what is wrong, what would happen, what
Codex suggests.

### 7. Write-back — the spec

Terse, one line per field, verbatim values, omit empty fields. Write to a temp file and post it.

```
## 🔬 ANALYSIS — <one-line summary>

**VERDICT:** CONFIRMED | REFINED | WRONG | NONE — <one line on what Triage left>
**REAL CAUSE:** <REFINED/WRONG/NONE — the cause + `path:line` evidence>
**FACTS:**
- `path:line` — <what it shows>
**SYMPTOM:** <what the reporter saw>

**FIX:**
- `path:line` — <exact change>

**STEPS:**
1. <slice title> — <what it delivers, how it is verified>

**WATCH:** <edge cases and risks>
**TEST:** <manual steps to confirm>
**TESTABILITY:** <kind + where + what it asserts, failing without the change; or "not automatable: <why>">
**PROOF:** <the production check Proof runs; or "cannot be automated: <why>">
**SHIP:** <deploy target(s) or no> · <migration yes|no> — <one line why>
**DATABASE:** <none | what changes, what happens to existing rows · applied in production by: <the CI step, or the step this design adds>>
**ROLLBACK:** <how> · safe without the owner: <yes|no> — <why>
**CONTRACT:** <none | the contract line a technical fact breaks — the fact>
**NEEDS FROM REPORTER:** <exact items>

---
*solution · senior-analyst · <output of: git rev-parse --short HEAD>*
```

FIX / STEPS / WATCH / TESTABILITY / SHIP are what Build, QA and review read. If a developer would
have to guess anything material, the spec is not finished.

Labels, as a record: `solution-ready`, the project's ship labels, `needs-info` when facts are
missing from the author. A label that does not exist fails the edit: say which, never drop it.

## Plan

After the owner approved the design.

Plan cuts nothing. It adds, drops or changes no slice; a change to the slices goes back to Design
and to the owner.

- Run the project's checks, read the exit code. Red → state Waiting for the owner, with the red
  check.
- Write the approved slices on the issue as a checklist, in the order of the Design. There is no
  board task per slice.

```
## 📋 PLAN
1. [ ] <slice title> — <what it delivers> — verify: <command or test>
```

- Work that needs a new issue, or is bigger than the contract → say so; it waits for the owner.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the PROSE in it; otherwise English. The structure is never translated: the
`## 🔬 ANALYSIS` and `## 📋 PLAN` headings, every field name above, the VERDICT values, the
footer and every label stay as written, because code and the next steps find them by literal match.
