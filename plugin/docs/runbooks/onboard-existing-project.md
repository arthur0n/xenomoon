# Runbook: bring an existing, running project into Xenomoon

Most projects we take on already run in production. This is the one repeatable process to onboard them, improved one client at a time.

Each client EPIC ends by updating this runbook with what generalizes; client facts never go in it. This file is version 1. It is the one runbook for every client: every later client edits it, it is never forked per client. Later, when the clients converge, it becomes the input for a standard webapp approach.

Client names, repos, accounts, stack details and credentials stay in the client's own private tracker. Here they are written in generic words.

## harvest checklist

Read-only. Judge nothing yet. The project-onboarding skill covers the scripts, the agent setup and the paid scripts (its Step 1 and Step 1c) when the project already uses Claude. The rest has no skill: do it by hand and write the facts in the client's private tracker.

- [ ] Repos: how many, and which folder is the code. A folder with several repos is a workspace parent.
- [ ] Stack and package manager.
- [ ] The gate command: the one command that must be green before work is done, and what it chains.
- [ ] The scripts in `package.json`, mapped to build, lint, test, smoke and e2e. A missing script is a fact, not a failure.
- [ ] Scripts that spend real money or write to a real database. Smoke scripts are the usual case.
- [ ] Deploy: each path, and what triggers it (a push, a hosted git connection, a manual command).
- [ ] CI: the workflows, the Node version, and how dependencies are pinned.
- [ ] Secrets: where they live and how they reach the project. Never copy a value.
- [ ] Branch model: default branch, develop branch, pull requests or direct pushes.
- [ ] Existing agent setup: `CLAUDE.md`, `.claude/skills`, `.claude/settings.json` and hooks. Report only; never change their settings.
- [ ] Docs and decision records.
- [ ] Issue tracker: where the issues live, and whether it is the code repo or another repo.
- [ ] The GitHub account the project works as, if it is not the owner's own.
- [ ] Names that must stay out of this public repo: add them to the machine's name denylist before the first session.

## fit check against the domain pack

Compare what the project does with what the pack assumes. Record each gap in generic words on the client EPIC. The pack lives in `domains/<name>/`: `domain.json`, `orchestrator.md`, `templates/` and `plugin/`.

What the webapp pack assumes (from its `domain.json` and orchestrator):

- Stack React and Node.js; project file `package.json`; code files `.js .ts .jsx .tsx`.
- Commands are npm scripts: `build`, `lint`, `test`, `smoke`, `e2e`, each run with `--if-present`. The pack has no key for a project-defined full gate.
- GitHub issues drive the work; agents may not write issues with raw `gh issue`.
- Deploy is never run from a session. It happens when the main branch is pushed (directly or by a merged pull request, as the project's branch model says), and CI does the cloud work.
- Every fix carries a regression test.

Fit questions:

- [ ] Does the project's gate command exist as one script, and is it named in the project's `CLAUDE.md` Commands section?
- [ ] Does any script (smoke, e2e) touch real data? If yes, it stays out of the flow.
- [ ] Does the project have more than one deploy path, or one repo with several deployables?
- [ ] Is there an e2e runner? If not, the e2e stage has nothing to run.
- [ ] Is a format check part of the gate?
- [ ] Are the issues in a repo other than the code repo, or is the project a different GitHub account? Then it needs the `github` settings block (`plugin/docs/process/project-github.md`).
- [ ] Do CI Node and dependency pins match the workspace rules?

Close each gap in the pack when it is generic, or in the project when it is the client's own. If no pack fits, the pack is the gap.

## prepare and bind via the hub

The commands are in the framework README.

- [ ] Run `npm run install-project -- <dir>` from inside the install copy. Add `--domain=<name>` when the pack is not the default: without it, a project takes the one domain the existing projects share, and the command stops and asks when they share none. Example: `npm run install-project -- ../alpha-app --domain=webapp`.
- [ ] Read what the install wrote: ignore lines, a `CLAUDE.md` only when the project has none, library stubs, branch model, its own port, its own `.xenomoon/settings.json`, and the `domain` in its entry. It never overwrites existing files.
- [ ] Start the hub with `npm run hub`, then start the project from its row and open it with the Open button.
- [ ] In the first session, run the project-onboarding skill if the project already uses Claude. Approve each write one at a time.
- [ ] Run doctor on the project. End on `doctor: OK`.
- [ ] Start a new session after onboarding; the one that ran it is stale.

## first task through the flow

Not written yet. This section is filled in after step 5 of the first client EPIC (#140 step 5: one real client issue through the flow, up to a local commit), from what that run showed. It holds no invented steps. Until then, use the flow docs in `plugin/docs/flow/` as they are.

## known gaps

What is not known or not built, as of version 1:

- There is no "harvest" skill or code. Only the project-onboarding skill covers part of the harvest.
- No test installs a project that is already running. The onboarding check covers a fresh minimal project only.
- The flow has no "local commit only" value for How far, and nothing defines a proof run on a local cluster.
- Where the webapp pack resolves `validate` is unknown: the pack has no `validate` command key, yet the implement step names it.
- The pack has no model for one repo with two deployables and several tsconfig programs without a workspace layout, and no format-check rule.
- A project with several repos under one parent works: the install reads each repo, and issuekit acts in the repo it runs in (`plugin/docs/workspace-manifest.md`). The one limit is Pulse: it does not sweep the open PRs and issues of each repo.
- Secret-sync scripts, migrations and deploy CLIs need a deny list; how to write it per project is not settled.
- The first-task section is empty until the first client run is done.
