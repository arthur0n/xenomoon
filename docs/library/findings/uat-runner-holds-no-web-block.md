---
type: findings
title: uat-runner-holds-no-web-block
description: The core uat-runner agent carried the web browser-profile block that the web pack's skill already holds, and had no case for a project with no app to run.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-29T12:47:00.202Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "text: no check can know that a paragraph is true for one domain only"
---

The core uat-runner agent carried the web browser-profile block that the web pack's skill already holds, and had no case for a project with no app to run.

## Why

A core agent text must be true for every domain; the block was read in every domain and one domain has no app.

## Rejected

## Consequences
