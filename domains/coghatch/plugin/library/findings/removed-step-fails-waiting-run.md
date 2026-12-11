---
type: findings
title: A removed step fails the run waiting on it
description: A run waiting on a step that a deploy removed fails with step-not-found when the server asks the new code for that step.
status: stable
tags: [inngest, deploy, steps, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.647Z }
---

A run waiting on a step that a deploy removed fails with step-not-found when the server asks the new code for that step.

## Why

The server targets the step by its hashed id, and code that no longer declares it cannot run it.

## Context

SDK inngest 4.25.0, components/execution/engine.js: a requested step that is never found sets a step-not-found checkpoint, answered as a retryable 500; the run fails only after its retries.
Removing a step is safe when no run can hold it (it was never deployed), or when the window is seconds long and the requestor can send again.

## Rejected

## Consequences
