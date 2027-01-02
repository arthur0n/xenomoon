# Security review

Which security tool is used, where and when. Claude is required. Codex Security is an extra.

## Claude Code `/security-review`: required

It runs on the owner's Claude plan. No API key is used. The code it reads goes to Anthropic, as in every Claude session.

### Each change, before the push

- `[code]` Every commit that carries code is reviewed before it is pushed: `issuekit security-review <branch>`. It reviews exactly the branch's commit (HEAD when no branch is named) against its target: the open pull request's base, else the branch the way of working lands on.
- `[code]` The check asks one question: was this exact commit reviewed, with no open high finding? Every push asks it: the `pre-push` hook, `issuekit push-check` and the push gate of an agent in a terminal. If the answer is no, the push is refused and the text names the command.
- `[code]` The result is a private file, `<git folder>/xenomoon-security/<commit id>.json`. It stays on the owner's Mac, is readable by the owner only, and is never in git. Only a review that finished writes it. It names the target branch, the target commit and the merge base it was made against. The command returns a saved result only when all three match the current ones; otherwise it reviews again.
  It also carries the version of the review rules. Only a result of the current version is reused or lets a push pass. An older result is reviewed again once; an open high in it still refuses the push.
- `[code]` Above 50 parts the owner is asked first. The parts are counted before the first Claude run; reused parts are not counted. Up to 50 the review runs without asking.
  Above 50 the command starts no Claude, saves nothing and stops; nothing may be pushed. In Publish the owner's card asks: "Review all N parts" (up: the push can go on; down: hours, and plan use) or "Do not review now" (up: nothing used; down: nothing is pushed, the issue goes to Ready, not published). The answer holds for that commit only, and only while the issue stays at Publish.
  In a terminal the command names `issuekit security-review <branch> --owner-yes <full commit>`. The yes holds for that commit only; another or a short commit is refused. The tool cannot check who typed it: only the owner's yes counts.
- `[code]` A diff over 20000 characters is cut in parts of at most 20000 characters (by file, then hunk, then lines). Each part runs on its own, one after the other: `/security-review` sees only that part, and the part is also inside its prompt. The output says how many parts ("reviewed in 7 parts"). A part that was read from a saved file must be read to its last line, or the part did not finish.
- `[code]` Long lines: the size is measured in the review's own copy, with 3 context lines and no context between hunks, whatever the repo or the global git settings say. A part over 20000 characters only because of its context lines (long unchanged lines around a small change) is shown with fewer context lines, down to none; `/security-review` sees the same. A changed line that does not fit in one piece of 15000 characters is shown cut in pieces, each piece on a line of its own, in parts of at most 20000 characters; the prompt says so, and says where the whole line is: an added line in the work folder, a removed line in the merge base commit. The step that turns the pieces back into the line (or the line into its pieces, for a removed line) is never reviewed: code checks it changes only that line, never a file mode or a path. A mode change is always in a reviewed part.
- `[code]` Two limits: a file with a `working-tree-encoding` (UTF-16, say) and a changed line over 15000 characters, and a diff over 256 MiB. The review stops on them and the push is refused.
- `[code]` Code, not the model, checks that the finished parts rebuild the commit: from the merge base, it applies what each finished part showed, in order, with the code-checked steps of long lines, and the result must be exactly the reviewed commit. Lines are never matched by text: git pairs equal lines differently in each part. If a part did not finish, or a line or file is in no part, the review did not finish and nothing is pushed. Binary files, renamed files and big new files are covered.
- `[code]` Whether a file is binary is decided once, from the whole diff, by its content. The change's own `.gitattributes` never decides it. A part that shows a text file only as binary stops the review.
  The review needs git 2.43 or newer for this; an older git stops it.
  A small change: the measured diff and Claude's own `git diff origin/HEAD...` run with the environment Claude gets, and must be exactly equal; otherwise the review stops.
- `[code]` A part that did not change is not reviewed again. Each finished part is saved in the private folder, `<git folder>/xenomoon-security/parts/`, by its key: the review rules version and its text without line numbers and index lines. A binary file keeps its full blob ids in the key.
  A part that shows a long line in pieces is never saved or reused.
  A later review of any commit reuses a part with the same key. The next review first makes the same groups of changes again, then packs the rest around them. A reused finding's line moves with its code. A reused high stays open: a reason is never carried to another commit.
  The saved parts have no end date. A saved part that cannot be read is reviewed again.
