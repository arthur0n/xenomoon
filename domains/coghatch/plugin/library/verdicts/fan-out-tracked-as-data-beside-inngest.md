---
type: verdicts
title: Fan-out is tracked as data beside Inngest
description: "Fan-out is tracked in the app's own batch and item tables: one fire-and-forget event per item, each worker marks its item, and the last mark closes the batch and sends one batch-done event."
status: stable
tags: [inngest, fan-out, postgres, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.596Z }
---

Fan-out is tracked in the app's own batch and item tables: one fire-and-forget event per item, each worker marks its item, and the last mark closes the batch and sends one batch-done event.

## Why

Inngest has no built-in fan-in, and its documented shape, step.invoke in Promise.all, leaves the batch nowhere as data.
The tracking is one shared piece that any pipeline can use.

## Context

Inngest allows 1,000 steps per run, parallel steps included (research 2026-11-02).
The tables live in the app's own schema or database, never in Inngest's tables, which the server migrates on upgrade.
Control tables hold no values; a closer function triggers on batch-done filtered by pipeline.

## Rejected

step.invoke fan-in from the parent function.
A listener with a counter, or polling.

## Consequences
