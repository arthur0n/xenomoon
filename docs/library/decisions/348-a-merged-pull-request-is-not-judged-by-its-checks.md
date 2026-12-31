---
type: decisions
title: A merged pull request is not judged by its checks
description: Publish does not judge a pull request by its checks once it is merged at the published commit.
status: stable
tags: []
generated: { by: flow:issue-348, at: 2026-12-31T15:53:33.808Z }
x-xenomoon-audience: client
---

Publish does not judge a pull request by its checks once it is merged at the published commit.

## Why

The merge already happened, so a red check can no longer hold it back and Fix cannot undo it.

## Rejected

## Consequences
