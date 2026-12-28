---
type: decisions
title: Main-view cards share one select-then-Send
description: Every main-view answer card draws its buttons with ChoiceButton and sends only with SendButton (approvals/ChoiceSend.jsx, rules in card-rules.js); the task board's TaskAnswer.jsx keeps click-send and shares only the pure rules.
status: stable
tags: []
generated: { by: flow:issue-304, at: 2026-12-28T11:42:31.956Z }
x-xenomoon-audience: client
---

Every main-view answer card draws its buttons with ChoiceButton and sends only with SendButton (approvals/ChoiceSend.jsx, rules in card-rules.js); the task board's TaskAnswer.jsx keeps click-send and shares only the pure rules.

## Why

One shared piece keeps every card the same; a new card with its own buttons would drift back to click-send.

## Rejected

## Consequences
