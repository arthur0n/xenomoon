---
type: decisions
title: Who is a project session
description: A session's project is read from the folder the session started in (XENOMOON_PROJECT_DIR from the server, else CLAUDE_PROJECT_DIR) through resolveProjectDir, never from the folder it is in now.
status: stable
tags: []
generated: { by: flow:issue-299, at: 2026-12-28T09:49:21.913Z }
x-xenomoon-audience: client
---

A session's project is read from the folder the session started in (XENOMOON_PROJECT_DIR from the server, else CLAUDE_PROJECT_DIR) through resolveProjectDir, never from the folder it is in now.

## Why

A session that moves into another folder keeps its project, so it cannot borrow the framework project's right.

## Rejected

## Consequences
