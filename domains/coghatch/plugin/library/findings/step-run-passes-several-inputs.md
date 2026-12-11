---
type: findings
title: step.run passes several inputs intact
description: In the TypeScript SDK 4.25, step.run(id, fn, ...input) is typed with the handler's own parameters and calls fn(...input), so several inputs reach the handler intact.
status: stable
tags: [inngest, sdk, steps, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.251Z }
---

In the TypeScript SDK 4.25, step.run(id, fn, ...input) is typed with the handler's own parameters and calls fn(...input), so several inputs reach the handler intact.

## Why

The claim that the handler gets one serialized input and loses the rest is wrong for this version.

## Context

inngest 4.25.0: components/InngestStepTools.d.ts (run: ...input: Parameters<TFn>) and InngestStepTools.js (fn(...input)).
Adds to one-function-per-pipeline-step-per-io, which speaks of one JSON input per step.

## Rejected

## Consequences
