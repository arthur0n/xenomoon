---
type: verdicts
title: Warehouse in the client's own project, billing attached
description: The warehouse lives in the client's own cloud project with billing attached, so tables never expire, and a low budget alert guards the spend.
status: stable
tags: [data-warehouse, cost, infra]
generated: { by: agent:migration, at: 2026-12-11T00:00:00Z }
---

The warehouse lives in the client's own cloud project with billing attached, so tables never expire, and a low budget alert guards the spend.

## Why

A sandbox project without billing deletes tables after 60 days.
The client owns its data and its bill, not a vendor's account.

## Context

Whether usage must stay inside the free allowances is the client's choice; container jobs are not free and are measured, not assumed.
Guard: `warehouse-query-byte-cap-dry-run-alert`.
