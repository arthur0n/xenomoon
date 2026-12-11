---
type: findings
title: Uninstalling the Inngest release is a full reset
description: helm uninstall of the Inngest release removes its namespace with both database PVCs, the chart Secrets and any Secret made by hand in that namespace, and with them any app schema kept on that Postgres.
status: stable
tags: [inngest, helm, recovery, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.865Z }
---

helm uninstall of the Inngest release removes its namespace with both database PVCs, the chart Secrets and any Secret made by hand in that namespace, and with them any app schema kept on that Postgres.

## Why

Nothing survives: run history, queue state and any app tables kept on the bundled Postgres go with it.

## Context

Chart 0.3.1 on kind; an app that creates its tables at boot gets them back empty.

## Rejected

## Consequences
