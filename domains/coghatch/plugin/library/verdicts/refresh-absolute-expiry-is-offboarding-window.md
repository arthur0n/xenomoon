---
type: verdicts
title: Refresh absolute expiry is the offboarding window
description: Refresh tokens carry an absolute expiry equal to the session length, and that number is the offboarding window; every refresh also re-checks the ACL, so a removal acts at the next refresh.
status: stable
tags: [oauth, auth, security]
generated: { by: agent:migration, at: 2026-12-11T00:00:00Z }
---

Refresh tokens carry an absolute expiry equal to the session length, and that number is the offboarding window; every refresh also re-checks the ACL, so a removal acts at the next refresh.

## Why

ASVS 10.4.8 (L2) requires refresh tokens to have an absolute expiration; the value answers "how long does an offboarded employee keep access?".
The expiry is an upper bound, not the only control: a disabled identity-provider account cannot complete a new login, so the exposure is only the tokens already held.

## Context

Every code exchange and every refresh re-reads the ACL entry, the recorded consent and the digest of the approved client document.
The client-document check is bounded by its cache, so it is not immediate.
Example: 8 hours, the same as the browser session (`session-absolute-expiry-no-sliding`).
Later option: derive the ACL from identity-provider group membership, shrinking the window to a sync interval.
