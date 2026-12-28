---
type: decisions
title: Weekly code review sends numbers only
description: The message of the weekly code review holds only the number and the worst severity of new holes; every text stays in the private report on the Mac.
status: stable
tags: []
generated: { by: flow:issue-255, at: 2026-12-28T09:06:32.307Z }
x-xenomoon-audience: client
---

The message of the weekly code review holds only the number and the worst severity of new holes; every text stays in the private report on the Mac.

## Why

The repo is public, so an open hole must not leave the Mac; this is the one exception to the rule of #260 that findings of a model send no message.

## Rejected

## Consequences
