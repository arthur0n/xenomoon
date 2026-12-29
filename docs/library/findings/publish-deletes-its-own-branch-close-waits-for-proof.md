---
type: findings
title: publish-deletes-its-own-branch-close-waits-for-proof
description: A branch pushed without a pull request stayed on origin and blocked Publish, and an issue could be closed by hand before its Proof; sessions were told to do both by hand and a hook refused them.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-29T15:37:14.178Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: publish-parts.branch.test.js (one branch, pushed and merged by the same call, its own work branch, with a lease; every other branch stays) and issuekit-close.test.js (no close before Proof in any accepted form)"
---

A branch pushed without a pull request stayed on origin and blocked Publish, and an issue could be closed by hand before its Proof; sessions were told to do both by hand and a hook refused them.

## Why

Sessions opened approval cards only to delete a merged branch, and about 22 hub commands closed an issue outside the Proof step.

## Rejected

## Consequences
