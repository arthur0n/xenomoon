---
type: findings
title: Redis 7.2 is the last BSD-licensed line
description: Redis 7.2.17 is on the last BSD 3-clause line; from 7.4.0 the LICENSE.txt names RSALv2/SSPLv1.
status: stable
tags: [redis, licence, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:44.226Z }
---

Redis 7.2.17 is on the last BSD 3-clause line; from 7.4.0 the LICENSE.txt names RSALv2/SSPLv1.

## Why

Pinning the bundled Redis to 7.2 keeps the database under a permissive licence.

## Context

Read 2026-10-29: 7.4.0 LICENSE.txt names RSALv2/SSPLv1, 7.2.17 COPYING is BSD 3-clause.

## Rejected

## Consequences
