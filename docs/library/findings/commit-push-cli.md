---
type: findings
title: commit-push-cli
description: "Did not move the metric: issuekit push-check gates a push in one call (landed 2026-09-02), but dispatches did not shrink."
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-15T01:46:35.229Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: issuekit push-check (ui/server/cli/issuekit-push.js)"
---

Did not move the metric: issuekit push-check gates a push in one call (landed 2026-09-02), but dispatches did not shrink.

## Why

Result 2026-12-14: push-check is used (72 of 75 push dispatches) but push dispatches still average 16 tool calls; commit dispatches stayed.

## Rejected

## Consequences
