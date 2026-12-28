---
type: decisions
title: Framework code is every copy
description: Framework code is every copy of the framework on the machine (the install, the framework project's own copy, their work folders) and the framework repo on GitHub; only the framework project changes its own copy and repo, never the running install.
status: stable
tags: []
generated: { by: flow:issue-299, at: 2026-12-28T09:49:21.913Z }
x-xenomoon-audience: client
---

Framework code is every copy of the framework on the machine (the install, the framework project's own copy, their work folders) and the framework repo on GitHub; only the framework project changes its own copy and repo, never the running install.

## Why

A project session that found another copy could otherwise change the framework without touching the install.

## Rejected

## Consequences