- `[code]` The review reads only our own commits. When the range holds an update merge from the base repo, that merge, its hand-solved lines and the base commits it brings are not reviewed here: they get their own process.
  Our commits are reviewed in runs: each line of our commits from its parent to its last commit, and each merge of ours from git's own merge of its parents, so the lines we solved by hand are in. A commit of ours in no run stops the review.
  A hole made before an update merge and fixed after it is in two runs: the first still shows it. The pusher gives that finding its reason, again for each new commit.
- `[code]` A run that did not finish runs once more, by code. A finished run never runs again. When both runs fail, the review stops: the message names the part, the reason, and the private file `<git folder>/xenomoon-security/<commit id>.failed-<part>.log` that keeps the output and error output of both runs. Claude's own text never goes into the message: it may quote a finding.
- `[code]` A high finding is fixed, or it gets one reason: `issuekit security-review <branch> --finding <id> --reason "<why>"`.
  - A false alarm: the pusher writes the reason, never the author of the change.
  - A real finding: it goes out only with the owner's yes, and that yes is the reason.
- `[code]` Medium and low findings are shown. They do not stop the push.
- `[code]` A changed commit has a new id, so it needs a new review. A reason written for the old commit does not count for it.
- `[code]` When Claude cannot finish (a usage limit, offline), no result is saved and nothing is pushed. Run the command again later.
- `[code]` The output of the command names the counts, the worst severity and the private file. It never prints the title, file or line of a finding.
- `[code]` No review is needed for a push that sends nothing, for a change of only text, styles, images or tests (Markdown agent prompts are text), or for a push that sends only an update from the base repo (the update merge and the base commits it brings). Our own commits sent beside it are judged as usual, and a merge of ours counts with what it changed against each parent. A file of any other kind counts as code, `.svg` too. When the change against the target is empty (a change and its full revert), the command saves a finished review with no findings and does not start Claude.
- `[code]` In a project session, Publish runs the review itself before the push, in the background (the publish call answers STARTED), with no time limit; the running list shows "part N of M", M the parts still to review. One review per commit: a second one of the same commit, from a terminal or from Publish, is refused while the first runs (a lock with its pid and start time), then the saved result is used. A refusal is the block `security-review`. It is retryable and does not go to Fix by itself: the pusher judges the finding. A real hole moves the issue to Fix; a false alarm gets its reason, then Publish is called again.
- `[judgment]` Emergency: the owner pushes in their own terminal. In the framework, `git push --no-verify` skips the `pre-push` hook, which also skips its three other push checks.

### Each week, for the framework's own code

- `[code]` The hub's weekly Mac check reviews the framework's code once a week, on a fresh copy of its `main`, which is deleted after.
- `[code]` A new report keeps the one before it as a dated copy in the same private folder.
- `[code]` The findings stay in the private report on the Mac. The message to the owner holds only the number of new holes and the worst severity.
- `[code]` The weekly review runs in parts, one Claude run per area of the code. Together they ask for about 80 code files.
- `[code]` A finished part always keeps its holes, however few files it opened. A failed part does not discard the others.
- `[code]` The report says which parts finished and how many files each opened. The message adds how many parts finished.
- `[code]` A known hole that comes back with another severity is not new.
- `[judgment]` The weekly review opens a part of the code, not all of it.

## Codex Security: an extra

- `[judgment]` Codex Security is run by hand, only after the owner's yes.
- `[judgment]` It never reads client code.

## The other tools: not now

- `[judgment]` Claude `security-guidance` plugin: it spends an extra review on almost every turn and blocks nothing.
- `[judgment]` GitHub Action behind `/security-review`: it needs an API key and pull requests.
- `[judgment]` Hosted Claude Security: it is for the Enterprise plan only.
- `[judgment]` Claude Security plugin (`claude-security`): a scan runs in a session, with a person, so it cannot run in the weekly check; it also overlaps with Codex Security.
- `[judgment]` OpenAI's cloud scan: it bills every scan, and its plan list is unclear.

## A hole is never written in a public place

- `[judgment]` The repo is public. A hole is never written in an issue, a pull request, a commit message or a public repo: not its title, file, line or path. It stays in the private file or the private report, and a public text holds at most a number and a severity.
