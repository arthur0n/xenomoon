---
type: verdicts
title: Each app pod syncs itself after a deploy
description: Each new app pod, once listening, sends the sync PUT to its own /api/inngest, retries a few times, then logs a failure line and keeps serving; a manual PUT resync is the fallback.
status: stable
tags: [inngest, sync, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.141Z }
---

Each new app pod, once listening, sends the sync PUT to its own /api/inngest, retries a few times, then logs a failure line and keeps serving; a manual PUT resync is the fallback.

## Why

The server never re-syncs a healthy app, so without it a deploy's function changes are not seen.
A failed sync must not stop an app that can serve.

## Context

INNGEST_ENABLE_UNAUTHED_SYNC must not be set to false: outside dev mode the SDK then refuses every unsigned request, the self PUT included (inngest 4.25.0, InngestCommHandler.js handleAction).
Attempts, delay and per-attempt timeout are settings with a ceiling; the body of a non-2xx answer is released before the retry.
The SDK's own register-failure log lines are kept; they are the same lines a manual resync writes.

## Rejected

## Consequences
