---
type: findings
title: rm-guard-reads-plain-path-words
description: The forced-delete guard refused rm -r on a path whose name holds -f and refused searches for the text; the turn-end check read a report line no text asks for; the override log counted task notifications.
status: draft
tags: []
generated: { by: human:Arthur Nunes, at: 2026-12-28T14:26:17.355Z }
x-xenomoon-audience: client
x-xenomoon-held-by: "check: the rm rows in the block-destructive-shell hook tests (every wrapped or doubtful forced delete stays refused)"
---

The forced-delete guard refused rm -r on a path whose name holds -f and refused searches for the text; the turn-end check read a report line no text asks for; the override log counted task notifications.

## Why

Honest commands were refused 7 to 24 times per project in the harvested sessions, and agents worked around the guard.

## Rejected

## Consequences

The finding that the turn-end check sends a session back while a card is open did not hold: the check already accepts a turn with an open card, and no harvested session shows that send-back. Nothing was changed for it.
