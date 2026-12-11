---
type: verdicts
title: Functions chain by events sent from a step
description: One function starts the next by sending its event from a step, not by an HTTP call, so one trigger runs the whole chain.
status: stable
tags: [inngest, events, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.449Z }
---

One function starts the next by sending its event from a step, not by an HTTP call, so one trigger runs the whole chain.

## Why

One trigger proves the whole chain end to end.

## Context

Usually step.sendEvent; where the send must decide from the database at send time it is a step.run that calls the client's send.

## Rejected

## Consequences
