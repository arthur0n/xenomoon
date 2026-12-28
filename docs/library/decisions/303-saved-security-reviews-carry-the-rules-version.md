---
type: decisions
title: Saved security reviews carry the rules version
description: Every saved security review result, whole or a part, carries the review rules version; only the current version is reused or lets a push pass.
status: stable
tags: []
generated: { by: flow:issue-303, at: 2026-12-28T11:35:48.688Z }
x-xenomoon-audience: client
---

Every saved security review result, whole or a part, carries the review rules version; only the current version is reused or lets a push pass.

## Why

A saved result does not say which rules made it, so one made before a fix would still pass a push (#303, F1).

## Rejected

## Consequences
