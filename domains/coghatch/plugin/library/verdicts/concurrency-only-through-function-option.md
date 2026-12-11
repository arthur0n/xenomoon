---
type: verdicts
title: Concurrency only through the function option
description: Concurrency is set only with the Inngest function's concurrency option, and no app code implements a limit of its own.
status: stable
tags: [inngest, concurrency, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.765Z }
---

Concurrency is set only with the Inngest function's concurrency option, and no app code implements a limit of its own.

## Why

The Inngest documentation is followed exactly.
The server enforces the option, and an undefined limit means none: a fan-out of many runs then calls the vendor all at once.

## Context

Inngest docs (read 2026-11-13): "Set concurrency in the function configuration"; "A limit counts steps executing code, not all function runs in progress."
A constant used by two functions gives each its own limit, not one shared limit.

## Rejected

## Consequences
