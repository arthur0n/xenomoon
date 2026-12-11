---
type: verdicts
title: The event id is the idempotency key
description: A sender that may repeat itself gives the event a deterministic id; on the self-hosted server in a local kind cluster (2026-11-03) a second event with the same id started no run.
status: stable
tags: [inngest, events, idempotency, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.042Z }
---

A sender that may repeat itself gives the event a deterministic id; on the self-hosted server in a local kind cluster (2026-11-03) a second event with the same id started no run.

## Why

Seen on a self-hosted server in a local kind cluster (2026-11-03): a second event with an id already used started no run.
A sender can then answer with the event id at once, without waiting for the run.

## Context

Example id for an HTTP trigger: trigger:<name>:key:<caller key>, else trigger:<name>:body:<sha256>:<time window>.
Example id for a send from a step: <function id>:<run id>, plus :<item> per item of a fan-out.

## Rejected

## Consequences
