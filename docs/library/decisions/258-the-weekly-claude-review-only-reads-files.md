---
type: decisions
title: The weekly Claude review only reads files
description: "The weekly Claude review only reads the files of the repo: no shell, no web, no GitHub token."
status: stable
tags: []
generated: { by: flow:issue-258, at: 2026-12-28T09:06:35.592Z }
x-xenomoon-audience: client
---

The weekly Claude review only reads the files of the repo: no shell, no web, no GitHub token.

## Why

The code it reads is untrusted text and could try to give it orders.

## Rejected

## Consequences
