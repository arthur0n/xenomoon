# decisions — index

- [Claude security review before every push of code](255-claude-security-review-before-every-push-of-code.md) — Every code change gets Claude's security review before the push; Codex Security is an extra, by hand, after the owner's yes.
- [Weekly code review sends numbers only](255-weekly-code-review-sends-numbers-only.md) — The message of the weekly code review holds only the number and the worst severity of new holes; every text stays in the private report on the Mac.
- [The weekly Claude review only reads files](258-the-weekly-claude-review-only-reads-files.md) — The weekly Claude review only reads the files of the repo: no shell, no web, no GitHub token.
- [Claude reviewer has no shell](272-claude-reviewer-has-no-shell.md) — The Claude reviewer gets no Bash: Read, Grep, Glob and a read-only git tool with allowed subcommands only, on the owner's plan with no API key, so it reads the same prompts Codex gets.
- [Claude reviewer model](272-claude-reviewer-model.md) — The Claude reviewer runs Fable and repeats once with Opus only when Fable hits its usage limit (any way the SDK reports it), inside one time limit for both; every receipt names the model that reviewed.
- [One switch point for reviews](272-one-switch-point-for-reviews.md) — Every review the flow needs goes through ui/server/mcp-tools/reviewer.js: Codex when it is on, the Claude reviewer only when Codex is switched off, never as a quiet switch after a failed Codex run.
