---
type: verdicts
title: A failed write fails the run
description: A failed write in a worker fails the Inngest run and the output names the item and the reason, instead of being logged while the run continues.
status: stable
tags: [inngest, errors, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.330Z }
---

A failed write in a worker fails the Inngest run and the output names the item and the reason, instead of being logged while the run continues.

## Why

Inngest shows a failed run and its reason, which is easier to see than a log line.

## Context

Exception: a part whose failure must not stop the run is recorded after its retries, and the run goes on.

## Rejected

## Consequences
