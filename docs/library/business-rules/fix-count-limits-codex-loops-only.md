---
type: business-rules
title: The fix count limits Codex loops per step, never bug fixes
description: The fix count only stops endless Codex loops, per Codex step (3 on Design review, 3 on code review, 3 on PR review); it never limits bug fixes.
status: draft
tags: [flow, fix-budget, codex]
generated: { by: agent:xenomoon:product-owner, at: 2026-12-19T02:55:22.443Z }
x-xenomoon-audience: client
---

The fix count only stops endless Codex loops, per Codex step (3 on Design review, 3 on code review, 3 on PR review); it never limits bug fixes.

## Why

"the count is only to avoid infinite requests to codex PER STEP so, 3 on DESIGN review, 3 On code review, 3 on PR review. BUG FIXES, HAS NOTHING TO DO WITH THAT" (owner, #217 Direction, 2026-12-18)

## Context

Before #217 the hub kept one shared fix count of 3 for every return to Fix, so a fix the owner asked for from Ready, not published was blocked. Today Codex attacks a Design only once; up to 3 Design attacks is separate work.

## Rejected

## Consequences
