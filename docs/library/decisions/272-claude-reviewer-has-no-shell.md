---
type: decisions
title: Claude reviewer has no shell
description: "The Claude reviewer gets no Bash: Read, Grep, Glob and a read-only git tool with allowed subcommands only, on the owner's plan with no API key, so it reads the same prompts Codex gets."
status: stable
tags: []
generated: { by: flow:issue-272, at: 2026-12-28T09:06:37.787Z }
x-xenomoon-audience: client
---

The Claude reviewer gets no Bash: Read, Grep, Glob and a read-only git tool with allowed subcommands only, on the owner's plan with no API key, so it reads the same prompts Codex gets.

## Why

A reviewer must not run or change the code it judges, and the prompts tell it to read git diff and git log.

## Rejected

## Consequences
