---
type: decisions
title: Claude reviewer model
description: The Claude reviewer runs Fable and repeats once with Opus only when Fable hits its usage limit (any way the SDK reports it), inside one time limit for both; every receipt names the model that reviewed.
status: stable
tags: []
generated: { by: flow:issue-272, at: 2026-12-28T09:06:37.786Z }
x-xenomoon-audience: client
---

The Claude reviewer runs Fable and repeats once with Opus only when Fable hits its usage limit (any way the SDK reports it), inside one time limit for both; every receipt names the model that reviewed.

## Why

The owner's rule: Default is Fable, if no credits, Opus, and the review says so.

## Rejected

## Consequences
