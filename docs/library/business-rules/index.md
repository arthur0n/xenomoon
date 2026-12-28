# business-rules — index

One line per record, sorted by filename: `- [<title>](<slug>.md) — <description>`

- [A merge never deletes a permanent branch](a-merge-never-deletes-a-permanent-branch.md) — A merge deletes only work branches, never develop or main. _(draft)_
- [An approved Design is the permission for the package change it names](approved-design-permits-named-package-change.md) — A package change (add, remove, new version) that the approved Design names with the same name, exact version and kind is done by the developer at Build alone; anything that does not match gives the owner a yes / no question at the install, with the command and the Design line.
- [The develop → main pull request is reviewed before its merge](develop-to-main-pull-request-is-reviewed.md) — The develop → main pull request gets its own Codex review, and its merge waits for a pass. _(draft)_
- [Serious findings on the develop → main pull request go to the owner](develop-to-main-serious-findings-go-to-the-owner.md) — Serious findings (P0 or P1) on the develop → main pull request stop at once and go to the owner's card: merge as it is, or not. _(draft)_
- [The fix count limits Codex loops per step, never bug fixes](fix-count-limits-codex-loops-only.md) — The fix count only stops endless Codex loops, per Codex step (3 on Design review, 3 on code review, 3 on PR review); it never limits bug fixes. _(draft)_
- [A lost Hermes login is a broken tool, shown with the exact login command](lost-hermes-login-is-a-broken-tool.md) — When the Hermes login is gone, the hub says so and gives the right login command; the check says 'logged out' with it, and the Hive treats a run failed for a lost login as a broken tool: it stops, no Hermes retry, no quiet switch to another researcher.
- [The owner's order removes issues from the board, with one Yes for all](owner-order-removes-open-issue-from-board.md) — When the owner asks to remove issues from the board, the hive removes them after one Yes on one card that names them all. Any step is allowed, the issues stay open on GitHub, and without that Yes nothing is removed. _(draft)_
- [A technical refusal is never the owner's decision](technical-refusal-never-owner-decision.md) — A technical refusal that the framework can resolve never waits for the owner's word; the owner is asked only for real decisions.
