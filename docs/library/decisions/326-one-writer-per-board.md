---
type: decisions
title: One writer per board
description: Only a project's own server writes its board; the hub hands it a card through a local request and keeps the card until the server takes it.
status: stable
tags: []
generated: { by: flow:issue-326, at: 2026-12-29T16:48:10.643Z }
x-xenomoon-audience: client
---

Only a project's own server writes its board; the hub hands it a card through a local request and keeps the card until the server takes it.

## Why

The board file is rewritten whole with no lock, so a second writer would lose changes.

## Rejected

## Consequences
