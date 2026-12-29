---
type: decisions
title: A session row is named by a small Claude call
description: A recent-sessions row is named only by a small Claude call over the session's newest messages, never by a message of the chat or by Claude Code's own title.
status: stable
tags: []
generated: { by: flow:issue-313, at: 2026-12-29T21:31:23.572Z }
x-xenomoon-audience: client
---

A recent-sessions row is named only by a small Claude call over the session's newest messages, never by a message of the chat or by Claude Code's own title.

## Why

The first message is often the hub's own start text, and Claude Code's title repeats it and does not follow a change of subject.

## Rejected

## Consequences
