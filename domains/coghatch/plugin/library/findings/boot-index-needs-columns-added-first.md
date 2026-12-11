---
type: findings
title: Add columns before a boot-time unique index
description: A boot-time schema ensure adds every column a new index needs with ADD COLUMN IF NOT EXISTS before CREATE UNIQUE INDEX, because the table may predate the column.
status: stable
tags: [postgres, boot, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.655Z }
---

A boot-time schema ensure adds every column a new index needs with ADD COLUMN IF NOT EXISTS before CREATE UNIQUE INDEX, because the table may predate the column.

## Why

CREATE UNIQUE INDEX could otherwise run on a table without the column, because the table may predate it.

## Context

## Rejected

## Consequences
