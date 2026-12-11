---
type: findings
title: Date.UTC maps years 0-99 to 1900-1999
description: Date.UTC maps years 0001 to 0099 to 1901 to 1999, so a parsed year below 100 lands in the twentieth century.
status: stable
tags: [node, javascript, dates, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.455Z }
---

Date.UTC maps years 0001 to 0099 to 1901 to 1999, so a parsed year below 100 lands in the twentieth century.

## Why

A truncated or mistyped year gives a valid-looking wrong date instead of an error.

## Context

## Rejected

## Consequences
