---
type: findings
title: Run history keeps step inputs, outputs and errors
description: The Inngest run record keeps every step's input and output and the run's error text, so any value placed there stays in the server's run history.
status: stable
tags: [inngest, security, observability, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.873Z }
---

The Inngest run record keeps every step's input and output and the run's error text, so any value placed there stays in the server's run history.

## Why

A vendor refusal reason added to an error can repeat the refused value, and it stays in the run history.

## Context

Keep ids, emails and channels out of run answers and failure texts, and redact error texts before cutting them (see error-redaction-before-truncation).

## Rejected

## Consequences
