---
type: findings
title: Renaming a trigger event drops in-flight events
description: When a function's trigger event is renamed, an event sent under the old name just before the roll matches no function and starts nothing.
status: stable
tags: [inngest, events, deploy, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.744Z }
---

When a function's trigger event is renamed, an event sent under the old name just before the roll matches no function and starts nothing.

## Why

After the roll no function triggers on the old name, and nothing moves the waiting event to the new one.

## Context

The drop follows from how triggers match event names; it was not measured on a server.

## Rejected

## Consequences
