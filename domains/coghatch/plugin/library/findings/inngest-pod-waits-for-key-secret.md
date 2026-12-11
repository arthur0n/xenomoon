---
type: findings
title: Inngest server waits in CreateContainerConfigError
description: The Inngest server pod stays in CreateContainerConfigError until the Secret its extraEnv references exists, then starts by itself.
status: stable
tags: [inngest, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.583Z }
---

The Inngest server pod stays in CreateContainerConfigError until the Secret its extraEnv references exists, then starts by itself.

## Why

The status looks like a broken install but only means the hand-made key Secret is not created yet.

## Context

Chart 0.3.1 with keys injected through inngest.extraEnv from a Secret made outside Helm.

## Rejected

## Consequences
