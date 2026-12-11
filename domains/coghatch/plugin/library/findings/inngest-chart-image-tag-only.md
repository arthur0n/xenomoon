---
type: findings
title: Inngest chart pins the server by tag only
description: The Inngest chart renders the server image as repository:tag with no digest field, so the server can be pinned by tag only; a digest recorded beside it proves nothing unless a pipeline checks it.
status: stable
tags: [inngest, helm, supply-chain, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.969Z }
---

The Inngest chart renders the server image as repository:tag with no digest field, so the server can be pinned by tag only; a digest recorded beside it proves nothing unless a pipeline checks it.

## Why

A tag can move; the recorded digest is documentation only unless a pipeline checks it.

## Context

Chart 0.3.1, templates/deployment.yaml read 2026-10-24; server image docker.io/inngest/inngest:v1.47.0.
Exception to the domain pack record `images-built-in-ci-pinned-by-digest`: this chart cannot name the server image by digest.

## Rejected

## Consequences

When the image is copied into another registry, the tag there can resolve to a different digest unless a check compares them.
