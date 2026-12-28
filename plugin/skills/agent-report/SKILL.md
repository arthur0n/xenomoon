---
name: agent-report
agents: [builders]
description: The agent→orchestrator handoff protocol. A backgrounded worker's relayed result string truncates on long, tool-heavy turns, so the handoff is an artifact, not a string — the worker Writes its full report to a file, and a cheap summarizer distills it. Load this whenever a task asks you to hand off a structured report to another agent, or when you are the agent distilling one. Any agent doing background work that must be handed off uses it — not only builders. Defines both sides of the contract.
---

# Handoff Report

A long background worker's relayed `result` gets clipped (the tail is lost) — so **the handoff is a FILE, not your result string**. Write the report to disk; the orchestrator reads that file, never your raw result.

`caveman` applies to everything here — the report file and the summary. Compress; fragments OK; identifiers/paths/errors exact.

## A handoff lives one run

- A handoff is a short report from a worker to the agent that dispatched it, read in the same run.
- The server deletes the whole `.xenomoon/handoffs/` folder at every start, read or not: `reapHandoffs()` (`ui/server/features/tasks/tasks-store.js:92-99`), called by `ui/server/start/project-server.js:458-460`. A restart or a framework update wipes it.
- Long research or analysis for an issue never goes there. Write it from the start to the issue's evidence folder, `.xenomoon/evidence/<owner>__<repo>/<issue>/` (kept until the issue's Proof); the handoff names that path, and the relayed line stays `<path> — gate PASS|FAIL`.
- The reader moves what must last at once: the spine's "Background work".

## Producer — you built something, now hand off

Your **last action** is to **Write your full report** to the handoff path the orchestrator gave you (e.g. `.xenomoon/handoffs/<slug>.md`). If no path was given, use `.xenomoon/handoffs/<task-slug>.md` (kebab from the task) and name it in your result. Write it **last** so it reflects final state — if you die before writing, the summarizer reports the absence (graceful, not silent-wrong).

Report fields — **`gate` FIRST** (the tail can clip; lead with the load-bearing fact):

```
gate: PASS | FAIL <layer/why>   — the project's validate/build/test output, or why you couldn't run it
files: <path — one-line reason>   (created/modified, repo-relative; one per line)
done: <what works now, one line>
caveats: <gotchas the caller must know, or none>
friction: <improvised pattern / first-attempt verify fail / scope creep / ambiguous skill — one line each, or none>
blocked: <exactly what is missing, or omit>
```

(Refactor variant: `gate` carries BEFORE-baseline + AFTER output; `friction`/`caveats` collapse to a `stopped:` line for judgment calls you halted on.)

**Your relayed result = just `<path> — gate PASS|FAIL`.** Nothing more. The path is short, so it survives even a clipped result; the file is the real handoff. Never dump the report into the result. Enforced mechanically: a SubagentStop hook blocks a prose result from any worker that wrote a handoff file, once, with this contract as the reason.

## Determinism ratchet — flag a tool-gap by DRAFTING it

The harness gets more deterministic over time only if fuzzy work becomes tools. So when you **improvise a one-off pattern no tool covers**, or **EYEBALL something a script could have decided** (a check you ran by hand, an ambiguity you settled by judgment), don't leave it fuzzy for the next run — **draft the tool**:

- Name it in the `tool-gap:` field, and Write the actual draft script to `.xenomoon/handoffs/<slug>-tool-<name>.<ext>` (or inline it if a few lines), with a one-line reason + the proposed `tools/<name>` path.
- You can't adopt it yourself (no promote tool). The orchestrator files it via `mcp__ui__promote { kind: "tools" }`, in the turn it reads the handoff, for one-approval adoption — a deterministic check graduates into the domain pack's tools.

Hold a real bar: a genuinely one-off judgment is `friction:` (or nothing), not a tool. Draft a tool when the same ambiguity will recur.

## Consumer — you are the handoff-summarizer

There is no summarizer hop: the orchestrator reads the handoff file itself. That's why `gate` leads and the report stays caveman-tight — a short, `gate`-first file is cheaper to Read than to hand to another agent to compress.

```
gate: PASS | FAIL <one-line why>
files: <count> — <names>
done: <one line>
open: <unfinished/blocked, one line> | none
```

`gate` leads. No extra fields or commentary — full detail stays in the file; the orchestrator reads it directly if it needs more.

**Missing/empty file → say so, never invent:**

```
NO HANDOFF at <path> — worker likely died before writing. Verify via git/grep + redispatch.
```

A server restart since the dispatch also explains it: the start wiped the folder, the worker may have finished.
