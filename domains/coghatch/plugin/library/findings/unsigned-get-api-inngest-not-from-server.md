---
type: findings
title: An unsigned GET /api/inngest is not the server
description: Per the self-hosted server source (pkg/deploy/deploy.go) and docs read 2026-11-11, the Inngest server contacts each sdkUrl with a signed PUT, never a GET, so an unsigned GET /api/inngest in a cluster comes from something else.
status: stable
tags: [inngest, sync, security, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.691Z }
---

Per the self-hosted server source (pkg/deploy/deploy.go) and docs read 2026-11-11, the Inngest server contacts each sdkUrl with a signed PUT, never a GET, so an unsigned GET /api/inngest in a cluster comes from something else.

## Why

Server source pkg/deploy/deploy.go and the self-hosting docs: the server's only GET is localhost port auto-discovery (verified 2026-11-11).
Health probes belong on a separate /health path, so an app may answer that GET with 401 without touching the sync.

## Context

Outside dev mode the SDK (inngest 4.25.0) answers an unsigned GET /api/inngest with 401 and logs 'Signature validation failed' each time (InngestCommHandler.js).
In dev mode it answers 200 with a limited introspection body (function_count, has_event_key, has_signing_key, mode, schema_version, extra).

## Rejected

## Consequences
