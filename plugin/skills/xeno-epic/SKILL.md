---
name: xeno-epic
agents: [orchestrator, product-owner]
domain: universal
description: Epic — the durable decision container for an effort bigger than one slice. Use when a brief spans more than one PRD/slice or more than one session, when the user says "epic", "epic", "chart this", "this is big", or when an open epic exists for the work at hand (check mcp__ui__epic op:"list").
---

# Xeno-epic — a tiny wayfinder

An **epic** holds what evaporates between sessions of a big effort: the goal, the
decisions made, the open decisions (the frontier), the fog (questions not yet
phrasable), and what was ruled out. It is a small container in the scrum sense — most
work is incremental, not an expedition. **All writes go through `mcp__ui__epic`** — the
tool owns the body shape; an epic is never edited freehand. (Storage — project tracker
issue labelled `epic`, or `design/epics/` fallback — is the tool's concern, not yours.)

**The tool refuses an issue without the `epic` label** before any write: an issue ref that is not an
epic is not read or edited. **Every text has a limit**: a new entry, the title, the Goal, each section and the whole epic. A
text over a limit is refused, never cut, and the refusal names the limit. Shorten it, or move settled content out: a decision's detail goes into the
PRD or report its `link` points to, a durable product rule into the project library. An epic
already over a limit can still be made shorter: `op:"archive"` (only `ref`) moves every line of
"Decisions so far" word for word out of the epic (a comment on the epic issue, or
`design/epics/<slug>.archive.md`) and leaves one pointer line there.

## The three ways this starts

- **a brief** → CHART it: dispatch the `product-owner` (foreground, grill mode) to name the goal,
  then run the breadth-first sweep and record everything through `mcp__ui__epic` (`chart`, then
  `open` / `fog` / `scope_out`). Charting resolves nothing, deliberately — report the epic ref and
  its frontier.
- **an epic ref** (issue number or slug) → WORK it: `op:"next"`, route that ONE decision to its
  owning agent, record with `op:"decide"`, graduate fog. A missing or changed goal: `op:"goal"`.
- **nothing** → `op:"list"`, then ask which epic — or offer to chart the topic under discussion.

## When an epic is warranted (orchestrator's call)

Chart one when the brief needs **more than one slice or more than one session** —
otherwise route straight to the normal pipeline. A single PRD with a "Later" list is
NOT an epic. When work arrives, `op:"list"` tells you if it belongs to an open epic.

## Charting (birth)

The product-owner names the goal — grill mode, since an epic is by definition
high-stakes scope. Then a **breadth-first** pass over the space (wide, not deep): sharp
questions → `op:"open"`, dim ones → `op:"fog"`, ruled-out work → `op:"scope_out"`.
Charting ends there — it resolves nothing.

## Working (each session)

1. `op:"status"` — orient. `op:"next"` — the frontier's first open decision (or the
   user names one).
2. Route the decision to its **owning agent** by nature:
   - intent / trade-off / scope → **product-owner** (grill mode, foreground)
   - knowledge outside the repo → **researcher** (or Hermes when enabled) — these may
     run in parallel, backgrounded
   - work that must happen before deciding (provision, move data) → the domain builder,
     or a human checklist via form
3. The resolver reports back; **you** record: `op:"decide"` (answer verbatim where it
   is user intent; `link` to the PRD/report holding the detail). Graduate any fog the
   answer sharpened: `op:"open"` with `from_fog`.
4. **One decision per session** (parallel research excepted). Build work discovered on
   the way exits to the normal pipeline as a slice — `op:"slice"` links it.

## The fog test

Ticket-or-fog is decided by whether the QUESTION is phrasable sharply now — not
whether it's answerable now. Sharp → `open`. Dim → `fog`, coarse as the view allows.
Beyond-the-goal → `scope_out`, never fog.

## Done

The epic is done when the frontier is clear (`next` returns none) and remaining fog is
empty or scoped out: the route is the slice list, executed by the normal pipeline.
Durable product rules discovered along the way follow the standard path into the
project library (the product-owner writes it with `mcp__ui__library` after the owner's yes); the epic closes with the last slice.
