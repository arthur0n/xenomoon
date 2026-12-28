---
type: findings
title: agent-text-matches-agent-tools
description: Agent and skill texts told an agent to load a skill with no Skill tool, and four label steps named no command, so agents guessed raw gh and were refused.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-28T17:30:12.139Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: agents-lint (lint-agent-text: skill load, file write and raw gh label orders against the agent's tools); the label commands named in the four skills are text: no check can know that a step lacks its command"
---

Agent and skill texts told an agent to load a skill with no Skill tool, and four label steps named no command, so agents guessed raw gh and were refused.

## Why

The refused calls repeated in most harvested sessions and each cost a retry.

## Rejected

## Consequences
