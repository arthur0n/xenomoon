---
type: business-rules
title: The develop → main pull request is reviewed before its merge
description: The develop → main pull request gets its own Codex review, and its merge waits for a pass.
status: draft
tags: []
generated: { by: agent:xenomoon:product-owner, at: 2026-12-17T16:26:44.008Z }
x-xenomoon-audience: client
---

The develop → main pull request gets its own Codex review, and its merge waits for a pass.

## Why

Owner, #189 (2026-12-17), picked: "Yes: Codex reviews it, and the merge waits for a pass". Issue #188: "The promotion PR gets its own review of its pinned head before the merge." develop can hold commits no review saw; this pull request is the last gate before main.

## Rejected

## Consequences
