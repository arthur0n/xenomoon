---
type: verdicts
title: INNGEST_SERVE_ORIGIN is the app's Service URL
description: Without INNGEST_SERVE_ORIGIN the SDK registers the origin of whichever request synced it, so an in-cluster app sets it to its own Service URL and refuses to boot without it.
status: stable
tags: [inngest, sync, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.415Z }
---

Without INNGEST_SERVE_ORIGIN the SDK registers the origin of whichever request synced it, so an in-cluster app sets it to its own Service URL and refuses to boot without it.

## Why

The SDK otherwise takes the Host header of the sync request as the address the server will call.
A resync sent from inside the pod to 127.0.0.1 registers an address the server cannot use.

## Context

SDK inngest 4.25.0, InngestCommHandler.js reqUrl(): serveOrigin from the option or INNGEST_SERVE_ORIGIN, else the request URL; INNGEST_SERVE_HOST is deprecated.

## Rejected

## Consequences
