# {{WORKSPACE_NAME}} — workspace facts

> Index only: facts and pointers. Rules live in library records, referenced by slug.

## Repos

- `{{acme-api}}` — {{one line: what it is}}
- `{{acme-web}}` — {{one line: what it is}}

One child repo or several: with one, a command run from the workspace folder acts in it; with
several, name the repo (`plugin/docs/workspace-manifest.md`).

## Commands

Run inside the child repo. Fill in each, or write `none`.

- Gate: {{the one command that must pass before a commit}}
- Dev / run: {{the command that starts the repo locally}}
- Local proof: {{the command that runs the proof on a local cluster or the local dev server}}

## Tech tags

{{the `tags` values records use, e.g. node, postgres, react}}

## Where things are

- Records: `.claude/library/<kind>/index.md`
- Shareable docs: {{path}}
