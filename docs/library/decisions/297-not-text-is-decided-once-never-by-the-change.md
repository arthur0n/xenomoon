---
type: decisions
title: Not text is decided once, never by the change
description: Whether a file is not text is decided once, from the whole diff read with the change's own .gitattributes ignored; a part's 'not text' line never stands in for a file that has text lines.
status: stable
tags: []
generated: { by: flow:issue-297, at: 2026-12-28T10:12:03.055Z }
x-xenomoon-audience: client
---

Whether a file is not text is decided once, from the whole diff read with the change's own .gitattributes ignored; a part's 'not text' line never stands in for a file that has text lines.

## Why

the change can edit .gitattributes and git's own content check can differ inside a part, so a part could hide lines that the whole change has (#297, F1).

## Rejected

## Consequences
