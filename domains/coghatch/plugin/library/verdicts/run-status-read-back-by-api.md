---
type: verdicts
title: Read a run back through the API
description: A run's outcome is checked by reading it back by run id from the Inngest server API, never by sleeping or grepping logs.
status: stable
tags: [inngest, observability, testing, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:47.980Z }
---

A run's outcome is checked by reading it back by run id from the Inngest server API, never by sleeping or grepping logs.

## Why

The run's own status is the outcome; a sleep or a log grep only guesses at it.

## Context

On self-hosted Inngest the run's status and times come from GET /v1/runs/<id>, and its step outputs only through the dashboard GraphQL on the same port (8288), with the signing key.
Example: a script prints one JSON line for the run, then one per step with its output.
Measured on server v1.47.0.

## Rejected

## Consequences
