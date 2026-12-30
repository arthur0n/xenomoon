# A project's own GitHub account

A project can name the GitHub account it works as. The block sits in `<project>/.xenomoon/settings.json`. With it, commits carry the project's email, `gh` and git act as the project's user, and the owner can keep every push for himself. The issues can live in another repo than the code. With no block, nothing here applies.

## The `github` block

| Key            | Type    | Meaning                                                                                                          | When absent                                                     |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `user`         | string  | GitHub login the project's `gh` and git calls use                                                                | The block is refused (broken)                                   |
| `commitEmail`  | string  | The one email every commit records                                                                               | The block is refused (broken)                                   |
| `issuesRepo`   | string  | `owner/repo` that holds the issues (`acme-co/acme-issues`)                                                       | Issues are in the code repo                                     |
| `noAgentPush`  | boolean | `true`: no agent pushes; the owner pushes by hand                                                                | Off: agents push as the flow allows                             |
| `findingsRepo` | string  | Private `owner/repo` that gets a weekly finding's issue (`acme-co/acme-findings`); its flow is not on this board | The issues repo, only when it is private; else nothing is filed |

Any other key, or a wrong type, is refused with the file, the key and a valid value (`ui/lib/project-settings.js:246`, rules at `:218`). A refused block stops the commit and push hooks, the flow, and server start; it never reads as "no block".

A settings file that cannot be parsed stops the work only when its text contains `"github"` (with the quotes). Without that text it reads as "no block". A file that cannot be read, or is not a regular file inside the project, always stops it (`ui/lib/project-settings.js:59`, `:246`).

## Install flags

`npm run install-project -- <dir> --github-user=acme-bot --github-commit-email=dev@example.invalid [--github-issues-repo=acme-co/acme-issues] [--no-agent-push]`

`--github-user` and `--github-commit-email` go together; the other two flags need both (`ui/server/cli/prepare-project.js:184`). The result is checked by the same reader as above.

## What changes when the block is set

Identity (`ui/server/core/gh-token.js`, called at `ui/server/start/project-server.js:133`):

- The server and its agent sessions run `gh` and git as `user`, with that user's token. The machine's active `gh` account is not switched.
- `issuekit` run from a plain shell installs the project's user itself and refuses a different `--user` (`enterProjectIdentity`, `ui/server/cli/issuekit-lib.js:438`).
- The hook `plugin/hooks/git-identity-gate.mjs` (`ui/lib/git-identity.js:431`) denies a git command that creates a commit when its author or committer email is not `commitEmail`. The refusal names the git setting to change.
- The commit verbs are `commit`, `merge`, `pull`, `revert`, `stash`, `commit-tree`, `notes`, `cherry-pick`, `am`, `rebase` and `replay`. `fast-import` and `filter-branch` are denied because their identities cannot be read (`COMMIT_VERBS`, `ui/lib/git-identity.verbs.js:17`).
- A git alias is resolved to its command before the check (`expandAlias`, `ui/lib/git-identity.verbs.js:89`). An alias that cannot be read is denied.
- On the same command line, these are denied: `-c` for credentials, address rewrites, `http.extraheader`, proxy, certificates, `core.sshcommand`, `core.askpass`, `core.hookspath`, remote addresses or aliases; a config write to a remote, credential or alias before a push or commit; a token or config-location variable (`GH_TOKEN`, `GIT_CONFIG*`, `HOME`) (`ui/lib/git-identity.push.js:21`, `:51`).

Pushes (`ui/lib/git-identity.js:489`):

- A push is denied unless it goes to an HTTPS address on github.com. A push the hook cannot read is denied.
- An `http.*.extraheader` already in the git config blocks every push, because it can carry another account's credential. Find it with `git config --show-origin --get-regexp 'http\..*extraheader'` and remove it with `git config --unset-all <key>` (`ui/lib/git-identity.push.js:221`).
- With `noAgentPush`, every agent push is denied: `git push`, `git send-pack`, `git subtree push` and `git lfs push` (`ui/lib/remote-write.js:54`).
- With `noAgentPush`, a `gh` call that writes to a pull request or a ref is denied too: `gh pr`, `gh release create`, `gh workflow run`, `gh repo sync`, `gh api` writes outside issue and label paths. A `gh` call the hook cannot read is denied. `gh issue` and `gh label` writes, such as comments and labels, stay allowed (`ui/lib/remote-write.js:139`, `ui/lib/git-identity.js:495`).
- With `noAgentPush`, `issuekit` verbs that push, or open, merge or edit a pull request, refuse (`ui/server/cli/issuekit-remote.js:36`). `issuekit framework-fix submit` refuses before it commits (`ui/server/cli/issuekit-framework.js:438`). `issuekit push-check` still reads and prints the push for the owner to run (`ui/server/cli/issuekit-push.js:565`).
- A base repo (the repo this code repo takes updates from) is recorded per code repo in `.xenomoon/settings.json` as `baseRepo`, only by the owner's click on the `base-repo` ask; it names a code repo, never the issues repo. The update is taken by `issuekit branch update <N> --upstream` and kept by `issuekit commit <N>` as one merge commit (`Base-commit: <sha>`). Issue numbers in the base repo's commits are never read as this project's, whatever the issues repo is (`ui/server/cli/base-repo.js`).
- With `noAgentPush`, the flow does not enter Publish: the issue stays in "Ready, not published" (`ui/server/features/tasks/flow-task.js:367`). See `plugin/docs/flow/publish.md`.

