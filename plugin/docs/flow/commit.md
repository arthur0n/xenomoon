# Commit

Agent: the orchestrator. The commit hook decides. Job: record the change. It never publishes. Stop `no commit`: the issue does not enter Commit; it waits in Ready, not committed until the owner's word (`ui/server/features/tasks/flow-task.js:357`), and `issuekit commit` and the hook refuse (`ui/server/cli/issuekit-commit.howfar.js:29`, `plugin/hooks/commit-gate.sh:175`).

## Do

- `[check]` `git status --porcelain` before staging. A file that is not part of this change means stop, not stage.
- `[code]` The content is the one that got the pass. The hook compares the fingerprint of the working tree with the `qa-content:` and `review-content:` marks. Different → the hook denies the commit, cancels the pass and moves the issue to Fix, with no fix round counted; an issue already at Fix stays there and only the refused content is recorded. The repair is followed by a new QA and review pass on the new content. An issue in a waiting state, or with no flow task, is not moved; the refusal says where it is. Equal but something is not staged, or a file under `.xenomoon/` is staged → the hook asks the human.
- `[check]` Stage everything first, then give the commit in a command of its own. The hook compares when the command is given, not at the end of the commit; what a project's own pre-commit hooks change is not compared.
- `[code]` Commit with `issuekit commit <N> -m "<type>: <summary> (#N)"`. It asks the hook, commits and sets the labels in one call. In a project whose issues live in another repo the reference is `(issue N)`: `plugin/docs/process/project-github.md`.
- `[code]` A base repo update in progress (`issuekit branch update <N> --upstream`) is committed by `issuekit commit <N>` as ONE merge commit with two parents, even when no file changed, after the usual gates (QA, review, How far). Its message ends with the line `Base-commit: <sha>`. Any other merge in progress is refused. Never commit it by hand (`ui/server/cli/base-repo.js`, `ui/server/cli/issuekit-plumb.branch-update.upstream.js`).
- `[code]` `issuekit commit` adds the issue reference to the subject if it is missing, and gives the hook the issue number itself. The message may have quotes or `;`.
- `[code]` The commit rule, in every project and in an issue worktree: one subject line, a blank line, at most two body lines, no Co-Authored-By line. `issuekit commit` and `issuekit framework-fix submit` refuse any other message with the reason, before the hook is asked; nothing is staged or committed.
- `[code]` The subject (the first line) carries the issue reference, never `Closes #N`. A reference in the body does not count. One `issuekit commit` per command.
- `[code]` A typed `git commit`, in any shape (also inside `sh -c`, `eval` or `$(...)`), is refused: "Typed git commit is refused: use `issuekit commit <N> ...`". Only `issuekit commit` commits.
- `[code]` `issuekit commit` asks the hook once, then makes up to three commits: code (your subject), tests (`test: <summary> <ref>`), docs or chore (`docs:` or `chore:` `<summary> <ref>`), `<ref>` being the project's reference. Tests are `*.test.*` and files under `tests/` or `__tests__/`. Docs or chore are `*.md`, files under `docs/`, and every file that is neither code nor tests. A kind with no files is skipped. Labels are set once, at the end. If one commit fails, the message names the kinds left. The split is a guideline; nothing checks the content of each commit. A repo with its own pre-commit hook gets one commit with your message.
- `[code]` In a project with a `github` block, the identity hook denies a commit whose author or committer email is not the project's `commitEmail`. Set the email it names, then commit again: `plugin/docs/process/project-github.md`.
- `[judgment]` Do not judge the hook's answer in advance by reading labels. Ask the tool.
- `[judgment]` A refusal ends one of two ways: go to the step it names, or stop for the owner. Never rephrase the command, never drop the issue reference.
- `[judgment]` Never commit while a builder works on the same tree.
- `[judgment]` Report the sha, the subject and the labels. Say it loudly when a label did not land.

Nothing new since the last commit: no new commit; the issue goes on as the Next rule says (Publish, or Ready when the stop is `commit` or lower).

## Stop

None. Under stop `commit` the issue waits in Ready, not published after Commit, for the owner's word (`ui/server/features/tasks/flow-task.js:358`). When the commit hook asks, the owner answers the hook; that is not a stop of the flow.

## Next

Publish, unless the stop is `commit` or lower: then the issue waits in Ready, not published (stop `commit`) or never entered Commit (stop `no commit`).
