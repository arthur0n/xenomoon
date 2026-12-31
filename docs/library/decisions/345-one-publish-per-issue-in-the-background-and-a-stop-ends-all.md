---
type: decisions
title: One publish per issue, in the background, and a stop ends all of it
description: A publish runs in the background, once per issue, and a stop ends every process it started and pushes nothing after.
status: stable
tags: []
generated: { by: flow:issue-345, at: 2026-12-31T15:46:09.092Z }
x-xenomoon-audience: client
---

A publish runs in the background, once per issue, and a stop ends every process it started and pushes nothing after.

## Why

A publish that holds the chat and cannot be ended costs hours, and a forgotten process can still push.

## Rejected

## Consequences
