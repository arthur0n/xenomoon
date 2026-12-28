---
type: decisions
title: Temp cleanup deletes only with proof
description: temp-leftovers.js deletes a test folder only by an exact top-level test prefix in os.tmpdir(), and a /private/tmp folder only when a Xenomoon session log shows it newly made with mktemp -d or mkdir, with success, a matching creation time and no .git inside.
status: stable
tags: []
generated: { by: flow:issue-289, at: 2026-12-28T09:06:45.619Z }
x-xenomoon-audience: client
---

temp-leftovers.js deletes a test folder only by an exact top-level test prefix in os.tmpdir(), and a /private/tmp folder only when a Xenomoon session log shows it newly made with mktemp -d or mkdir, with success, a matching creation time and no .git inside.

## Why

The delete cannot be undone, /tmp is shared with other tools and the owner's own sessions, and a name or a path in a log does not prove who made a folder.

## Rejected

## Consequences
