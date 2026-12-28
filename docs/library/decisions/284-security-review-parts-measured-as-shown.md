---
type: decisions
title: Security review parts measured as shown
description: A security review part is measured with the context lines it is shown with, and a changed line over 15000 characters is reviewed in pieces that count only when every piece is in a finished part.
status: stable
tags: []
generated: { by: flow:issue-284, at: 2026-12-28T09:06:42.091Z }
x-xenomoon-audience: client
---

A security review part is measured with the context lines it is shown with, and a changed line over 15000 characters is reviewed in pieces that count only when every piece is in a finished part.

## Why

The owner's rules: the review finishes for any file, and a push stays refused when any of it was not reviewed.

## Rejected

## Consequences
