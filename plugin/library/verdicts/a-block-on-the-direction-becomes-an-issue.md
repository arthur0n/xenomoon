---
type: verdicts
title: a-block-on-the-direction-becomes-an-issue
description: When the code or a document stands in the way of the written direction, the agent reports it and proposes one framework issue; the issue is opened only after the owner approves it.
status: stable
tags: [process, direction, issues]
generated: { by: human:arthur0n, at: 2026-12-08T12:45:31.588Z }
---

When the code or a document stands in the way of the written direction, the agent reports it and proposes one framework issue; the issue is opened only after the owner approves it.

## Why

Owner, 2026-12-08: "a rule to always see if we find something that is hindering us from the direction that we want to go, to open an issue."
A work-around hides the distance to the target; an issue keeps it visible.

## Context

The steps are in `plugin/docs/process/direction.md`, section "When something stands in the way" (#145).

## Rejected

Fixing the block inside the task that found it.
Opening the issue without the owner's approval.

## Consequences

The agent searches the framework repo's issues first, so one block is one issue.
