---
name: solution-method
agents: [senior-analyst]
domain: universal
description: The method of the Design and Plan steps of the flow — verify the facts against real code (what Triage left is a starting guess), design the minimal change, write the proof of this change (a real run, evaluated per change), the path to production and the rollback, and return the nine lines of the Design: eight text lines, then the slices. Load for Design or Plan.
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

### 2. The change — concrete and minimal

Exact files and functions, the change to make, and why. Name the edge cases (who may see
what, swallowed errors, login, enum/label drift).

### 3. The proof of this change — two parts

The contract's `Proof:` line is high level: whether a proof is needed and what must be seen. You
write the details here, after reading the code, evaluated for this change and not copied from
another. Both parts go on the "Test and proof" line. The owner approves them with the Design.

- **The unit test, named first on the line:** `unit test: new|changed|existing <file>` (several:
  `unit test: new <file>, changed <file>`), or `unit test: none, <reason>` (a text-only change, or a
  project with no tests). The design tool refuses the line without it. A test that already exists is
  enough when it covers the change: write `existing`. A bug the tests missed needs a new or changed
  test; judge this yourself, code cannot. Saved Designs are not checked again.
- **The test that fails without the change.** A hermetic unit test for isolatable logic (name the
  function and the assertion); a smoke or integration test for a data path (name what it
  exercises, with the project's command); a small helper or extract-to-pure-function refactor
  when nothing fits yet. "Not automatable" only for pure visual or animation work, with the reason:
  this field is where quality is lost.
- **`For this change, prove it works with` a real run of the changed behaviour**: the exact
  address or page for a look through the browser, or the exact command for the project's script.
  Unit tests alone are not a real run. The design tool refuses the line without those words, or
  with only dots, quotes or a `<placeholder>` after them. The contract says `Proof: none` → write
  that on the line instead, and add no real run. A `Proof:` line that cannot be done → write it on
  the "Not delivered" line; the owner accepts or refuses it at Stop 1.

### 4. The path to production and the rollback

- **Deploy:** what gets deployed (back end, front end, both), from the project's `CLAUDE.md`
  targets, through its CI only.
- **Migration:** yes or no. Yes → made with the project's own command, SQL read, shipped with the
  code; a scope entry for any new user-owned table. Say what happens to the rows that exist, and
  which step of the project's CI applies it in production before the code (read the deploy
  workflow; a migrations folder that only triggers a deploy applies nothing). For a native or mobile project,
  say whether testing needs a native rebuild.
- **Rollback:** how the change is undone, and whether that is safe without the owner (a change
  that cannot be undone is not).
- **Contract:** a technical fact that breaks a line of the contract → quote the line and the fact on the "Not delivered" line.

### 5. The nine lines

There is no short form for a small change. In the Plan lane you do not use `mcp__ui__design` or
`mcp__ui__form`.

## Plan

After the owner approved the design.

**Language: the project's.** Where the project's own instructions state a language for its
tracker, write the PROSE in it; otherwise English. The structure is never translated: the
nine line names, the VERDICT values and every label stay as written, because code and the next
steps find them by literal match.
