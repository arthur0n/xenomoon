---
type: verdicts
title: Events carry ids, not data rows
description: "Events carry ids and counts, never data rows, and steps return counts only: each worker run gets a batch id and a row number and reads its own row from the app's database."
status: stable
tags: [inngest, events, steps, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.178Z }
---

Events carry ids and counts, never data rows, and steps return counts only: each worker run gets a batch id and a row number and reads its own row from the app's database.

## Why

The server drops an event over its size limit, 512 KiB in server v1.47.0.
Step outputs are stored by the server with every run.

## Context

Example: one input can hold thousands of rows of about 200 bytes each.

## Rejected

Rows in the event.
Files as the hand-off between functions.

## Consequences
