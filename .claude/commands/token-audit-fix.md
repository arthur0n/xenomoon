---
description: Apply one token finding by id — measure before with session-cost.js, apply the fix, validate, measure sessions after it with the same command, and record the difference (or moved:false) in the token history. Closes the token loop. Manual, human-run. Forge-local (not shipped).
argument-hint: "<finding-id>"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, Agent, Skill, mcp__ui__ask
model: opus
---

# Apply a token fix — the same measure before and after

`/token-audit` measures and files; this command applies the one finding you name and proves it with a
number. The number comes from `ui/server/cli/session-cost.js`, run twice.

## Where the data lives

- **The finding:** its line in `node ui/server/cli/issuekit.js finding list 202`, and its entry in
  `records[].opportunities[]` of `.claude/token-audits/history.json` (written only by
  `node ui/server/cli/token-history.js`).
- **Projects and labels:** the hub install's `.xenomoon.json` (it holds keys: only the script opens it)
  and `.claude/framework-audits/harvest.local.json`.
- **The kept measures:** `.claude/token-audits/<id>.before.local.json`, git-ignored.
- **The fix record:** a `findings` record in `docs/library/findings/`.

## Steps

1. **Resolve the id.** No line and no entry with that id, or an entry with `moved` true or false: say so
   and stop. An entry with `moved: "pending"` is applied already: go to step 6.
2. **State the plan.** The id, the change, the files it touches, and the one rate of `--compare` that has
   to move (for example `start tokens, <agent>` or `carry of big results per call`). For a change that
   deletes something or reaches every session, ask with `mcp__ui__ask` when it is there.
3. **Before.** `$INSTALL` is the install file; ask the owner for the path when this checkout's
   `.xenomoon.json` has no `projects` map.

   ```bash
   LABELS=.claude/framework-audits/harvest.local.json
   node ui/server/cli/session-cost.js --install "$INSTALL" --labels "$LABELS" --sessions 2 --json > ".claude/token-audits/<id>.before.local.json"
   ```

4. **Apply.** The smallest change that does what the finding says: a script, a tool's reply, a hook, or a
   shorter text. When the fix makes a refusal or a stub, let it log a marker (`policy:"<name>"`), so its
   uses can be counted.
5. **Validate.** `npm run validate` exits 0, and a changed script or hook is run once. A red gate is
   fixed or the change is reverted.
6. **After.** The same command on sessions that began after the fix was installed, beside the first run:

   ```bash
   node ui/server/cli/session-cost.js --install "$INSTALL" --labels "$LABELS" --sessions 2 --since <date of the install> --compare ".claude/token-audits/<id>.before.local.json"
   ```

   No finished session since then: land it as pending; `/token-audit` runs this step again later.
   It prints rates only, each with the spread between the sessions of the first run: a change marked
   "within noise" or "spread unknown" is not clear, so it stays pending.

7. **Record the result**, one of:
   - it moved: `node ui/server/cli/token-history.js land --opp <id> --moved true --delta-tok <n> --result "<rate: before → after>"`
     (`<n>` is the change of the rate times the calls, dispatches or issues of the sessions after);
   - it did not: the same with `--moved false`, and propose to revert or rethink;
   - not known yet: `--moved pending --result "applied <what>; watch <rate>"`.
8. **Write the fix record, then close the line.**
   `node ui/server/cli/library-records.js new findings <slug> --project . --audience client --description "…" --why "…" --held-by "<structure | check: <name> | text: <reason>>"`,
   then `node ui/server/cli/issuekit.js finding done 202 --id <id> --record findings/<slug>`, which
   refuses until the record exists with `held-by`.
9. **Report.** The id, what was applied, the files, the rate before and after (or pending), the result of
   validate, the record, and one line on what would make this command better.

A saving is reported only with its two numbers. A framework defect found on the way is a finding line of
its own, not a part of this fix.
