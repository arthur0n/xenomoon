---
type: findings
title: A secret-store change reaches a pod only after sync and restart
description: A value changed in AWS SSM reaches a running pod only after the ExternalSecret syncs it into the Secret and the Deployment is restarted, because env vars are read once at container start.
status: stable
tags: [external-secrets, kubernetes, ssm, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:42.524Z }
---

A value changed in AWS SSM reaches a running pod only after the ExternalSecret syncs it into the Secret and the Deployment is restarted, because env vars are read once at container start.

## Why

An ExternalSecret refreshes on its refreshInterval; the sync updates the Secret but never restarts pods.
A running pod does not see an SSM change after a sync, however long it waits; it sees it only after a restart.

## Context

Force the sync early by annotating the ExternalSecret with force-sync set to the current Unix timestamp, with --overwrite.
Then run a rollout restart of the Deployment that reads the Secret.
A credential the app parses at boot (for example a re-consented OAuth token) keeps the old value until that restart.

## Rejected

## Consequences
