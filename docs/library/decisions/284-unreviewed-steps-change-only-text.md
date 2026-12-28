---
type: decisions
title: Unreviewed steps change only text
description: A step of the security review that no model sees (a long line split or joined) may change only that line's text; a mode or path change is always in a reviewed part.
status: stable
tags: []
generated: { by: flow:issue-284, at: 2026-12-28T09:06:42.091Z }
x-xenomoon-audience: client
---

A step of the security review that no model sees (a long line split or joined) may change only that line's text; a mode or path change is always in a reviewed part.

## Why

A push stays refused when any of it was not reviewed, and a step is checked by code, not reviewed.

## Rejected

## Consequences
