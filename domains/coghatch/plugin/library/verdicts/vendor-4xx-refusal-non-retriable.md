---
type: verdicts
title: A vendor 4xx is a refusal, except 401, 408, 429
description: A vendor 4xx other than 401, 408 and 429 is a refusal thrown as NonRetriableError; a 5xx, a timeout, 401, 408 and 429 are retried by the step.
status: stable
tags: [inngest, retries, connections, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.632Z }
---

A vendor 4xx other than 401, 408 and 429 is a refusal thrown as NonRetriableError; a 5xx, a timeout, 401, 408 and 429 are retried by the step.

## Why

A refusal answers the same on every retry, so retrying only delays the failure.
401, 408 and 429 can clear on a later attempt.

## Context

Adds the concrete status split to no-retry-when-outcome-cannot-change.
Exception: a vendor with versioned writes can need its own split: 401, 409 (version conflict) and 429 retried, any other 4xx, 408 included, refused.

## Rejected

## Consequences
