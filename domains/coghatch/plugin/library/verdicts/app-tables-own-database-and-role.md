---
type: verdicts
title: App tables in their own database and role on Inngest's Postgres
description: The app keeps its tables in a separate database on the Postgres server the Inngest chart runs, owned by its own role with Inngest's database closed to it, and creates them at boot.
status: stable
tags: [postgres, inngest, security, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.781Z }
---

The app keeps its tables in a separate database on the Postgres server the Inngest chart runs, owned by its own role with Inngest's database closed to it, and creates them at boot.

## Why

The Inngest server migrates its own tables on upgrade, so the app never writes into them.

## Context

The app refuses to boot when the database refuses it, and the error names the config key of the database URL.

## Rejected

## Consequences

Adds to the shared harness-own-database-on-shared-postgres: own role as well as own database, with the engine's database closed to it.
