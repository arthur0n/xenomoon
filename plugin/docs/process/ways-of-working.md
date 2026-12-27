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
| `ci`    | A CI workflow deploys what lands on `main`.             |
| `none`  | Landing on `main` is the last step. Nothing deploys it. |

The install scan proposes `ci` when a workflow runs on push to the default branch.

## What the How-far stop points mean

The contract's "How far" line takes one stop point of the project's route. The labels are the same in every project; the meaning names the project's branches.

| Stop point                    | `push-to-main`    | `pr-into-main`    | `pr-into-develop`  |
| ----------------------------- | ----------------- | ----------------- | ------------------ |
| `no commit`                   | yes               | yes               | yes                |
| `commit`                      | yes               | yes               | yes                |
| `push`                        | yes               | yes               | yes                |
| `pull request opened`         | no such step      | into `main`       | into `develop`     |
| `merged`                      | no such step      | into `main`       | into `develop`     |
| `pull request to main opened` | no such step      | no such step      | `develop` → `main` |
| `merged to main`              | no such step      | no such step      | `develop` → `main` |
| `go live`                     | `goLive: ci` only | `goLive: ci` only | `goLive: ci` only  |

The route is in `ROUTES` (`ui/lib/stop-points.js:47`), the labels in `STOP_LABELS` (`ui/lib/stop-points.js:33`).
With `goLive: ci` the route ends with `go live`, after the point that lands on `main` (`stopRoute`, `ui/lib/stop-points.js:86`). Publish at `go live` starts the deploy and waits for it. Publish at the landing point ends at the merge, and the change goes out with the next scheduled deploy.
The old lines `pull request opened` and `merged` still read. With `goLive: none` a stored `go live` still reads and means the route's last point (`routeStop`, `ui/lib/stop-points.js:171`).
A move is allowed when its point is at or before the stop (`stopAllows`, `ui/lib/stop-points.js:183`).

- `no commit`: `issuekit commit` and the commit hook refuse (`ui/server/cli/issuekit-commit.howfar.js:29`, `plugin/hooks/commit-gate.sh:175`).
- Below `push`, `pull request opened` or `merged`: a push, a pull request or a merge is refused (`ui/server/cli/issuekit-push.js:218`, `ui/server/cli/issuekit-plumb.js:292`).
- Publish checks what the stop expects (`ui/server/features/tasks/publish-check.js:128-152`).

Anything that lands on `main` is the route's landing point (`landingPoint`, `ui/lib/stop-points.js:195`): `push` on `push-to-main`, `merged` on `pr-into-main`, `merged to main` on `pr-into-develop`. It is the last point only when `goLive` is `none`.
On `pr-into-develop`, the pull request `develop` → `main` is opened and merged by the publish tool (`mcp__ui__publish`, parts `pull-request-main` and `merge-main`, in the order of `chainFor` in `ui/server/features/tasks/publish-chain.js`) in a project session.
Only a terminal session with no project server types `issuekit pr <N> --head develop --base main` and `issuekit pr merge <PR#> --when-green`.
Known limit: the `develop` → `main` pull request has no Codex review, so the merge verb refuses its merge until a review receipt exists (`decideMerge`, `ui/lib/merge-decision.js`).
With `merged`, the issue leaves Publish with its branch and worktree kept, named "kept until it reaches main". Cleanup removes only work proven inside `main`.
In a project session a push of a work branch goes through the publish tool, which the main session calls; in a terminal session only the push lane (the senior-analyst) pushes (`pushDecision` in `ui/lib/consequential.js`).
Every other push is left to `policy.push`.
The words are in `ui/lib/stop-points.js` (`stopPoints`); `howFarOptions` puts the project's default stop first (`ui/lib/ways-of-working.js:452`).

## Where it is saved

The block `waysOfWorking` in `<project>/.xenomoon/settings.json`:

```
{ "way": "push-to-main" | "pr-into-main" | "pr-into-develop",
  "main": "<branch>", "develop": "<branch>" (only for pr-into-develop),
  "goLive": "ci" | "none",
  "defaultStop": "<stop id on the route>" (optional),
  "worktree": false (optional) }
```

