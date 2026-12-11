---
type: findings
title: Redis major change needs a fresh PVC
description: An RDB or AOF written by a newer Redis major does not load in an older one, so moving Redis down a major needs a fresh PVC; a Postgres major change needs a dump and restore.
status: stable
tags: [redis, postgres, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.485Z }
---

An RDB or AOF written by a newer Redis major does not load in an older one, so moving Redis down a major needs a fresh PVC; a Postgres major change needs a dump and restore.

## Why

An RDB or AOF from a newer major does not load in an older one.

## Context

Example: moving a Redis pin from 7.4.11 down to 7.2.17 means recreating the PVC that 7.4.11 wrote; this follows from the file format rule and was not seen as a failure.

## Rejected

## Consequences
