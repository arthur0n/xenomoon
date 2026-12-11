---
type: findings
title: Inngest server exits while its database is away
description: While Postgres or Redis is down the Inngest server exits with code 1 and the kubelet restarts it until the database answers; the runs survive.
status: stable
tags: [inngest, kubernetes, recovery, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.753Z }
---

While Postgres or Redis is down the Inngest server exits with code 1 and the kubelet restarts it until the database answers; the runs survive.

## Why

A restarting server pod during a database restart is expected recovery, not a new fault.

## Context

Error line: error creating redis client: ... connection refused, exit 1. Server v1.47.0.

## Rejected

## Consequences
