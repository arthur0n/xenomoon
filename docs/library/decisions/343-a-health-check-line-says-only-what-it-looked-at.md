---
type: decisions
title: A health-check line says only what it looked at
description: Every line of the health check reports something it really looked at; when it cannot tell, it says "could not check" and why, and a line with nothing behind it is removed.
status: stable
tags: []
generated: { by: flow:issue-343, at: 2026-12-30T15:55:32.915Z }
x-xenomoon-audience: client
---

Every line of the health check reports something it really looked at; when it cannot tell, it says "could not check" and why, and a line with nothing behind it is removed.

## Why

Fixed texts and stand-ins said false things about real projects, and a guess reads the same as a fact.

## Rejected

## Consequences
