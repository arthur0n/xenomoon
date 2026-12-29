---
type: decisions
title: Session row time is the last chat message
description: A recent-sessions row shows, and is ordered by, the time of the last owner or agent chat message in its transcript, never the file's write time.
status: stable
tags: []
generated: { by: flow:issue-311, at: 2026-12-28T17:48:58.681Z }
x-xenomoon-audience: client
---

A recent-sessions row shows, and is ordered by, the time of the last owner or agent chat message in its transcript, never the file's write time.

## Why

The Claude CLI writes extra lines (cost-state, last-prompt) on every start and stop, so the file time moves with no new message.

## Rejected

## Consequences
