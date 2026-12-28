---
type: decisions
title: Security review coverage is a rebuild, never a text match
description: A big change counts as fully reviewed only when the finished parts' shown diffs, applied in order from the merge base, give exactly the reviewed commit.
status: stable
tags: []
generated: { by: flow:issue-297, at: 2026-12-28T10:01:32.016Z }
x-xenomoon-audience: client
---

A big change counts as fully reviewed only when the finished parts' shown diffs, applied in order from the merge base, give exactly the reviewed commit.

## Why

git pairs equal lines differently in each diff and its diff is not always the shortest, so matching changed lines by text stops changes that were fully shown (#297).

## Rejected

## Consequences
