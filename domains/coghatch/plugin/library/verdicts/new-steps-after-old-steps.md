---
type: verdicts
title: New steps go after the steps an old run can target
description: A change keeps every step an in-flight run can target before any new step and adds new steps after them, proven by replay tests that target the old step id.
status: stable
tags: [inngest, deploy, steps, testing, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.778Z }
---

A change keeps every step an in-flight run can target before any new step and adds new steps after them, proven by replay tests that target the old step id.

## Why

A replay discovers new later steps, but a step an old run waits on must still exist.
Otherwise a run from the old code hits step-not-found behind the new steps.

## Context

Replay test: the old run's memoized outputs plus its hashed targetStepId, through @inngest/test 1.0.0.

## Rejected

## Consequences
