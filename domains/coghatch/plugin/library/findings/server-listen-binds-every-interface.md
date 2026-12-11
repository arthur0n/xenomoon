---
type: findings
title: server.listen with no host binds every interface
description: Node's server.listen(port) with no host binds every interface, so a pod can call its own server on 127.0.0.1 as well as on its Service address.
status: stable
tags: [node, kubernetes, http, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.716Z }
---

Node's server.listen(port) with no host binds every interface, so a pod can call its own server on 127.0.0.1 as well as on its Service address.

## Why

A self-call to localhost works without extra listen configuration.

## Context

## Rejected

## Consequences
