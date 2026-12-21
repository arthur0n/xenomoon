---
type: findings
title: Inngest restarts keep runs
description: "Runs and events survive a self-hosted Inngest server redeploy and Postgres and Redis pod restarts: runs live in Postgres, queue state in Redis when AOF is on and kept on its PVC, replayed at start."
status: stable
tags: [inngest, postgres, redis, recovery, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.602Z }
---

Runs and events survive a self-hosted Inngest server redeploy and Postgres and Redis pod restarts: runs live in Postgres, queue state in Redis when AOF is on and kept on its PVC, replayed at start.

## Why

Measured, so persistence is a proven property, not an assumption from the docs.

## Context

Proof method: helm upgrade of the server, delete the Postgres and Redis pods, then read an earlier run by id through the authenticated API and check AOF.
Run on kind on 2026-10-29 (chart 0.3.1, server v1.47.0).

## Rejected

## Consequences
