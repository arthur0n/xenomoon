---
type: findings
title: The URL parser rewrites dot and backslash path codes
description: 'The URL parser normalises a value placed in a path, so a code containing backslashes or dot segments becomes another address: ..\products\X became /products/X.'
status: stable
tags: [node, url, security, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.191Z }
---

The URL parser normalises a value placed in a path, so a code containing backslashes or dot segments becomes another address: ..\products\X became /products/X.

## Why

A user-supplied code put in a path can reach a different endpoint than intended.

## Context

Refuse a path code containing /, ?, #, a backslash, a space, a control character or %, or equal to . or .., before building the URL.

## Rejected

## Consequences
