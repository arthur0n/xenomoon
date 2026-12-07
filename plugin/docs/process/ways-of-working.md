# Ways of working

How a change reaches production, in Git terms. Each project records it once. Code reads it; nothing guesses it from a branch name.

## The three ways

The way says where a change lands. The owner picks one per project.

| Way               | In the owner's words                                                  | Used for                                         |
| ----------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| `push-to-main`    | Push directly to `main`. No branches, no pull requests.               | POC, MVP, experiments                            |
| `pr-into-main`    | Branch, then pull request into `main`.                                | Projects that review before `main`               |
| `pr-into-develop` | Branch, then pull request into `develop`, then `develop` into `main`. | Projects that collect changes on `develop` first |

Under both pull request ways the work branch is deleted at merge.

## Branches and worktrees

Each way states whether it works on branches (`branches` in `WAY_OPTIONS`, `ui/lib/ways-of-working.js`).

| Way               | Works on branches |
| ----------------- | ----------------- |
| `push-to-main`    | no                |
| `pr-into-main`    | yes               |
| `pr-into-develop` | yes               |

A way that works on branches builds every issue in its own worktree, made by `issuekit worktree <N>`.
A way that does not builds in the main checkout.
The code reads the property, never the way's name (`waysUseBranches`, `builtInWorktrees`).
A new way is added in one place: `WAY_OPTIONS`.
The optional key `worktree: false` turns worktrees off. It never turns them on.
With it, a pull request way builds in the main checkout, on the issue branch that `issuekit worktree <N>` creates and switches to.
Under `push-to-main` no branch is made.
When the project builds in worktrees, a sub-agent's edit of the main checkout is refused. Its edits inside the issue's worktree are granted like project edits.
The branch names are recorded too: `main`, and `develop` for `pr-into-develop`.

## How the project goes live after `main`

| Go live | Meaning                                                 |
| ------- | ------------------------------------------------------- |
| `ci`    | A CI workflow that runs on push to `main` deploys it.   |
| `none`  | Landing on `main` is the last step. Nothing deploys it. |

The install scan proposes `ci` when a workflow runs on push to the default branch.

## What the three How-far values mean

The contract's "How far" line takes one of three values. The same three in every project.

| Value                 | `push-to-main`            | `pr-into-main`                            | `pr-into-develop`                               |
| --------------------- | ------------------------- | ----------------------------------------- | ----------------------------------------------- |
| `pull request opened` | no such step              | pull request into `main` open, not merged | pull request into `develop` open, not merged    |
| `merged`              | no such step              | merged into `main`                        | merged into `develop`                           |
| `go live`             | pushed to `main` and live | merged into `main` and live               | `develop` → `main` pull request merged and live |

Anything that lands on `main` is checked against `go live`.
On `pr-into-develop`, go live is a pull request `develop` → `main`: the publisher opens it (`gh pr create`) and the orchestrator merges it with `issuekit pr merge --when-green`.
With `merged`, the issue leaves Publish with its branch and worktree kept, named "kept until it reaches main". Cleanup removes only work proven inside `main`.
A push of a work branch is allowed only for the push lane (the senior-analyst); the main loop is denied (`pushDecision` in `ui/lib/consequential.js`).
Every other push is left to `policy.push`.
The words are in `ui/lib/ways-of-working.js` (`howFarOptions`); a project's text puts its branch names and its go-live answer into each.

## Where it is saved

The block `waysOfWorking` in `<project>/.xenomoon/settings.json`:

```
{ "way": "push-to-main" | "pr-into-main" | "pr-into-develop",
  "main": "<branch>", "develop": "<branch>" (only for pr-into-develop),
  "goLive": "ci" | "none",
  "worktree": false (optional) }
```

Any other value counts as not recorded, including a `worktree` that is not `false`.
A git worktree reads the block from the main checkout (`resolveProjectDir`, `ui/lib/project-settings.js:247`), because `.xenomoon/` is git-ignored and absent in a worktree.
The session refuses Edit, Write, MultiEdit and NotebookEdit of `.xenomoon/settings.json` and `.xenomoon/tasks.json` (`protectedStateFile` in `ui/lib/project-paths.js`, enforced in `ui/server/core/ui-control.js` and `plugin/hooks/consequential-gate.mjs`).
A write from a shell command is not refused. It stays with review.
This protection stops a confused agent, not a deliberate forgery. A multi-step forgery also stays with review: editing the workspace manifest, then a board it no longer protects; writing through a symlinked board; two sessions writing one board at once.
The ask tool writes the answer.

## When it is asked

- At install: both questions (`ui/server/cli/new.js`).
- Block missing: the orchestrator asks once with the ask tool, `kind: "way"` and `kind: "go-live"`, and the answer is saved. A block already recorded makes the tool refuse the question.
- Until it is recorded, every push and branch creation asks for approval, and the session text tells the orchestrator to ask.

## How far is asked

The agent that confirms the Direction asks with the ask tool, `kind: "how-far"` and the issue number. The tool writes the question and the three options, each with its meaning in this project. The agent never writes its own options. The tool refuses options and question text with a kind.

The contract takes the value from the owner's answer. `issuekit record --kind contract` reads the newest answered `how-far` question of the same repo and issue. It refuses when there is none, when the line differs from the answer, or when the answer is not one of the three values.
The check reads the recorded question. A shell write to the state files is not refused, so review covers it.
