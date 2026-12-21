---
type: verdicts
title: "Image retention: keep-tags derived from git history"
description: The image registry keeps the images of the last N deploys through keep-tags a CI job derives from the deploy files' git history on main, and deletes every other version after a few days.
status: stable
tags: [ci, infra]
generated: { by: agent:migration, at: 2026-12-11T00:00:00Z }
---

The image registry keeps the images of the last N deploys through keep-tags a CI job derives from the deploy files' git history on main, and deletes every other version after a few days.

## Why

Deriving the set from git makes every run a full reconcile; a skipped run is repaired by the next.
It needs only tag create and update, not tag delete.
A registry's own "most recent versions" rule counts pushes, so N undeployed pushes would delete the image that is running.

## Context

Two banks of keep-tags point at the last N distinct digests on main; one bank is always whole, so an interrupted run unprotects nothing. A roll waits for that job.
The cleanup policy keeps every keep-tagged version and deletes every other version older than the chosen age, untagged included.
Example: N = 10 deploys, 7 days. Amends `images-built-in-ci-pinned-by-digest`.
