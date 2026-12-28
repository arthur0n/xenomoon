---
type: decisions
title: Agent scratch folders are named xm<issue> and deleted by the agent
description: An agent run keeps its temp files in one /tmp/xm<issue>-<word>.XXXXXX folder and deletes it with rm -r before it ends; one rule sentence says so in caveman-forge, ui/orchestrator-spine.md and Kimi's coder brief, and check:temp-cleanup fails when one lacks it.
status: stable
tags: []
generated: { by: flow:issue-289, at: 2026-12-28T09:06:45.619Z }
x-xenomoon-audience: client
---

An agent run keeps its temp files in one /tmp/xm<issue>-<word>.XXXXXX folder and deletes it with rm -r before it ends; one rule sentence says so in caveman-forge, ui/orchestrator-spine.md and Kimi's coder brief, and check:temp-cleanup fails when one lacks it.

## Why

Subagents, the main session and Kimi each read a different text, so the same sentence in all three, held by a check, reaches every run.

## Rejected

## Consequences
