---
type: verdicts
title: Boot-time schema changes run idempotently on every boot
description: A removed index is dropped with DROP INDEX IF EXISTS on every boot, which is idempotent, so any later boot of a new pod heals an index an old pod recreated during a rolling update.
status: stable
tags: [postgres, kubernetes, boot, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.545Z }
---

A removed index is dropped with DROP INDEX IF EXISTS on every boot, which is idempotent, so any later boot of a new pod heals an index an old pod recreated during a rolling update.

## Why

During a rolling update old and new pods run together; an old pod can recreate an index a new pod dropped, or write a table in the old shape.
A rolling update starts no old pod after the new ones are ready, except a crash restart, so the next new boot ends the drift.

## Context

Example: every boot runs DROP INDEX IF EXISTS for a removed unique index, with no replacement index.

## Rejected

Special code for a batch in flight during a rolling restart: instead, old columns stay and are back-filled.

## Consequences
