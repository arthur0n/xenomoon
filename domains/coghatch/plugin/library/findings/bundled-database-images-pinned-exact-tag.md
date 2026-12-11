---
type: findings
title: Bundled database images pinned by exact tag
description: The Inngest chart's bundled Postgres and Redis images are pinned by exact tag in the values files with digests recorded, because a major-only tag floats.
status: stable
tags: [inngest, postgres, redis, supply-chain, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.349Z }
---

The Inngest chart's bundled Postgres and Redis images are pinned by exact tag in the values files with digests recorded, because a major-only tag floats.

## Why

An unpinned major tag such as postgres:17 floats to the newest minor (for example 17.11).

## Context

Pins set through postgresql.image.tag and redis.image.tag; digests can be read from the Docker Hub tags API.

## Rejected

## Consequences

Adds to the shared exact-version-pins: the chart's bundled databases are images too, and their tags are set in the values, not left to the chart.
