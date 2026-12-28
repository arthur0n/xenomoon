---
type: decisions
title: Tests get temp folders from testTempDir
description: A test, test helper or check makes a folder in the system temp folder only with testTempDir (ui/lib/test-temp-dir.js), which deletes it on exit, Ctrl-C or kill; npm run validate refuses any direct mkdtemp there, and a folder made inside such a folder is allowed.
status: stable
tags: []
generated: { by: flow:issue-289, at: 2026-12-28T09:06:45.618Z }
x-xenomoon-audience: client
---

A test, test helper or check makes a folder in the system temp folder only with testTempDir (ui/lib/test-temp-dir.js), which deletes it on exit, Ctrl-C or kill; npm run validate refuses any direct mkdtemp there, and a folder made inside such a folder is allowed.

## Why

Hand-made cleanup had drifted in 84 files and a delete call could hide a leak; one helper plus one check keeps new tests clean.

## Rejected

## Consequences
