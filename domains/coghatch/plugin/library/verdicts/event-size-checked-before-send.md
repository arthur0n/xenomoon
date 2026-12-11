---
type: verdicts
title: Check an event's size before sending it
description: A trigger function that hands caller-sized data to the next function measures the event in its own check-size step before sending it and refuses one over the server's limit, with no retry and nothing sent.
status: stable
tags: [inngest, events, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:50.304Z }
---

A trigger function that hands caller-sized data to the next function measures the event in its own check-size step before sending it and refuses one over the server's limit, with no retry and nothing sent.

## Why

Server v1.47.0 has DefaultMaxEventSize 512 KiB (pkg/consts/consts.go) and drops a larger event.

## Context

The measure is the UTF-8 length of JSON.stringify({ name, data }) plus a 1 KiB margin for the id, ts and meta the SDK (4.25.0) adds on send.
A trigger without this check fails at the send when its hand-off is too large.

## Rejected

## Consequences
