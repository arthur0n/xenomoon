# History — where the framework started

This is the one place that says how it began. Everything else describes what is true now.

## The start

Xenomoon began as a domain-focused fork of Xenodot Forge (`arthur0n/xenodot-forge`), a framework
for Godot games. The first commit of this repo ("Init: Xenodot Forge") is dated 2026-06-12.

## What came from it, what did not

- Taken: the hub and session spine (server, UI, agents, hooks).
- Dropped: the engine payload (Godot, `.tscn`/`.gd`, the game agents). Godot never became a domain here.
- Changed: the bronze "lunar" identity, and the domain packs (`webapp`, `expoapp`, and later others).

## How updates came in

Updates were pulled one way, from the source into this repo, never pushed back. A sync command
(`/sync-upstream`) reviewed the incoming commits, and a rebrand script (`scripts/rebrand.mjs`)
renamed what arrived. A push hook blocked any push to the source.

## Roles moved into the core

A domain pack used to ship its own analyst, developer, reviewer and tester. That put the framework's
own purpose behind a pack choice and drifted into one role per tree. The promotion process
(`plugin/docs/process/promote-agent-to-core.md`) moved the roles into the core, one stage at a time.

## Today

On 2026-12-11 (issue #166) the sync was removed: the command, the rebrand script, the push block
and the Godot checks. This repo is the parent now. Other repos fetch from it (see
`docs/DOWNSTREAM.md`).
