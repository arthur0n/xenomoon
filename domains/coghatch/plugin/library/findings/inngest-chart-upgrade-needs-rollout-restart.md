---
type: findings
title: "Inngest chart: env-only upgrade needs a rollout restart"
description: A Secret or ConfigMap change does not restart pods and the Inngest chart has no checksum annotation, so after a key rotation or a helm upgrade that only changes sdkUrl the server pod keeps its old env.
status: stable
tags: [inngest, helm, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:42.334Z }
---

A Secret or ConfigMap change does not restart pods and the Inngest chart has no checksum annotation, so after a key rotation or a helm upgrade that only changes sdkUrl the server pod keeps its old env.

## Why

Kubernetes does not restart pods when a Secret or ConfigMap they read changes.
The server reads INNGEST_SDK_URL only at pod start, so the new value is ignored until the pod is replaced.

## Context

Chart 0.3.1, server v1.47.0.
After an sdkUrl-only upgrade, or after recreating the key Secrets on rotation, run a rollout restart of the Inngest server Deployment and wait for its rollout status.
When the app also reads the keys from a Secret, rotation recreates both Secrets and restarts both Deployments.

## Rejected

## Consequences
