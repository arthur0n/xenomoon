---
type: findings
title: A step's outside effect runs at least once
description: "A step with an outside effect runs at least once: if the pod dies after the vendor accepted the call and before the step result is stored, the retry repeats the call."
status: stable
tags: [inngest, steps, idempotency, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:49.057Z }
---

A step with an outside effect runs at least once: if the pod dies after the vendor accepted the call and before the step result is stored, the retry repeats the call.

## Why

A pod that dies after the vendor accepted the call and before the step result is stored leaves the step to run again.
A vendor call with no idempotency key, such as a chat message, can be sent twice.

## Context

Adds to erp-write-idempotent-by-external-id, which closes the same gap for record creates with an external id.

## Rejected

## Consequences

Follow-up effects after a step whose answer can be lost are written to run again, so they still happen when that answer is lost.
