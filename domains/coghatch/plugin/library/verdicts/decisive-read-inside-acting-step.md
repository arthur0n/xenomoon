---
type: verdicts
title: The step that acts reads the state itself
description: A step that acts on state another run can change (the send, the batch open, the stop) decides from the database inside its own body, at the moment it runs, never from an earlier step's memoized answer.
status: stable
tags: [inngest, memoization, steps, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.911Z }
---

A step that acts on state another run can change (the send, the batch open, the stop) decides from the database inside its own body, at the moment it runs, never from an earlier step's memoized answer.

## Why

Inngest memoizes step results, so on a rerun an earlier answer can be stale: a check answered before another run stopped the work still said go.
With the table as the decider, a cancelled batch sends nothing, also on a replay.

## Context

The sending step reads, as it sends, whether each item is still ready; a stop cancels the items in the same transaction.

## Rejected

Reading only the parent batch row inside the send steps: the items of a stopped batch can still look ready.

## Consequences
