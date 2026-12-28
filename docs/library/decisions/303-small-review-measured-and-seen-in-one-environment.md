---
type: decisions
title: "Small review: measured and seen in one environment"
description: On a small change, the measured diff and Claude's own git diff run with the same cleaned environment Claude gets, and must be equal.
status: stable
tags: []
generated: { by: flow:issue-303, at: 2026-12-28T11:35:48.690Z }
x-xenomoon-audience: client
---

On a small change, the measured diff and Claude's own git diff run with the same cleaned environment Claude gets, and must be equal.

## Why

A git setting only the runner has would make the two differ and stop an honest review (#303, F5).

## Rejected

## Consequences
