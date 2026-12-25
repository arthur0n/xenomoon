## Claude reviewer · Codex is off

Codex is switched off in this project, so the review tool `mcp__ui__codex` runs the **Claude
reviewer** in its place: a fresh, read-only Claude run (Fable; Opus once when Fable has no credits)
on the same prompt, attack list and `[P0]..[P3]` ladder Codex gets. It reads the repo and git; it
never edits, runs or commits anything.

- Call `mcp__ui__codex` exactly as the flow says, with the same inputs: the attack on the design
  (`kind:"adversarial-review"` with `issue`), the Review and the re-check after a fix
  (`kind:"audit"`), and the pull request review (`kind:"pr-review"`). The receipt has the same
  shape and names the model on its `reviewer:` line.
- A Claude review is a full review: it counts for every gate exactly like a Codex review. Never
  skip a review gate because Codex is off, and never replace the tool with your own review or a
  sub-agent's.
- `kind:"review"` and a plain `kind:"adversarial-review"` (no `issue`) stay Codex-only: they answer
  that Codex is off. No step of the flow uses them.
- A Claude run that fails is a failure to report with its reason, like a broken Codex run: no
  verdict is mapped from it.
