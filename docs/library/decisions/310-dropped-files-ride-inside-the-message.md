---
type: decisions
title: Dropped files ride inside the message
description: A dropped file goes to the agent inside the chat message (PDF as a PDF document block, text as a plain-text document block); no separate copy is written, and the saved chat keeps the file's content like the rest of the message.
status: stable
tags: []
generated: { by: flow:issue-310, at: 2026-12-28T17:41:56.761Z }
x-xenomoon-audience: client
---

A dropped file goes to the agent inside the chat message (PDF as a PDF document block, text as a plain-text document block); no separate copy is written, and the saved chat keeps the file's content like the rest of the message.

## Why

Same path as pasted images; the saved chat is what lets a session resume, so the content stays there even after the change is undone.

## Rejected

## Consequences
