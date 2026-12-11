---
type: findings
title: Inngest chart Postgres password must be hex
description: The Inngest chart puts the bundled Postgres password into the database URI unescaped, so the password is generated as hex only.
status: stable
tags: [inngest, helm, postgres, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.718Z }
---

The Inngest chart puts the bundled Postgres password into the database URI unescaped, so the password is generated as hex only.

## Why

A password with URI-reserved characters breaks the connection string the server receives.

## Context

Chart 0.3.1; generated with openssl rand -hex 16.

## Rejected

## Consequences
