---
type: findings
title: more-work-helper-uses-question
description: A helper agent's call of the tasks tool also got the more-work line and used up the question of the day; now only the main agent's call gets it.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-29T20:30:10.733Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: task-tool.more-work.test.js"
---

A helper agent's call of the tasks tool also got the more-work line and used up the question of the day; now only the main agent's call gets it.

## Why

The owner's question of the day was spent on a call that could not ask him.

## Rejected

## Consequences