Issues repo (`ui/lib/github-context.js`):

- With `issuesRepo`, issue reads and writes go to that repo: the epic and design tools, questions to the owner and the pulse checks.
- The commit subject names the issue in the form `(issue 56)`, not `(#56)`, when `issuesRepo` differs from the code repo or the code repo is unknown (`issueRefForm`, `:78`). `issuekit commit` writes that form, also in the split `test:` and `docs:` subjects, and the commit gate reads the issue in the issues repo (`plugin/hooks/commit-gate.sh`, `gateIssueRef`).
- `--repo X` in a two-repo project: a verb outside `commit`, `pr`, `branch`, `push-check`, `promote`, `deploy-check`, `cleanup` and `worktree` takes X as the issues repo only. One of those code verbs accepts only X equal to the code repo, and any other X is refused before it runs (`flagRepos`, `ui/server/cli/issuekit-lib.js:360`, `CODE_VERBS` at `:344`).

## Issue references

A commit subject, a pull-request title and the pull-request body name the issue in one of two forms:

- `(#56)` in every project without `issuesRepo`, or when it is the code repo. Example: `fix: retry on timeout (#56)`.
- `(issue 56)` when `issuesRepo` is another repo, such as `acme-co/acme-issues`. Example: `fix: retry on timeout (issue 56)`. A pull request ends its title with it and its body starts `Refs (issue 56)`.

The forms that count as citing an issue, read by one reader (`issueRefsIn`, `ui/lib/github-context.js`) in every check — push, pull-request title, landing on main, Publish, the outside landing and its git log search:

- `(#56)`, `(#56, slice 2)`: the list in the parentheses is split at commas, and each part that is exactly `#56` cites; other parts are skipped.
- `(#147, #76)` cites both 147 and 76. `issuekit commit 147` refuses it: the subject cites another issue.
- The same in the second form: `(issue 56)`, `(issue 56, slice 2)`, `(issue 147, issue 76)`.
- Not a citation: `(PR #9)`, `(see #56)`, `( #56)`, a `#56` outside parentheses. `#23` never reads as `#234`.

`issuekit commit` adds `(#56)` (or `(issue 56)`) to the subject only when the subject does not already cite 56, so `fix: x (#56, slice 1)` is committed as it is.

GitHub does not link `(issue 56)`, on purpose: `#56` would link to issue 56 of the code repo, a different issue. In the second form `issuekit commit` refuses a `(#N)` subject, and the commit hook does not read it as the issue; both say why. `issuekit new`, `show`, `attempt` and `resolve` act in the issues repo; branch, pull-request and CI verbs act in the code repo.

## Change the user or turn it off

The token is taken at server start. When `user` changes, or the block is removed, while the project server runs, GitHub actions are refused with "restart the project server" until it is restarted: the tools and `issuekit` (`assertIdentityCurrent`, `ui/server/core/gh-token.js:171`) and the hook for a commit, a push or a `gh` call (`staleIdentityWhy`, `ui/lib/git-identity.js:513`). The same hook refuses them when a block was added after the server started. The restart drops the token (`clearOurIdentity`, `ui/server/core/gh-token.js:94`).

## Limits

The checks read the command line. They guard against mistakes; they are not a sandbox. What still gets through:

- A script file, a binary, a Makefile or a package script that pushes or commits.
- A hook, filter or credential helper already set in the repo's git config. Only `http.*.extraheader` is checked there.
- A hand edit of `.git/config`.
- A command name built by shell tricks.
- A git alias that runs a shell command, started through `env` with options (for example `env -i GIT_AUTHOR_EMAIL=… git <alias>`): the email set there is not read.
- In a two-repo project, a full URL to an issue of the code repo in the commit message.
- `gh issue comment` or `gh issue close` on a pull-request number, because the issues API addresses pull requests too.

`plugin/hooks/rtk-rewrite.sh` only starts `rtk hook claude` when `rtk` is installed. What `rtk` rewrites is not in this repo; the file adds no commit or push of its own.

## Prerequisites

- The user is logged in to `gh` on the machine (`gh auth login`). Otherwise the server does not start and says so.
- The code repo's remote is an HTTPS address on github.com. An SSH remote makes every push be denied.

## After the owner's push

With `noAgentPush`, the owner pushes by hand and the issue stays in "Ready, not published". It moves to Proof by itself when a commit that cites the issue is on main (checked at start and every 5 minutes), then Proof runs at that commit and Done closes the issue. It can also go back to Fix, one fix round (`plugin/docs/flow/README.md`, "Work built outside the hub").
