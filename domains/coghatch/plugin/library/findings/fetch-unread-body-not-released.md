---
type: findings
title: An unread fetch body is not released
description: A fetch answer whose body is never read is not released, so error answers and answers before a retry have their body discarded explicitly before the retry wait or the status error.
status: stable
tags: [node, http, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.576Z }
---

A fetch answer whose body is never read is not released, so error answers and answers before a retry have their body discarded explicitly before the retry wait or the status error.

## Why

Without the discard, an HTTP 500 before a retry and every error answer leave their bodies unreleased.

## Context

One shared discard helper is called on every path that does not read the body, the retry loop included.

## Rejected

## Consequences
