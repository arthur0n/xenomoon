---
type: findings
title: read-dedup-removed
description: "The read-dedup hook was removed (#248): it keyed on session_id, which sub-agents share, so most of its refusals were wrong."
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-25T10:50:30.333Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "text: removed, no hook or check exists; hooks.json names only hooks on disk (ui/lib/plugin-hooks.test.js)"
---

The read-dedup hook was removed (#248): it keyed on session_id, which sub-agents share, so most of its refusals were wrong.

## Why

780 of 791 refusals hit an agent that had never read the file. Only 35 of 9,307 reads were real repeats, about 49,000 tokens.

## Rejected

## Consequences
