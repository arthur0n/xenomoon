---
type: verdicts
title: App env from one SSM JSON through one Secret
description: Each environment keeps the app's keys in one JSON SSM parameter that External Secrets syncs into one Kubernetes Secret, which the app reads whole by envFrom; Helm maps names and holds no values.
status: stable
tags: [external-secrets, ssm, helm, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:42.914Z }
---

Each environment keeps the app's keys in one JSON SSM parameter that External Secrets syncs into one Kubernetes Secret, which the app reads whole by envFrom; Helm maps names and holds no values.

## Why

Credentials reach the code from env, never through Helm values.
Only the SecretStore and the parameter differ between environments; the chain vault, External Secrets Operator, cluster Secret, app stays the same.

## Context

Only non-secret settings, such as the app port, are plain env entries; every other key comes from the Secret.
The ExternalSecret writes with creationPolicy: Merge, so hand-set keys in the same Secret survive the sync.

## Rejected

## Consequences
