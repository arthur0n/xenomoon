---
type: decisions
title: Outside builders get records from the issue
description: In a project built outside the hub, each client library record of an issue reaches main only through the builder's commit, from its own comment on the issue with the repo, the file path and the full text.
status: stable
tags: []
generated: { by: flow:issue-294, at: 2026-12-28T09:06:52.009Z }
x-xenomoon-audience: client
---

In a project built outside the hub, each client library record of an issue reaches main only through the builder's commit, from its own comment on the issue with the repo, the file path and the full text.

## Why

The outside builder works only from the issue's comments, and the hub never commits records for such a project.

## Rejected

## Consequences
