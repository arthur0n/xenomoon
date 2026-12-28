---
name: tasks-mcp
agents: [workers]
domain: universal
description: Use mcp__ui__tasks as your plan and scratchpad inside any agent run — the PLAN → EXECUTE → VERIFY protocol. Decompose the brief into a real task list (3-8 tasks, never one umbrella task) BEFORE acting, update per step as you work, verify the brief is fully covered, then close out in one call (op complete_open). Visible in the UI right rail and persistent across sessions.
metadata:
  type: utility
---

# Tasks MCP — Plan & Scratchpad

`mcp__ui__tasks` is a persistent task board (`.xenomoon/tasks.json`, shown in the UI right rail).
Calling it never pauses the session — call it freely between other tool calls. **Every result
of the main agent lists the tasks still OPEN (with their ids)** — read it to see what's left and
to get the `id` you need for `update`/`remove`. **A helper agent gets one line** after `add`,
`update`, `remove` and `complete_open`: the new task numbers, the task and its state, or the
tasks `complete_open` closed and those of yours still open. Lost
numbers: send `{op:"next", issue:<your issue>}`; no issue number: `{op:"next"}`, the board is
under the refusal line.

**Every run has three phases — PLAN → EXECUTE → VERIFY:**

1. **PLAN — before your first file read or tool action:** decompose the brief into the REAL
   step list (typically 3–8 tasks) and batch `op:"add"` them. ONE umbrella task for a
   multi-step brief is a protocol violation, not a style choice — the board is where the
   human watches your plan and your progress.
   Name the issue you work on with `issue: <N>` on each add (a top-level `issue` on a batch
   covers every item). The board then draws your tasks under that issue's row and counts
   the agents working on it.
   A builder first checks the Design's slices against the brief, then adds its own steps on top.
2. **EXECUTE:** one `in_progress` at a time; `done` the moment a step finishes. A step you
   discover mid-run is ADDED to the board before you do it — never silently done off-book;
   a step that turns out unneeded is `remove`d with the reason in its `note`.
3. **VERIFY — before any handoff or return:** re-read the brief against the board. Every
   requirement covered by a `done` task? Anything missed becomes a task NOW — do it, or
   report it open in your receipt. Only after this pass do you close out (below).

```jsonc
{ "op": "add", "issue": 84, "tasks": [ { "title": "Build scene", "owner": "agent" } ] } // batch at start
{ "op": "update", "id": "t3", "status": "in_progress", "note": "scratchpad" } // by id, from the OPEN list
{ "op": "update", "id": "t3", "status": "done" }
{ "op": "remove", "id": "t3" }                                               // step turned out unneeded
{ "op": "complete_open" }                                                    // close ALL your open tasks at once
{ "op": "flow", "issue": 84 }                                                // issue enters the flow at Screening
{ "op": "flow", "issue": 84, "to": "design" }                                // one call per step change
{ "op": "flow", "issue": 84, "to": "done" }                                  // from proof; or before contract once the issue is closed
{ "op": "flow", "issue": 84, "to": "waiting-owner", "why": "…", "accept": true } // from fix only: ask the owner to accept known problems, named in why (500 characters at most); never for a wait on something missing
{ "op": "next", "issue": 84 }                                                // read-only: where it is, may you stop, the moves
```

- **`update`/`remove` target a task by `id`** (e.g. `t3`), NOT by title. The id comes from the
  add result / the OPEN list in every tool result. (Updating by title silently does nothing.)
- **`flow` tasks** (one open per issue) are not part of your scratchpad:
  `complete_open`, `update` and `remove` leave an open one untouched, so it may still show OPEN
  after your self-gate. Only op `flow` changes it: send `issue` and `to` (a step or waiting-state
  id), never a title or status (refused). The tool keeps the step and counts the triage and fix
  budgets; it refuses a move the flow does not have and names the allowed ones, and each result
  starts with where the issue is and its allowed next moves. Op `next` (read-only, one line, the
  same values) gives that line without a move: call it before you end a turn. A first call may name a later step
  (`to: "review"`) to place an issue already in progress. Only `to: "done"` closes it: from proof,
  or from screening, direction or waiting-owner entered from them once the GitHub issue is closed
  (`issuekit close <N> --reason "not planned"` first; refused while it is open). That early close is not a delivery.
- **Removing open issues from the board:** only on the owner's word, and only the main session.
  Do not use `remove` (refused). File one card for all of them:
  the ask tool, `kind: "remove-issues"`, `issues: [84, 85]`.
  His Yes on that card removes them all; their GitHub issues stay open.
- **A removed issue stays off.** `flow` on it is refused: stop that work and drop its handoff.
  Only when the owner asks to start it again: `{ "op": "restart", "issue": 84 }`. It starts from zero.
- `owner`: `"agent"` (default), or `"user"` for an ASYNC TODO: a real to-do the owner must do (an
  asset to supply), never a question or a reminder. A title ending in `?` is refused: a question goes
  through the ask tool. Each ASYNC TODO raises an alert for the owner and never blocks the agents.
  An ASYNC TODO about an issue names it like any task: `issue: <N>` on a single add, on an item
  of `tasks`, or once at the top of a batch for every item that names none. The card then reads
  "#N: <title>", so do not write the number in the title.
  `note` is free-text scratchpad.

## Self-gate (after the VERIFY pass) — mandatory

The last thing you do before calling a handoff tool or ending your run — AFTER the
verify pass above, never instead of it:

```jsonc
{ "op": "complete_open" } // marks every task you own done, in one call
```

Then check the result: it must show **no OPEN tasks** of yours (an open `flow` task excepted). `complete_open` is idempotent and
needs no ids — one call closes your whole scratchpad, so closing can never be half-done. (The
server also closes your tasks automatically when your run finishes, but call `complete_open`
yourself so the board is clean the instant you hand off, not a moment later.) Prefer one
`in_progress` task at a time and mark steps `done` as they finish, so the live board reflects
your real progress.
