---
description: Token audit of every project of the hub — one script measures the newest finished sessions, one sonnet gatherer per project judges the ten biggest items, and what repeats is filed as open findings with its measure. Never auto-applies; the human applies via /token-audit-fix. Manual, human-run. Forge-local (not shipped).
argument-hint: "[<path to the install's .xenomoon.json>] [N sessions per project]"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, Agent, mcp__ui__ask
model: opus
---

# Token audit — where the tokens of the hub's sessions go

`/harvest-sessions` reads the logs for quality; this command reads them for cost. The numbers come from
`ui/server/cli/session-cost.js`; a model only judges the big items. `/token-audit-fix <id>` applies what
the human picks.

## Where the data lives

- **Projects:** the `projects` map of the hub install's `.xenomoon.json`. The file also holds keys: the
  script reads only each project's folder and domain, and nothing else opens it.
- **Labels and coverage:** `.claude/framework-audits/harvest.local.json` (git-ignored, shared with
  `/harvest-sessions`): `{"project-A": {"dir": "…", "domain": "…", "sessions": […], "costSessions": ["<tag>"]}}`.
  `costSessions` is this command's list; `sessions` belongs to the harvest. The old `covered[]` in
  `.claude/token-audits/history.json` is frozen: no command reads it or adds to it.
- **Numbers of each run:** `.claude/token-audits/history.json`, written by
  `node ui/server/cli/token-history.js`.
- **Open findings:** `node ui/server/cli/issuekit.js finding list 202`. **Fixed findings:**
  `git grep -il token -- docs/library/findings` (the record search reads titles and descriptions, not the text).

## Steps

1. **Know what is known.** Run the two finding commands above, and
   `node ui/server/cli/token-history.js pending` for the fixes that wait for their number.
2. **List the projects.** The install file is the path in `$ARGUMENTS`, else `.xenomoon.json` of this
   checkout when it has a `projects` map, else ask the owner for the path. The script refuses a project
   without a label and says which place it has in the file; give it the next free letter in
   `harvest.local.json`. From here on use labels only.
3. **Measure.** `$S` is the session scratch folder, `$INSTALL` the install file, `N` the number in
   `$ARGUMENTS`, else 2:

   ```bash
   N=2
   LABELS=.claude/framework-audits/harvest.local.json
   node ui/server/cli/session-cost.js --install "$INSTALL" --labels "$LABELS" --sessions "$N" --skip-listed costSessions --detail --json > "$S/cost.json"
   ```

   It takes the newest sessions that are finished (not written for 24 hours), hold real work (a result
   and a line from the owner) and are not in `costSessions`. Without `--detail --json` it prints the
   merged tables. When no project has a session left, say so and stop.

4. **Give each project its ten biggest.** For each label with a session, get its tags from
   `jq -r '.sessions[] | [.label, .tag] | @tsv' "$S/cost.json"` and measure that project alone:
   `node ui/server/cli/session-cost.js --labels "$LABELS" --detail --logs <its log files> > "$S/<label>.txt"`.
   A log file is `<dir>/.xenomoon/logs/session-<tag>.ndjson`.
5. **Dispatch one gatherer per project**, `model: "sonnet"`, at most 3 at a time. The brief names the
   label, the text file of step 4, the log files, the open findings, and this contract word for word:

   > The file holds the numbers; do not count again. Take its top 10 turns, dispatches and tool results.
   > For each, read the log around that time and answer: what was it for, was it needed, what would
   > replace it (a script, a tool, a hook, a shorter text, a smaller result, nothing).
   > Read a log only through `jq` with a `select` on the time; it can be over 100 MB. Never print a
   > config file that holds keys. Write nothing in any repo. No project, client or person's name in the
   > handoff: use the label.
   > Return at most 15 lines, one per kind of spend, items of the same kind together:
   > `<category> | <count> | <share %> | <session tag, time> | <what it bought> | <replacement or "needs judgment">`.
   > The share is the file's number, or the sum of its numbers. An item that was needed says so.

6. **Verify.** In each handoff open the log at the cited time for 2 items that name a replacement. When
   one does not hold, check every item of that handoff before it is used.
7. **Merge.** One row per category with the number of projects, and its share from the merged tables of
   step 3. Ask of each replacement whether it makes the text that enters the context smaller or keeps it
   out: fewer calls with the same text save time, not tokens.
8. **File** a row that is seen in 2 or more projects and is at least 2% of the tokens or 10% of the
   cache writes, or that is 5% or more in one project. Below that it is in the report only, as is a row
   that needs judgment or is already open or fixed. One line each, with the script's number:
   `node ui/server/cli/issuekit.js finding add 202 --id <id> --verdict fix-now|later --line "<fix, what it replaces, the measured share; ≤200 chars, no project name>"`
   A finding about a sub-agent's start context or the size of a text is filed once, as `D13-<slug>`, with
   the share of the script's "read again" column as evidence.
9. **Record.** Per project, with the folder from `harvest.local.json`:
   `node ui/server/cli/token-history.js append --project <dir> --sessions <tag,tag> --offender "<category, share>" --note "<one line>"`.
   Add `--opp <id>:<estimated tokens>` for each filed finding, on the project where its share is
   largest: `/token-audit-fix` lands its result on that id. Then add the tags to `costSessions`, also
   those that gave nothing.
10. **Confirm the pending fixes.** For each id of `pending`, compare the rate it changed:
    `--compare <the run kept before the fix>` with sessions after it. Not marked "within noise" or
    "spread unknown": `node ui/server/cli/token-history.js land --opp <id> --moved true|false --delta-tok <n>`.
    Marked: it stays pending, and the report says so.
11. **Report.** Sessions and projects read; cost and tokens; the three largest rows of the merged tables;
    per finding its id, share and fix; what was below the threshold or dropped. End with the ids you
    recommend for `/token-audit-fix`, and one line on what would make this command better.

A defect that is not about tokens goes the way of `plugin/docs/process/updates-routing.md`.
