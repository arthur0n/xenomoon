---
type: verdicts
title: one-workspace-with-framework-and-projects-folders
description: "Target, not built yet: a machine has one workspace folder whose name carries no domain, holding framework/ (the one framework copy, where the hub is started) and projects/ (every project); a domain is a folder inside the framework copy."
status: stable
tags: [architecture, install, layout, target]
generated: { by: human:arthur0n, at: 2026-12-08T20:59:01.259Z }
---

Target, not built yet: a machine has one workspace folder whose name carries no domain, holding framework/ (the one framework copy, where the hub is started) and projects/ (every project); a domain is a folder inside the framework copy.

## Why

Owner, 2026-12-08: "if I'm inside of the folder is saying hub, but it's not hub, it's confusing. We should not use that."
A workspace named after a domain says one hub per domain, which the direction rejects (three-levels-framework-domain-project).

## Context

The owner agreed to the names on 2026-12-08 ("agree"). The full layout and its one exception are in `plugin/docs/process/direction.md`, section "Folders on a machine" (#145); the rename is part of #146.

## Rejected

A workspace folder per domain.
The framework copy named `hub`.
Projects grouped by domain on disk.

## Consequences

A project whose repo may not be moved stays where it is and is linked by its full path.
The work folders of a project's issues are made beside its repo.
