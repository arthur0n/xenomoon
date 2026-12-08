---
type: verdicts
title: three-levels-framework-domain-project
description: Target, not built yet: the framework is one install per machine (today it is one install per domain); a domain is a kind of product that changes how the framework works and holds the lessons true for anyone building it; a project's lessons stay in the project.
status: stable
tags: [architecture, install, domain, library, target]
generated: { by: human:arthur0n, at: 2026-12-08T12:51:03.873Z }
---

Target, not built yet: the framework is one install per machine (today it is one install per domain); a domain is a kind of product that changes how the framework works and holds the lessons true for anyone building it; a project's lessons stay in the project.

## Why

Owner, 2026-12-08: "The framework is one thing that we're going to fix all the time, is one install."
"It's not only lesson learned": a domain also changes the routing and the kind of tests for its kind of product.
"that is a lesson learned that should be promoted for the domain [...] Because that could happen with anyone."

## Context

This is the target. Today is still one install per domain; `plugin/docs/process/direction.md` lists Today and Target apart (#145).

## Rejected

One hub per domain.
A domain that holds only lessons learned.
One install for every domain built now, before the first project of a second domain.

## Consequences

A second domain is its own install until the one-install change lands.
A lesson moves up one level only after the owner approves it.
