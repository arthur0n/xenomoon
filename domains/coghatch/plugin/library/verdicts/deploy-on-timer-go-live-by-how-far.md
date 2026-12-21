---
type: verdicts
title: "Test once, deploy once: a timer deploys main, How far go live dispatches it"
description: A push to main never deploys; a timer deploys main in batches, a manual dispatch deploys at once, and a green deploy marks each issue in it as deployed.
status: stable
tags: [ci]
source: owner decision 2026-12-14
generated: { by: human:migrate, at: 2026-12-15T00:00:00Z }
---

A push to main never deploys; a timer deploys main in batches, a manual dispatch deploys at once, and a green deploy marks each issue in it as deployed.

## Why

When a push to main runs the same suite as the pull request and deploys, each issue pays for the suite twice and every merge deploys alone.

## Context

- A push to main validates and skips the tests when a green pull request run tested the same tree.
- A timer deploys main (hourly in working hours) when its tip is not the last deployed commit.
- A manual dispatch deploys at once. How far `go live` uses it.
- A deploy runs the tests first unless that tree was tested. A running deploy is never cancelled.
- A deploy run picks its deploy jobs from the diff since the last green deploy.
- Deploy job names start with "Deploy", or are listed in `.issuekit.json` `deployJobs`.
- The client repo's deploy workflow writes the record; the hub only reads the runs. On a green deploy the workflow comments "deployed in run X" and adds the label `deployed` on each issue in it. On a failed deploy it comments and reopens. Only Proof closes an issue.
- `issuekit deploy-check <issue#>` is the check: deployed, waiting or failed.
