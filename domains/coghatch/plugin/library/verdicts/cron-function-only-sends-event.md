---
type: verdicts
title: A cron function only sends an event
description: "A scheduled function is a thin starter made by one shared builder: on its cron it sends one run-now event with no data, and all logic sits in the function that event triggers."
status: stable
tags: [inngest, cron, stack]
generated: { by: agent:migration, at: 2026-12-11T13:27:15.052Z }
---

A scheduled function is a thin starter made by one shared builder: on its cron it sends one run-now event with no data, and all logic sits in the function that event triggers.

## Why

All business logic sits in the function the event triggers.
The triggered function can also be invoked by hand from the dashboard and runs the same path.

## Context

The starter sends in one step with retries: 0 and a deterministic event id, for example <function id>:<run id>.
Built with SDK inngest 4.25.0: a cron trigger is { cron } in the function config.

## Rejected

## Consequences
