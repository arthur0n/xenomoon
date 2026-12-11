---
type: findings
title: An app removed from sdkUrl stays listed
description: An app removed from the chart's inngest.sdkUrl stays in the Inngest server's app list until it is deleted in the dashboard or by the GraphQL mutation deleteAppByName.
status: stable
tags: [inngest, helm, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.287Z }
---

An app removed from the chart's inngest.sdkUrl stays in the Inngest server's app list until it is deleted in the dashboard or by the GraphQL mutation deleteAppByName.

## Why

A stale entry (for example the old port after a move) looks like a live app.

## Context

Chart 0.3.1, server v1.47.0; sdkUrl is the list of app URLs the server syncs once after boot.

## Rejected

## Consequences
