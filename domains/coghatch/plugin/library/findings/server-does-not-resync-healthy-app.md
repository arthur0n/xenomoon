---
type: findings
title: The server does not re-sync a healthy app
description: On self-hosted Inngest server v1.47.0 (measured, recorded 2026-11-06), `inngest start` did not re-sync a healthy sdkUrl app after its first sync, so new or renamed functions stayed unknown until the app was synced.
status: stable
tags: [inngest, sync, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.929Z }
---

On self-hosted Inngest server v1.47.0 (measured, recorded 2026-11-06), `inngest start` did not re-sync a healthy sdkUrl app after its first sync, so new or renamed functions stayed unknown until the app was synced.

## Why

`inngest start` never turns polling on for a healthy app: INNGEST_POLL_INTERVAL only retries an app that has a saved sync error, plus the first sync after boot (measured on v1.47.0).

## Context

Measured on server v1.47.0 (Helm chart 0.3.1).
The Inngest docs say an app must be synced after each deploy, but do not describe how on a self-hosted server.

## Rejected

## Consequences

Every app deploy needs its own sync (see app-pod-syncs-itself-after-deploy).