Any other value counts as not recorded, including a `worktree` that is not `false`.
A git worktree reads the block from the main checkout (`resolveProjectDir`, `ui/lib/project-settings.js:247`), because `.xenomoon/` is git-ignored and absent in a worktree.
The session refuses Edit, Write, MultiEdit and NotebookEdit of `.xenomoon/settings.json` and `.xenomoon/tasks.json` (`protectedStateFile` in `ui/lib/project-paths.js`, enforced in `ui/server/core/ui-control.js` and `plugin/hooks/consequential-gate.mjs`).
A write from a shell command is not refused. It stays with review.
This protection stops a confused agent, not a deliberate forgery. A multi-step forgery also stays with review: editing the workspace manifest, then a board it no longer protects; writing through a symlinked board; two sessions writing one board at once.
The ask tool writes the answer.

## When it is asked

- At install: the setup questions, one at a time (`ui/server/cli/new.js:317`).
- Block missing: the agent asks with the ask tool, one kind at a time, in this order: `develop`, `branches`, `worktree`, `default-stop`, `go-live` (`SETUP_ORDER`, `ui/lib/ways-of-working.js:78`). The tool refuses a kind that is not next or that an earlier answer decided (`ui/server/mcp-tools/ask-tool.js:99`). A setup question shows as a chat card (`ui/server/mcp-tools/ask-tool.js:409`).
- Words typed on a setup question are Other: the owner's answer, which closes the card and records nothing. The agent asks again with `suggest` set to the matching option id. Only a click on an option records it (`ui/server/features/tasks/tasks-store.setup.js:4-6`).
- Block recorded with no `defaultStop`: the agent asks `default-stop` once. The choices are the stop points of the recorded route, `go live` included when the project deploys. The next issues follow the answer.
- The owner says an answer is wrong: the agent asks that kind again with `redo: true`, also after the block is recorded; the owner's next click replaces the answer and rewrites that one field, and a `develop`, `branches` or `go-live` correction reopens `default-stop` (`redoQuestion`, `ui/server/mcp-tools/ask-tool.js`; `settleCorrection`, `ui/server/features/tasks/tasks-store.setup.js`).
- Until it is recorded, every push and branch creation asks for approval, and the session text tells the orchestrator to ask.

## How far is asked

An issue follows the project's default stop with no How far card. This holds for any default stop, also `merged` and `go live`. A project with no default stop is asked `default-stop` once; every later issue follows it.
The agent that confirms the Direction asks with the ask tool, `kind: "how-far"` and the issue number, only when the owner says this issue is different. The tool writes the question and the stop points of the route, each with its meaning in this project, the project's default stop first. The agent never writes its own options. The tool refuses options and question text with a kind.
With at most one flow issue open the question shows in the chat; with more, on the board (`inChat`, `ui/server/mcp-tools/ask-tool.js:420`).

The issue's stop is saved with the issue when it enters Contract: the answered `how-far` card of that issue, else the project's default. A move into Contract with neither is refused and names the ask. A later change of the default does not change the saved stop.
The contract takes the value from the saved stop. `issuekit record --kind contract` refuses a line that differs from it, or that is not a label of the route.
The review receipt before a merge, the wait for the deploy run at `go live`, and the owner's approval of a merge or push that starts a deploy are not changed by the stop.
A shell write to the state files is not refused, so review covers it.

## Where an issue waits for the stop

- Stop `no commit`: after Review or Fix the issue waits in Ready, not committed. The owner's word moves it to Commit (`ui/server/features/tasks/flow-task.js:357`, `ui/server/features/tasks/flow-machine.js:138`).
- Stop `commit`: after Commit the issue waits in Ready, not published (`ui/server/features/tasks/flow-task.js:358`).
- `github.noAgentPush` holds every entry into Publish in Ready, not published (`ui/server/features/tasks/flow-task.js:367`).

## The sync hold

The install fetches each repo, then fast-forwards the checked-out branch, `main` and `develop` when they are only behind. Any other branch state is listed in `.xenomoon/sync-hold.json` (`ui/lib/repo-sync.js:27`). The first session message shows the list and asks the owner's go (`ui/server/core/first-boot.js:25`). No flow moves past Screening until the owner's go clears the hold (`ui/server/features/tasks/flow-task.holds.js:11`).
