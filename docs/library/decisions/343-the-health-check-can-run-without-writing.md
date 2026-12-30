---
type: decisions
title: The health check can run without writing
description: The health check has a read-only run (--read-only) that prints the same lines and writes nothing, and a proof on real projects uses it.
status: stable
tags: []
generated: { by: flow:issue-343, at: 2026-12-30T15:55:32.916Z }
x-xenomoon-audience: client
---

The health check has a read-only run (--read-only) that prints the same lines and writes nothing, and a proof on real projects uses it.

## Why

The normal run also repairs and registers, so it cannot be used to prove anything on projects that must not change.

## Rejected

## Consequences
