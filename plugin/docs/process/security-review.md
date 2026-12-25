# Security review

Which security tool is used, where and when. Claude is required. Codex Security is an extra.

## Claude Code `/security-review`: required

It runs on the owner's Claude plan. No API key is used. The code it reads goes to Anthropic, as in every Claude session.

### Each change, before the push

- `[code]` Every commit that carries code is reviewed before it is pushed: `issuekit security-review <branch>`. It reviews exactly the branch's commit (HEAD when no branch is named) against its target: the open pull request's base, else the branch the way of working lands on.
- `[code]` The check asks one question: was this exact commit reviewed, with no open high finding? Every push asks it: the `pre-push` hook, `issuekit push-check` and the push gate of an agent in a terminal. If the answer is no, the push is refused and the text names the command.
- `[code]` The result is a private file, `<git folder>/xenomoon-security/<commit id>.json`. It stays on the owner's Mac, is readable by the owner only, and is never in git. Only a review that finished writes it.
- `[code]` A high finding is fixed, or it gets one reason: `issuekit security-review <branch> --finding <id> --reason "<why>"`.
  - A false alarm: the pusher writes the reason, never the author of the change.
  - A real finding: it goes out only with the owner's yes, and that yes is the reason.
- `[code]` Medium and low findings are shown. They do not stop the push.
- `[code]` A changed commit has a new id, so it needs a new review. A reason written for the old commit does not count for it.
- `[code]` When Claude cannot finish (a usage limit, offline, a change too big), nothing is saved and nothing is pushed. Run the command again later, or make the change smaller.
- `[code]` The output of the command names the counts, the worst severity and the private file. It never prints the title, file or line of a finding.
- `[code]` No review is needed for a push that sends nothing, for a change of only text, styles, images or tests (Markdown agent prompts are text), or for a push that sends only an update from the base repo (the update merge and the base commits it brings). Our own commits sent beside it are judged as usual, and a merge of ours counts with what it changed against each parent. A file of any other kind counts as code, `.svg` too. When the change against the target is empty (a change and its full revert), the command saves a finished review with no findings and does not start Claude.
- `[code]` In a project session, Publish runs the review itself before the push, with 15 minutes at most. A refusal is the block `security-review`. It is retryable and does not go to Fix by itself: the pusher judges the finding. A real hole moves the issue to Fix; a false alarm gets its reason, then Publish is called again.
- `[judgment]` Emergency: the owner pushes in their own terminal. In the framework, `git push --no-verify` skips the `pre-push` hook, which also skips its three other push checks.

### Each week, for the framework's own code

- `[code]` The hub's weekly Mac check reviews the framework's code once a week, on a fresh copy of its `main`, which is deleted after.
- `[code]` The findings stay in the private report on the Mac. The message to the owner holds only the number of new holes and the worst severity.
- `[judgment]` The weekly review opens a part of the code, not all of it. The report says how many files it opened.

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
