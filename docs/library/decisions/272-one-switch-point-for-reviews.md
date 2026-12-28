---
type: decisions
title: One switch point for reviews
description: "Every review the flow needs goes through ui/server/mcp-tools/reviewer.js: Codex when it is on, the Claude reviewer only when Codex is switched off, never as a quiet switch after a failed Codex run."
status: stable
tags: []
generated: { by: flow:issue-272, at: 2026-12-28T09:06:37.786Z }
x-xenomoon-audience: client
---

Every review the flow needs goes through ui/server/mcp-tools/reviewer.js: Codex when it is on, the Claude reviewer only when Codex is switched off, never as a quiet switch after a failed Codex run.

## Why

A new review gate then gets both reviewers for free, and a broken Codex stays a visible failure.

## Rejected

## Consequences
