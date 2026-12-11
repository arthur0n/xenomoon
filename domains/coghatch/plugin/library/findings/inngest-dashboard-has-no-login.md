---
type: findings
title: Self-hosted Inngest dashboard has no login
description: The self-hosted Inngest dashboard has no login of its own, so it is reached only by port-forward locally and behind an authenticating edge on the cluster, never exposed directly.
status: stable
tags: [inngest, security, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.163Z }
---

The self-hosted Inngest dashboard has no login of its own, so it is reached only by port-forward locally and behind an authenticating edge on the cluster, never exposed directly.

## Why

Anyone who reaches the port can read runs and invoke functions from it.

## Context

## Rejected

## Consequences

Code and scripts need no public dashboard or API; runs can be read back over a port-forward.
