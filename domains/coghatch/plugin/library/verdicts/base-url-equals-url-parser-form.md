---
type: verdicts
title: A base URL must equal the URL parser's own form
description: A credential base URL is accepted only when it is an http or https URL already in the URL parser's own form, origin plus path, so a query, fragment, whitespace, control character or backslash is refused at boot.
status: stable
tags: [node, url, config, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:46.060Z }
---

A credential base URL is accepted only when it is an http or https URL already in the URL parser's own form, origin plus path, so a query, fragment, whitespace, control character or backslash is refused at boot.

## Why

A looser check lets such URLs through, and they break when a path is appended.
One comparison with the parser's output closes the whole class instead of a list of bad characters.

## Context

## Rejected

## Consequences

The parser drops a default port, so a URL that writes :443 or :80 is refused too and is written without it.
