---
type: decisions
title: A hand merge does not replace the review
description: Publish goes on after a merge made by hand only when a review let that exact commit through; without one, the review runs first.
status: stable
tags: []
generated: { by: flow:issue-348, at: 2026-12-31T16:15:51.924Z }
x-xenomoon-audience: client
---

Publish goes on after a merge made by hand only when a review let that exact commit through; without one, the review runs first.

## Why

A merge by hand says nothing about the code, and a commit nobody reviewed must not pass as published.

## Rejected

## Consequences
