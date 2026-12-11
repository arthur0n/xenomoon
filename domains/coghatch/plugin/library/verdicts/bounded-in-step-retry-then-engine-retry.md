---
type: verdicts
title: Bound the retry inside a step
description: A retry inside a step, such as on a version conflict, is bounded (for example 3 after the first try); when they are used up the step fails as retryable and Inngest retries it later.
status: stable
tags: [inngest, retries, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.485Z }
---

A retry inside a step, such as on a version conflict, is bounded (for example 3 after the first try); when they are used up the step fails as retryable and Inngest retries it later.

## Why

The bound hands the remaining retries to Inngest, which tries the step again later.

## Context

Each in-step retry rebuilds from the current state the vendor returns; a conflict with no current version is not retried.

## Rejected

## Consequences
