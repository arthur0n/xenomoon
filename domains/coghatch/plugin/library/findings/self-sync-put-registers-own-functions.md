---
type: findings
title: A sync PUT registers the receiving process's own functions
description: "A sync PUT without the x-inngest-sync-kind header is out-of-band: the SDK posts the receiving process's own function list to the server's /fn/register, so the server never fetches it through the Service URL."
status: stable
tags: [inngest, sync, sdk, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.284Z }
---

A sync PUT without the x-inngest-sync-kind header is out-of-band: the SDK posts the receiving process's own function list to the server's /fn/register, so the server never fetches it through the Service URL.

## Why

So during a rollout an old pod cannot answer a new pod's sync: each pod registers the functions it runs.

## Context

Read in SDK inngest 4.25.0, components/InngestCommHandler.js: the PUT branch calls register(), whose body is registerBody() with functions: this.configs(url).
The in-band path needs the header value in_band and a signed body; the PUT answer is {message, modified}.

## Rejected

## Consequences
