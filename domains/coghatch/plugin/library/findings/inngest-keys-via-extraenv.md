---
type: findings
title: Inngest keys through extraEnv, not chart values
description: Inngest event and signing keys given as chart values land in a chart-made Secret; leave them empty and inject INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY through inngest.extraEnv from a Secret made outside Helm.
status: stable
tags: [inngest, helm, secrets, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.341Z }
---

Inngest event and signing keys given as chart values land in a chart-made Secret; leave them empty and inject INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY through inngest.extraEnv from a Secret made outside Helm.

## Why

Kubernetes env wins over envFrom, so the extraEnv keys override the chart's.
The key values then never sit in Helm release values.

## Context

Chart 0.3.1. With the bundled databases on, the chart builds the Postgres Secret and database URIs itself, so the hand-made server Secret needs only the two keys.

## Rejected

## Consequences
