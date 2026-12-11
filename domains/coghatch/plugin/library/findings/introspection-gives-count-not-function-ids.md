---
type: findings
title: Introspection gives a count, not function ids
description: The SDK's GET /api/inngest introspection reports how many functions there are (function_count) and no function ids, so a deploy check asserts function ids from the server's function list after the sync, never from a count.
status: stable
tags: [inngest, sync, testing, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.838Z }
---

The SDK's GET /api/inngest introspection reports how many functions there are (function_count) and no function ids, so a deploy check asserts function ids from the server's function list after the sync, never from a count.

## Why

A count cannot show which functions are registered, only how many.

## Context

Measured 2026-11-03; SDK inngest 4.25.0 introspectionBody().

## Rejected

## Consequences
