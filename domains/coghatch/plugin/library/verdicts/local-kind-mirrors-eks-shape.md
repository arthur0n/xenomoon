---
type: verdicts
title: Local kind mirrors the EKS shape
description: Local runs on a kind cluster meant to be what production will be, or as close as possible, and every local choice is judged by whether EKS will do it the same way.
status: stable
tags: [kind, eks, helm, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.187Z }
---

Local runs on a kind cluster meant to be what production will be, or as close as possible, and every local choice is judged by whether EKS will do it the same way.

## Why

Values not yet known from the production cluster are kept in one place, so aligning later is one edit.

## Context

Proven versions: kind v0.33.0, Helm 4.3.1, Inngest chart 0.3.1, server v1.47.0; sequence proven on 2026-10-29, re-check before reuse.
Example: on kind an ExternalSecret merges the keys of an SSM JSON value into the app Secret; only keys that differ per cluster (Inngest keys and URLs, database URL) are set by hand.

## Rejected

The Inngest dev server through docker compose as the local setup (kept only for a quick offline look at a function).

## Consequences
