---
type: verdicts
title: Every required env key refuses boot when absent
description: Every env key the app requires is read at boot and an absent or invalid value stops the boot naming the key, with no default or conditional; the key is set in the secret store before the roll.
status: stable
tags: [config, external-secrets, boot, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:42.787Z }
---

Every env key the app requires is read at boot and an absent or invalid value stops the boot naming the key, with no default or conditional; the key is set in the secret store before the roll.

## Why

A default or conditional moves the failure to the first real run, or lets a pod run on a mock unnoticed.
A missing key shows at once as a pod that does not start, not as a wrong result later.

## Context

Example: a boot-required key missing from the SSM JSON kept the pod from starting.
Mode keys (such as mock or live) are required the same way; an unknown value also stops the boot.

## Rejected

## Consequences

Adds to the shared config-validated-before-clients-built: on External Secrets, every change that adds or makes a key required carries the SSM change with it.
