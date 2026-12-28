---
type: decisions
title: Security review ignores the change's own attributes
description: Every git diff the security review reads or lets its model read is made with the change's own .gitattributes ignored (the empty tree as the attribute source), and the review needs git 2.43 or newer for it.
status: stable
tags: []
generated: { by: flow:issue-303, at: 2026-12-28T11:06:32.191Z }
x-xenomoon-audience: client
---

Every git diff the security review reads or lets its model read is made with the change's own .gitattributes ignored (the empty tree as the attribute source), and the review needs git 2.43 or newer for it.

## Why

The change controls its own .gitattributes, so it could make the review see no text for a file it changes (#303, #297).

## Rejected

## Consequences
