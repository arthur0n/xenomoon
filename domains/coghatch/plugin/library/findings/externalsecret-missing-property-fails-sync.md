---
type: findings
title: ExternalSecret sync fails on a missing property
description: An ExternalSecret whose spec.data lists a property that is missing from the SSM JSON value fails its whole sync, so the target Secret is not updated.
status: stable
tags: [external-secrets, ssm, kubernetes, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:42.663Z }
---

An ExternalSecret whose spec.data lists a property that is missing from the SSM JSON value fails its whole sync, so the target Secret is not updated.

## Why

One missing field blocks every key of that Secret, not only the new one.

## Context

Order for a key going live on a cluster: add the field to the SSM JSON, then its spec.data entry, read the synced Secret back to see the key, then roll the image.

## Rejected

## Consequences

spec.data lists only keys that must exist in the SSM JSON; optional and live-only keys stay out of it.
