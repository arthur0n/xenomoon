---
type: findings
title: JavaScript Date rolls an impossible day forward
description: A JavaScript Date built from a day its month does not have rolls into the next month instead of failing, so 02/31/2026 becomes a March date.
status: stable
tags: [node, javascript, dates, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.317Z }
---

A JavaScript Date built from a day its month does not have rolls into the next month instead of failing, so 02/31/2026 becomes a March date.

## Why

A shifted date is written silently; the check must compare the parts back after construction.

## Context

## Rejected

## Consequences
