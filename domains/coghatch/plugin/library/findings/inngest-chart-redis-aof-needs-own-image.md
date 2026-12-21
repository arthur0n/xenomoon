---
type: findings
title: Inngest chart has no Redis AOF switch
description: "The Inngest chart has no AOF or args key for its bundled Redis, so AOF needs an own image: redis.conf with appendonly yes on the pinned Redis base, selected by redis.image."
status: stable
tags: [inngest, helm, redis, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.113Z }
---

The Inngest chart has no AOF or args key for its bundled Redis, so AOF needs an own image: redis.conf with appendonly yes on the pinned Redis base, selected by redis.image.

## Why

AOF keeps the queue state across a Redis pod restart; the chart alone cannot turn it on.
The chart itself stays upstream; only the image changes.

## Context

Chart 0.3.1; base redis:7.2.17-alpine, conf with appendonly yes and dir /data on the Redis PVC.

## Rejected

## Consequences
