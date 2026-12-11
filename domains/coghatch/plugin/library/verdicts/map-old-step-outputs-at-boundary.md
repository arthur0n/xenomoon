---
type: verdicts
title: Map old step outputs at the step boundary
description: When a step's output shape changes while a run from the old code can still be in flight, the new code maps old memoized outputs at the step boundary and keeps the step id, so a run resumed after the deploy can read them.
status: stable
tags: [inngest, memoization, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.521Z }
---

When a step's output shape changes while a run from the old code can still be in flight, the new code maps old memoized outputs at the step boundary and keeps the step id, so a run resumed after the deploy can read them.

## Why

Old outputs replayed into new code (null, booleans, a bare string) are read as the new shape and fail.

## Context

Where no old run can be in flight, a changed output needs no mapping.

## Rejected

## Consequences
