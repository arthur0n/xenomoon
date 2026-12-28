---
type: decisions
title: Typed words select Other, never a yes
description: Typing in an Other words box selects Other, and a yes button (Allow once, Always, Run once, File) cannot be selected while words are typed.
status: stable
tags: []
generated: { by: flow:issue-304, at: 2026-12-28T11:42:31.962Z }
x-xenomoon-audience: client
---

Typing in an Other words box selects Other, and a yes button (Allow once, Always, Run once, File) cannot be selected while words are typed.

## Why

Words are a no that approves nothing (#288); a yes must never go out with words the agent would ignore.

## Rejected

## Consequences
