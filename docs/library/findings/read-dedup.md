---
type: findings
title: read-dedup
description: A PreToolUse hook denies a repeated Read of the same file inside a 20-call window (landed 2026-07-24).
status: deprecated
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-15T01:46:22.490Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "text: superseded, the hook was removed in #248"
superseded_by: /findings/read-dedup-removed.md
---

A PreToolUse hook denies a repeated Read of the same file inside a 20-call window (landed 2026-07-24).

## Why

Result 2026-09-01: moved the metric; 25 denials, about 35k tokens saved.

## Rejected

## Consequences
