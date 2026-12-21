---
type: findings
title: issue-digest
description: issuekit show --digest gives a stage one capped view of an issue thread (landed 2026-09-02).
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-15T01:46:36.699Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: issuekit show --digest (ui/server/cli/issuekit-show.js)"
---

issuekit show --digest gives a stage one capped view of an issue thread (landed 2026-09-02).

## Why

Result 2026-12-14: moved the metric; 362 digests served across 55 sessions, about 905k tokens saved. Half of issue fetches still use raw gh.

## Rejected

## Consequences
