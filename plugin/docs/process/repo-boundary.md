# Repo boundary — why the framework and the project are separate repos

The framework is INSTALLED (a fork/clone of `arthur0n/xenomoon`); projects are BOUND to
it. They never share a repo, and the boundary is what makes the learning loop work:

- **The domain can only learn in one place.** One install serves N projects; every
  approved learning lands in the install's `domains/<name>/` and benefits the next
  project immediately. Vendoring the framework per project would fragment learnings.
- **The project repo hosts no framework files.** Nothing a bound project does commits or
  pushes framework files into the project repo. A session working for a project fixes the
  framework only through `issuekit framework-fix` (a branch and a PR on the framework
  repo). `main` of an install with bound projects refuses commits and pushes. Users update
  the framework with `git pull upstream` and contribute learnings via PRs — both in the
  INSTALL, never the project.
- **Privacy is physical.** Project facts (business rules, data model) live only in the
  project's own files; the contamination gate polices the one crossing point
  (promotions).

## What lives WHERE

In the **project** (the complete list):

- `.xenomoon-project.json` — the domain lock (committed, tiny; only for domains that
  materialize)
- Its own `CLAUDE.md` (an index into the project library), `docs/conventions.md`,
  `design/` PRDs
- `docs/library/` — the client part of the project library (tracked by git)
- `.claude/` — project-local skills/agents and the internal part of the project library
  (`.claude/library/`; its records and `project.md` are never promotable)
- `.xenomoon/` — runtime state (tasks, promotions queue, handoffs) — **gitignored**. Only its
  `handoffs/` folder is deleted at each server start.

In the **install** (framework checkout): everything else — spine (`ui/`), CORE plugin
(`plugin/`), domain packs (`domains/<name>/plugin/` incl. the learned `skills/` +
`library/`).

## Paths: validation, not layout

Any two LOCAL absolute paths work — sessions run with cwd = the project and reach the
framework via explicit `additionalDirectories` + env, never via folder adjacency. Same
parent directory is recommended for tidiness only. The install validates the real
constraints instead (see `ui/server/cli/validate-path.js`): absolute, writable, local
disk (no iCloud/network mounts), and no nesting of one inside the other.
