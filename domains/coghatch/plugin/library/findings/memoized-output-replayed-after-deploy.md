---
type: findings
title: Old step outputs replay into new code
description: A run started on earlier code and resumed after a deploy gets the step outputs memoized by the old code, so a step whose output shape changed breaks the new code that reads it.
status: stable
tags: [inngest, memoization, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.388Z }
---

A run started on earlier code and resumed after a deploy gets the step outputs memoized by the old code, so a step whose output shape changed breaks the new code that reads it.

## Why

Memoized step outputs are stored with the run and replayed, not recomputed, when the run resumes on the new code.

## Context

Example (SDK inngest 4.25.0): a step whose output field was renamed hands the old field name to a resumed run whose new code reads the new name.
Harmless when no run is in flight across the deploy; otherwise map old step outputs at the step boundary (map-old-step-outputs-at-boundary).

## Rejected

## Consequences
