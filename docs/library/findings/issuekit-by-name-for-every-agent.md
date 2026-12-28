---
type: findings
title: issuekit-by-name-for-every-agent
description: A sub-agent had no way to run issuekit by name, so most dispatch briefs pasted its path, and briefs restated rules the agent already has.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-28T17:37:39.730Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: issuekit-on-path.test.js (the plugin command and the session-start hook) and long-brief-hook.test.js (the warning over 450 words, never a refusal)"
---

A sub-agent had no way to run issuekit by name, so most dispatch briefs pasted its path, and briefs restated rules the agent already has.

## Why

The path was pasted in 44 of 55 and 70 of 74 briefs in two projects, and a quarter of the measured briefs ran over 450 words.

## Rejected

## Consequences
