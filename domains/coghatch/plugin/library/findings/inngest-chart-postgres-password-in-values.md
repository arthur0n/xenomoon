---
type: findings
title: Inngest chart Postgres password is a Helm value
description: The Inngest chart has no existingSecret key for its bundled Postgres, so postgresql.auth.password is a Helm value and helm get values shows it.
status: stable
tags: [inngest, helm, postgres, secrets, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.851Z }
---

The Inngest chart has no existingSecret key for its bundled Postgres, so postgresql.auth.password is a Helm value and helm get values shows it.

## Why

Anyone with read access to the Helm release can read the database password.

## Context

Chart 0.3.1, read 2026-10-24. The chart makes the Postgres Secret and the server URIs from this value.
Exception to the domain pack record `secrets-handling`: with this chart the password cannot come from a Secret that already exists.

## Rejected

## Consequences

With chart 0.3.1 the password lives in the Helm release record.
