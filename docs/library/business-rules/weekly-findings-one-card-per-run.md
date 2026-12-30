---
type: business-rules
title: A weekly check ends with one card; the ticked findings become issues
description: Each weekly check ends with one card on that project's board, right after the run, listing its new findings with one tick box each; each ticked finding becomes one issue, a security hole's issue carries no detail (the detail stays in the private report), and a finding not ticked is not shown again.
status: draft
tags: [weekly, security, health, card]
generated: { by: flow:issue-326, at: 2026-12-29T15:40:54.195Z }
x-xenomoon-audience: client
---

Each weekly check ends with one card on that project's board, right after the run, listing its new findings with one tick box each; each ticked finding becomes one issue, a security hole's issue carries no detail (the detail stays in the private report), and a finding not ticked is not shown again.

## Why

Owner, #326 (2026-12-29): "I cannot see it being used. I see the report, but nothing is done." Card answer: "One card per weekly run"; then "On that project's board, right after the run", "Tick boxes on the card, one per finding, then one button", "It is not shown again". He picked "Yes, save it, anyone may see it" on this exact text.

## Context

Covers the framework's weekly security review (hub Mac check, #255) and a private project's weekly health check (#258). Security holes and health findings (alerts, old packages) share the one card. A public text holds at most a number and a severity of a hole.

## Rejected

## Consequences
