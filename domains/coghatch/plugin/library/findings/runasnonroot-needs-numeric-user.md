---
type: findings
title: runAsNonRoot needs a numeric image USER
description: With runAsNonRoot the kubelet refuses to start a container whose image USER is a name it cannot verify, so the image must set a numeric USER (for example 1000).
status: stable
tags: [kubernetes, docker, security, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.424Z }
---

With runAsNonRoot the kubelet refuses to start a container whose image USER is a name it cannot verify, so the image must set a numeric USER (for example 1000).

## Why

The kubelet can prove non-root only from a numeric uid.

## Context

## Rejected

## Consequences
