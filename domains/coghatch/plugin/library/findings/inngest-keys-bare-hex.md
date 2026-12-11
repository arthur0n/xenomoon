---
type: findings
title: Inngest keys are bare hex
description: inngest start refuses event and signing keys with the signkey- prefix while the SDK accepts either form, so the keys are bare hex on both server and app.
status: stable
tags: [inngest, secrets, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:43.462Z }
---

inngest start refuses event and signing keys with the signkey- prefix while the SDK accepts either form, so the keys are bare hex on both server and app.

## Why

inngest start refuses the signkey- prefix and the SDK takes either, so bare hex is the one form both sides accept.

## Context

Measured on server v1.47.0; keys generated as 32 random bytes in hex.

## Rejected

## Consequences
