---
type: findings
title: A manual resync answers whether the list changed
description: A manual resync is a PUT to the app's /api/inngest; its JSON answer carries `modified`, recorded as true once after a function-list change and false on a repeat (server v1.47.0).
status: stable
tags: [inngest, sync, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.551Z }
---

A manual resync is a PUT to the app's /api/inngest; its JSON answer carries `modified`, recorded as true once after a function-list change and false on a repeat (server v1.47.0).

## Why

It is what the dashboard Resync does, and `modified` shows whether the server took a new function list.
A server restart alone did not pick up renamed functions, so the PUT is the way to force it.

## Context

Observed against server v1.47.0; the 2026-10-30 measurement is that a server restart alone did not pick up renamed functions.
The SDK (inngest 4.25.0) answers the out-of-band PUT with {message, modified}; `modified` is the server's answer passed through.

## Rejected

## Consequences
