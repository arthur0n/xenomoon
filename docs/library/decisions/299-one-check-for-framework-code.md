---
type: decisions
title: One check for framework code
description: Whether a project session changes framework code is decided by one check, ui/lib/framework-code.js, read by the hook and by the pass card.
status: stable
tags: []
generated: { by: flow:issue-299, at: 2026-12-28T09:31:02.272Z }
x-xenomoon-audience: client
---

Whether a project session changes framework code is decided by one check, ui/lib/framework-code.js, read by the hook and by the pass card.

## Why

The pass card runs commands outside the hooks, so both must refuse the same things with the same words.

## Rejected

## Consequences
