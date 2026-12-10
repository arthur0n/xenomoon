# {{WORKSPACE_NAME}} — workspace

> Framework side only. Each repo's own `CLAUDE.md` holds its facts, gate, commands and rules;
> this file links them and copies none of them.

## How the framework works

- This folder is the workspace parent: it holds the child repos and `.xenomoon/workspace.json`
  (framework folder: `plugin/docs/workspace-manifest.md`, not in this workspace). It is not a repo itself.
- Decisions, conventions and guidelines are kept as records; code changes happen inside a child
  repo, under that repo's own `CLAUDE.md`.
- With one child repo, a command run from this folder acts in it; with several, name the repo.

## Library

- Records live in `docs/library/<kind>/` (the client may see them) and `.claude/library/<kind>/`
  (internal), one decision per record; `index.md` and `log.md` are generated (framework folder:
  `plugin/docs/library-record-standard.md`). Knowledge true for another client of the same product
  belongs to the domain library.
- Write, amend and replace records with the `mcp__ui__library` tool, never by hand; find them with
  its `search` action first.

## Repos
