---
type: verdicts
title: Each outbound request has its own timeout
description: Every outbound request from a step, the token request included, gets its own AbortSignal.timeout, a new signal per call and per retry, covering headers and body; a timeout is a transport error the step retries.
status: stable
tags: [inngest, connections, network, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:51.151Z }
---

Every outbound request from a step, the token request included, gets its own AbortSignal.timeout, a new signal per call and per retry, covering headers and body; a timeout is a transport error the step retries.

## Why

Without a limit, a hung connection holds the step.

## Context

Example: 30 seconds, a constant in each connection.
Adds to connection-shared-layer-vendor-neutral: a fresh signal per attempt, the body read included, and the retry belongs to the Inngest step.

## Rejected

## Consequences
