---
type: findings
title: one-commit-with-own-hook-and-harmless-leftover-is-removed
description: The commit tool split one piece of work into code, tests and docs commits, which a project's own pre-commit hook refused; a cleanup that failed with no merge base after a real merge blocked Publish and held back the next issue.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-29T21:31:27.679Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: issuekit-commit.hook.test.js (one commit when git can run a pre-commit hook), issuekit-cleanup.no-base.test.js (an uncomparable branch is kept and the cleanup goes on) and publish-parts.branch.test.js (a leftover proven inside the merged pull request is removed by the step; unmerged work still blocks; no command is printed)"
---

The commit tool split one piece of work into code, tests and docs commits, which a project's own pre-commit hook refused; a cleanup that failed with no merge base after a real merge blocked Publish and held back the next issue.

## Why

In two sessions of one project the owner got 23 approval cards and a change took almost 16 hours from commit to live.

## Rejected

## Consequences
