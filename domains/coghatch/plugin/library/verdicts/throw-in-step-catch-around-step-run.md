---
type: verdicts
title: Throw inside the step, catch around step.run
description: A step throws on failure so Inngest retries it; a failure that must not stop the run is caught around step.run after the retries and recorded in the run result.
status: stable
tags: [inngest, retries, errors, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.189Z }
---

A step throws on failure so Inngest retries it; a failure that must not stop the run is caught around step.run after the retries and recorded in the run result.

## Why

A step that swallows a passing error is never retried by Inngest.
Caught after its retries, the failure is recorded (for example { failed }) and the next steps still run.

## Context

A refusal inside the step is a NonRetriableError, so the catch sees it at once.
A step whose failure must stop the run comes first and is not caught.

## Rejected

## Consequences
