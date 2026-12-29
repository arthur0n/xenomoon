---
type: findings
title: session-cost-is-the-rise-of-the-counter
description: The page, the usage route and the token history added a running cost total on every turn and counted only the main session's tokens; the token audit read one project.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-29T17:58:50.964Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: session-usage.test.js (a turn is the rise of the counter; a resumed log starts from the earlier log its carried-in tokens match), reducer.test.js (a lower value adds nothing) and the session-cost tests (every table of the hub report)"
---

The page, the usage route and the token history added a running cost total on every turn and counted only the main session's tokens; the token audit read one project.

## Why

On 429 logs the summed figure was 56 times the real cost, and three quarters of the tokens, those of sub-agents, were not counted.

## Rejected

## Consequences
