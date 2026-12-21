---
type: verdicts
title: "Warehouse queries: byte cap, dry run, budget alert"
description: Every warehouse query runs with a billed-bytes cap read from config, a non-trivial query is dry-run first, and every project has a low budget alert.
status: stable
tags: [data-warehouse, cost]
generated: { by: agent:migration, at: 2026-12-11T00:00:00Z }
---

Every warehouse query runs with a billed-bytes cap read from config, a non-trivial query is dry-run first, and every project has a low budget alert.

## Why

A capped query aborts for free; an alert catches anything the caps miss.
With billing attached, an overrun is charged, not blocked.

## Context

Select only the needed columns; partition and cluster large tables.
A billable feature (transfer service, BI engine, reservations) needs the owner's approval.
Example: an alert at about one dollar, and all activity stops if it fires.
