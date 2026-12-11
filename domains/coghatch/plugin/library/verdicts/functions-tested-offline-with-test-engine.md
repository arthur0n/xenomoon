---
type: verdicts
title: Functions are tested offline with InngestTestEngine
description: Inngest functions are tested offline with InngestTestEngine from @inngest/test, each test proven red without the code it covers.
status: stable
tags: [inngest, testing, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:48.109Z }
---

Inngest functions are tested offline with InngestTestEngine from @inngest/test, each test proven red without the code it covers.

## Why

InngestTestEngine runs a function in process with memoized step state and a target step, so step order, step outputs and replays are checked with no server (@inngest/test 1.0.0).

## Context

@inngest/test 1.0.0 with inngest 4.25.0. The engine mints a new run id on each re-entry.
Replay tests of an old run feed its memoized steps and a hashed targetStepId to the engine's internal individualExecution, which is not public API.

## Rejected

## Consequences
