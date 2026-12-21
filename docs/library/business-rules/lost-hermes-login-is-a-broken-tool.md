---
type: business-rules
title: A lost Hermes login is a broken tool, shown with the exact login command
description: "When the Hermes login is gone, the hub says so and gives the right login command; the check says 'logged out' with it, and the Hive treats a run failed for a lost login as a broken tool: it stops, no Hermes retry, no quiet switch to another researcher."
status: stable
tags: [hermes, login, research]
generated: { by: agent:xenomoon:product-owner, at: 2026-12-15T15:15:55.510Z }
x-xenomoon-audience: client
---

When the Hermes login is gone, the hub says so and gives the right login command; the check says 'logged out' with it, and the Hive treats a run failed for a lost login as a broken tool: it stops, no Hermes retry, no quiet switch to another researcher.

## Why

Owner, #174 (2026-12-15): "when the Hermes login is gone, the hub says so and gives the right login command." "The Hermes check, so the Test button on the Hermes card and the hub's start of Hermes both say 'logged out' with the exact login command." "Treats it as a broken tool. It stops, tells you the login is gone with the exact login command, does not retry Hermes and does not quietly use another researcher."

## Context

2026-12-11 to 2026-12-14 the hub profile's Nous login was gone: the check stayed green (it only asked whether the gateway answers), every run failed with 'No access token found', the Hive retried and fell back to another researcher, and the hub pointed at 'hermes portal open' (subscription page) instead of 'hermes portal login'.

## Rejected

## Consequences
