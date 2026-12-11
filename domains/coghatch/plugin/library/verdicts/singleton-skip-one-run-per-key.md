---
type: verdicts
title: One active run per key with singleton skip
description: One active run per key, such as a batch id, is declared with the function's singleton option in mode skip, which the server enforces, as a rule separate from the concurrency limit.
status: stable
tags: [inngest, concurrency, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.905Z }
---

One active run per key, such as a batch id, is declared with the function's singleton option in mode skip, which the server enforces, as a rule separate from the concurrency limit.

## Why

An event for a key whose run is still active starts no run.
Concurrency counts executing steps, not runs in progress, so it does not stop a second run of the same key.

## Context

singleton: { key: "event.data.batchId", mode: "skip" }; SDK 4.25.0 types allow mode skip or cancel.

## Rejected

## Consequences
