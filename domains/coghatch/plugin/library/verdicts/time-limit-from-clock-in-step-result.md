---
type: verdicts
title: A run's time limit uses a saved clock
description: A looping run's time limit is measured from a clock value saved in a step result, never by counting ticks; the tick count stays only as a step bound.
status: stable
tags: [inngest, steps, retries, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:51.006Z }
---

A looping run's time limit is measured from a clock value saved in a step result, never by counting ticks; the tick count stays only as a step bound.

## Why

A tick whose step retries lasts longer than its interval, so a limit counted in ticks drifts past the intended time.

## Context

Example: a pulse every 10 seconds with a 30-minute limit, stopped by clock time, and 180 ticks as the step bound.

## Rejected

## Consequences
