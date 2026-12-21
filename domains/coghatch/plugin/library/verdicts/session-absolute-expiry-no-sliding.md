---
type: verdicts
title: "Session: absolute expiry, no sliding renewal"
description: A browser session at the access hub ends a fixed time after sign-in with no sliding renewal, because expiry is only a silent redirect through the identity provider.
status: stable
tags: [auth, security]
generated: { by: agent:migration, at: 2026-12-11T00:00:00Z }
---

A browser session at the access hub ends a fixed time after sign-in with no sliding renewal, because expiry is only a silent redirect through the identity provider.

## Why

When the session expires the user is sent through the identity provider again, which is silent while their provider session is alive, so a short fixed window costs almost nothing.
One number for the session and for the refresh-token absolute expiry (`refresh-absolute-expiry-is-offboarding-window`) leaves one number to reason about.

## Context

The length is the client's choice and stays marked unverified until the organisation states a session policy.
Example: 8 hours, one working day.
