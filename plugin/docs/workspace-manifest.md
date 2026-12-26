# Workspace manifest

A bound project folder can be a plain **parent folder** that holds several git repos (one
"workspace"), instead of one repo. The parent says so with a local file:

```
<parent>/.xenomoon/workspace.json
```

It belongs to the bound folder. It is never shipped in a domain pack and never written inside the
framework repo.

## Format

```json
{
  "version": 1,
  "repos": [
    {
      "name": "acme-api",
      "path": "acme-api",
      "remote": "git@github.com:acme-co/acme-api.git"
    },
    {
      "name": "acme-web",
      "path": "apps/acme-web",
      "remote": "git@github.com:acme-co/acme-web.git",
      "upstream": "git@github.com:acme-tmpl/acme-web.git",
      "mirror": "git@git.example.com:acme-co/acme-web.git"
    }
  ]
}
```

| Field      | Required | Meaning                                                                                                                                                                       |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`  | yes      | Always `1`.                                                                                                                                                                   |
| `name`     | yes      | Short id, unique. Letters, digits, `.`, `_`, `-`.                                                                                                                             |
| `path`     | yes      | Folder of the repo, relative to the parent. No `..`, no nesting of repos.                                                                                                     |
| `remote`   | no       | The repo's `origin` URL. For GitHub, issues and PRs target this repo. It may be empty or missing: the repo is then found as below. `workspace-prepare` refuses such an entry. |
| `upstream` | no       | The repo it was derived from. See below.                                                                                                                                      |
| `mirror`   | no       | A second push target, if the repo is mirrored elsewhere.                                                                                                                      |

`upstream` is written only by `workspace-prepare` (a new workspace), which keeps the source as the `upstream` git remote. The install adds or renames no remote. The base-repo card offers `upstream` as a suggestion, when it is an https or ssh address (`ui/server/cli/base-repo.js`).

A manifest that is present but broken (bad JSON, missing field, duplicate name, a path outside the
parent) is an error, not "no workspace": every reader stops and names the problem.

## What reads it

- `ui/lib/workspace.js` — `loadWorkspace(root)` and `findWorkspace(start)` (walks up to the nearest
  parent holding the file).
- `repoFor(ws, path)` (same file) — which child repo a path belongs to; `null` for the parent.
- issuekit picks the child repo's GitHub repo in one order, when run inside a child: the repo list's
  `remote` (when it is a GitHub URL), then the child's own `.issuekit.json` `repo`, then the child's
  git remote `origin`. A `.issuekit.json` sitting at the parent is not used. An entry with an empty
  `remote` goes to the next source. The same order holds for an issue key (`ui/lib/workspace.js`:
  `repoInOrder`). At the parent itself of a workspace with two or more children it stops and asks for a child or
  `--repo`. With exactly one child, a verb run from the parent acts in that child (`onlyChild` in `ui/lib/workspace.js`). A child without its own `waysOfWorking` block in `.xenomoon/settings.json` reads the parent's (`plugin/docs/process/ways-of-working.md`).
- The installer (`new`) reads default branches and deploy workflows from the children, and prints
  every guess. Pulse marks its sweep degraded (children's PRs/issues are not swept yet); the epic
  tool says its store is local. `issuekit commit` takes the repo from the folder it runs in: run it from the child checkout, or it
  stops (a parent folder, or a repo that is not the one the labels go to, is refused); the issue-dedup hook ignores a parent `.issuekit.json`.

## The parent's `CLAUDE.md`

A new parent gets a `CLAUDE.md` of fixed framework lines and one line per repo, each linking that repo's own `CLAUDE.md` (`<repo>/CLAUDE.md`, else `<repo>/.claude/CLAUDE.md`), or "no CLAUDE.md yet" (`repoLine`, `ui/server/cli/prepare-project.js:57`). It holds no placeholder and copies no repo fact. A parent that already has a `CLAUDE.md` is never written; the onboarding proposes the change (`ui/server/cli/prepare-project.js:92-100`).

## Syncing the repos at install

For each child repo the install fetches, then fast-forwards the checked-out branch, `main` and `develop` when they are only behind. Anything else is listed in `.xenomoon/sync-hold.json` (`ui/lib/repo-sync.js:1-27`). A stop whose cause is gone clears by itself at the next read of the file. A failed git read or a stop file that cannot be read keeps the stop (`recheckSyncHold`).

## Preparing a new workspace

```
node ui/server/cli/workspace-prepare.js --manifest <workspace.json> \
  --target <new parent> --base git@github.com:acme-client [--apply]
```

Dry-run by default (prints the plan). With `--apply`, each repo is cloned from its `remote` into
`<target>/<path>`; that source stays as the `upstream` remote, and `origin` becomes
`<base>/<name>.git`. Nothing is pushed: creating the repos under the new base is a separate step.
The new `<target>/.xenomoon/workspace.json` lists the new origins (`mirror` is not carried over).
It refuses, before changing anything, a target inside the framework repo, a repo folder that
already exists, or a target that already has a manifest.
