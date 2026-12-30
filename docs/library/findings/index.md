# findings — index

One line per record, sorted by filename: `- [<title>](<slug>.md) — <description>`

- [agent-text-matches-agent-tools](agent-text-matches-agent-tools.md) — Agent and skill texts told an agent to load a skill with no Skill tool, and four label steps named no command, so agents guessed raw gh and were refused. _(draft)_
- [audit-suite-reads-the-whole-hub](audit-suite-reads-the-whole-hub.md) — The audit commands read one project and one framework file at a time, so nothing measured the whole text a session receives or harvested all hub projects. _(draft)_
- [commit-push-cli](commit-push-cli.md) — Did not move the metric: issuekit push-check gates a push in one call (landed 2026-09-02), but dispatches did not shrink. _(draft)_
- [external-tools-ask-nothing](external-tools-ask-nothing.md) — An external tool (Codex, Hermes) is switched on by the owner at setup and a call asks nothing. A paid command of the project is separate: it raises an approval card. _(draft)_
- [flow-docs-hold-orders-not-tool-internals](flow-docs-hold-orders-not-tool-internals.md) — The flow README, publish.md and design.md described what the tools and the hub do by themselves, and three texts disagreed with the code about where a flow starts, when publish is called again and when the develop to main pull request is reviewed. _(draft)_
- [godot-docs-memoize](godot-docs-memoize.md) — Retired: the godot docs memoize fix (filed 2026-07-08) was never kept; its marker never fires in this fork. _(draft)_
- [graphify-first](graphify-first.md) — Did not move the metric: a hint to use graphify before the first Grep (landed 2026-08-13); retire or re-scope. _(draft)_
- [issue-digest](issue-digest.md) — issuekit show --digest gives a stage one capped view of an issue thread (landed 2026-09-02). _(draft)_
- [issuekit-by-name-for-every-agent](issuekit-by-name-for-every-agent.md) — A sub-agent had no way to run issuekit by name, so most dispatch briefs pasted its path, and briefs restated rules the agent already has. _(draft)_
- [more-work-asked-while-issue-can-start](more-work-asked-while-issue-can-start.md) — The more-work line came while an issue of the parallel list could still start; now it is held back until none can. _(draft)_
- [more-work-helper-uses-question](more-work-helper-uses-question.md) — A helper agent's call of the tasks tool also got the more-work line and used up the question of the day; now only the main agent's call gets it. _(draft)_
- [one-commit-with-own-hook-and-harmless-leftover-is-removed](one-commit-with-own-hook-and-harmless-leftover-is-removed.md) — The commit tool split one piece of work into code, tests and docs commits, which a project's own pre-commit hook refused; a cleanup that failed with no merge base after a real merge blocked Publish and held back the next issue. _(draft)_
- [one-home-for-orchestrator-rules](one-home-for-orchestrator-rules.md) — The spine and the domain orchestrators repeated rules that the flow docs already hold, and carried text no session used. _(draft)_
- [pr-plumb-cli](pr-plumb-cli.md) — Merge, retarget, promote and prune run as one issuekit command in the main loop, not as agent dispatches (landed 2026-08-13). _(draft)_
- [publish-deletes-its-own-branch-close-waits-for-proof](publish-deletes-its-own-branch-close-waits-for-proof.md) — A branch pushed without a pull request stayed on origin and blocked Publish, and an issue could be closed by hand before its Proof; sessions were told to do both by hand and a hook refused them. _(draft)_
- [read-dedup](read-dedup.md) — A PreToolUse hook denies a repeated Read of the same file inside a 20-call window (landed 2026-07-24). _(deprecated)_
- [read-dedup-removed](read-dedup-removed.md) — The read-dedup hook was removed (#248): it keyed on session_id, which sub-agents share, so most of its refusals were wrong. _(draft)_
- [rm-guard-reads-plain-path-words](rm-guard-reads-plain-path-words.md) — The forced-delete guard refused rm -r on a path whose name holds -f and refused searches for the text; the turn-end check read a report line no text asks for; the override log counted task notifications. _(draft)_
- [session-cost-is-the-rise-of-the-counter](session-cost-is-the-rise-of-the-counter.md) — The page, the usage route and the token history added a running cost total on every turn and counted only the main session's tokens; the token audit read one project. _(draft)_
- [uat-runner-holds-no-web-block](uat-runner-holds-no-web-block.md) — The core uat-runner agent carried the web browser-profile block that the web pack's skill already holds, and had no case for a project with no app to run. _(draft)_
