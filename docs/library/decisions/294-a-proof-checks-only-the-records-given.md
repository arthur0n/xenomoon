---
type: decisions
title: A proof checks only the records given
description: At the proof of outside work, Done waits until every client record of the issue has its comment, and a record counts as missing only when its comment is on the issue, not withdrawn, and its file is not in its repo's landed commit.
status: stable
tags: []
generated: { by: flow:issue-294, at: 2026-12-28T09:06:52.009Z }
x-xenomoon-audience: client
---

At the proof of outside work, Done waits until every client record of the issue has its comment, and a record counts as missing only when its comment is on the issue, not withdrawn, and its file is not in its repo's landed commit.

## Why

A builder cannot commit a file it was never given, and a record must never be skipped because its comment failed.

## Rejected

## Consequences
