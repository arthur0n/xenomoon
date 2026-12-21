---
type: findings
title: pr-plumb-cli
description: Merge, retarget, promote and prune run as one issuekit command in the main loop, not as agent dispatches (landed 2026-08-13).
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-15T01:46:24.706Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: issuekit pr / promote commands (ui/server/cli/issuekit.js)"
---

Merge, retarget, promote and prune run as one issuekit command in the main loop, not as agent dispatches (landed 2026-08-13).

## Why

Result 2026-09-01: moved the metric; those dispatches fell from about 30 per session to 0, about 3.3M tokens saved.

## Rejected

## Consequences
