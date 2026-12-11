---
type: verdicts
title: Read the rendered diff before an Inngest chart upgrade
description: A new Inngest chart version is pulled, rendered with helm template and its diff read before the upgrade, because the chart is upstream code installed from a pin.
status: stable
tags: [inngest, helm, upgrades, stack]
generated: { by: agent:migration, at: 2026-12-11T13:22:45.907Z }
---

A new Inngest chart version is pulled, rendered with helm template and its diff read before the upgrade, because the chart is upstream code installed from a pin.

## Why

The chart decides keys, Secrets and images the server gets; a silent template change can move any of them.

## Context

A new server version is a change to the pins and image.tag in every values file, never latest.

## Rejected

## Consequences
