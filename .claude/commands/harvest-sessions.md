---
description: Harvest finished session logs of every project of the hub for recurring framework friction — one sonnet gatherer per project, a fixed handoff, merged and verified here, filed as open findings on the index issue. Never auto-applies; the human applies via /framework-audit-fix. Manual, human-run. Forge-local (not shipped).
argument-hint: "[<path to the install's .xenomoon.json>] [N sessions per project]"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, Agent, mcp__ui__ask
model: opus
---

# Harvest sessions — past session logs of all projects into framework findings

`/framework-audit` reads the texts, `/framework-feedback` reads this conversation, `/token-audit`
reads the logs for cost. This command reads the logs of every project for **quality**: what repeats,
conflicts, drifts or is never used across real sessions. It reports and files finding lines;
`/framework-audit-fix <ids>` applies the ones the human picks. The session that runs it reads no raw
log: one gatherer per project does.

## Where the data lives

- **Projects:** the `projects` map of the hub install's `.xenomoon.json`. The file also holds keys:
  never print it or read it whole. Take two fields:
  `jq -r '.projects | to_entries[] | [.value.dir, .value.domain] | @tsv' <file>`
- **Logs:** `<dir>/.xenomoon/logs/session-<tag>.ndjson`. The tag is an ISO time, so a name sort is a
  time sort. A log can be tens of MB: read it only through `jq select(...)`. `rtk grep` piped into
  `jq` breaks the JSON.
- **One line** is `{ts, dir, type, …}`. The slices (`$L` = the log):
  - what the owner typed: `jq -r 'select(.type=="user_input") | [.ts,.text] | @tsv' "$L"`
  - his answers on cards: `jq -c 'select(.type=="reply") | [.ts,.payload]' "$L"`
  - what the main session said:
    `jq -r 'select(.type=="event" and .message.type=="assistant" and .message.parent_tool_use_id==null) | .message.message.content[]? | select(.type=="text") | .text' "$L"`
  - its tool calls and briefs: the same with `select(.type=="tool_use") | [.name,.input]`; a brief is
    `.input.prompt` of an `Agent` call
  - refused and failed actions:
    `jq -r 'select(.type=="event" and .message.type=="user") | .message.message.content | arrays | .[] | select(.type=="tool_result" and .is_error==true) | .content | tostring | .[0:300]' "$L"`,
    and `jq -c 'select(.dir=="auto" and .type=="question-refused") | [.ts,.question,.why]' "$L"`
  - failed turns: `jq -r 'select(.type=="event" and .message.type=="result" and .message.subtype!="success") | .message.subtype' "$L"`
- **The owner's recorded NOs**, in `<dir>/.xenomoon/`, small, read whole, absent = skip:
  `promotions.json` (`status: "rejected"` with its `reason`: a capability he refused) and
  `debrief-queue.md` (one line per turn that reads like a correction). One NO is a judgment call; the
  same NO again is a framework defect.
- **Open findings:** `node ui/server/cli/issuekit.js finding list <index#>` (the index issue is #202).
  **Fixed findings:**
  `node ui/server/cli/library-records.js search --project . --kind findings --text <word>`.
- **Coverage**, in `.claude/framework-audits/`:
  - `harvest.local.json`, git-ignored: per label the folder, the domain and the session tags
    harvested, `{"project-A": {"dir": "…", "domain": "…", "sessions": ["<tag>"]}}`. It is the only
    place that ties a label to a project. A label stays with its project in later runs.
    `costSessions` in an entry is the list of `/token-audit`: keep it.
  - `harvested-sessions.txt`, committed: one line per run with dates and counts only.

## Steps

1. **List the projects.** The install file is the path in `$ARGUMENTS`, else `.xenomoon.json` of this
   checkout when it has a `projects` map, else ask the owner for the path. Give each project its
   label from `harvest.local.json`, a new one the next free letter. An entry with no `dir` has no known
   project: keep it, and do not reuse its label. From here on use labels only.
2. **Pick the sessions.** Per project, the N newest (default 3) logs that are:
   - **not covered**: `harvest.local.json` does not list the tag. Without that file nothing is covered.
     The committed file holds no tags and decides nothing;
   - **finished**: not written for 24 hours (`find <dir>/.xenomoon/logs -name 'session-*.ndjson' -mmin +1440`).
     The log has no end line: a session that waits for the owner goes quiet and writes on. A log
     written since then is not harvested and not marked covered;
   - **real work**: at least one `result` event and one line from the owner, `user_input` or a card
     `reply`.

   A project with none left is skipped and named in the report; when all are, say so and stop.

3. **Know the texts.** `node ui/server/cli/context-count.js` lists the texts a session receives.
   Run `finding list` too. Both go into the briefs as "already known".
4. **Dispatch one gatherer per project**, `model: "sonnet"`, at most 3 at a time. The brief names the
   label, the folder, the log files, the domain, the slices above, the list of texts, and this
   contract word for word:

   > Read the texts the session received and the slices of these logs. Report what the sessions show
   > about the framework's texts and tools, not about the project's own work.
   > Write nothing in any repo; temporary files go only in the scratch folder named here. Never read a
   > whole log: `jq` fields only. Never print a config file that holds keys. No project, client or
   > person's name in the handoff: use the label.
   > First line per session: `S<n> = <tag>: <what was done, one line>`. Then one line per item, at
   > most 40: `<type> | <rule or text, short> | <sources file:line> | <evidence: session tag or count> | <proposed action>`.
   > Then at most 10 lines of notes. An item no session shows says `no evidence`.
   >
   > - `repeat`: the same rule reaches the session from two or more places
   > - `conflict`: two texts ask for different things
   > - `drift`: a text about a tool, agent, file or behaviour that is not so
   > - `low-signal`: a text no session used
   > - `trigger-word`: an emphasis word that changed what the session did
   > - `unasked-behaviour`: the session did what nobody asked, and which text made it
   > - `correction`: the owner corrected it, his words quoted short
   > - `refused-action`: a hook, gate or tool refused what a text told it to do

5. **Verify.** For each handoff open the cited source of 3 items, `conflict` and `drift` first. One
   that does not hold is dropped, and then every item of that handoff is checked before it is used.
6. **Merge.** The same item from several projects is one row with the number of projects. Count the
   rows with session evidence and the rows that come from reading only.
7. **Keep what is a framework finding** (`plugin/docs/process/updates-routing.md`). A project's own
   fact is dropped and named in the report as project-local. A capability a domain lacks is a draft in
   the report, for the promotions board. The rest needs evidence in 2 or more projects, or in one
   project plus a citation of the code or text. A row without that is reported, not filed.
8. **File.** Name first what would hold the fix: a structure, a check (hook, lint, tool), or text only
   with the reason. The id is `<Dn>-<slug>` with the nearest dimension of `/framework-audit` (D1–D13;
   most rows here are D13). Skip what is open or already fixed. One line each:
   `node ui/server/cli/issuekit.js finding add <index#> --id <id> --verdict fix-now|later --line "<problem, what holds the fix, the fix; ≤200 chars, no project name>"`
9. **Record coverage.** Add the tags to `harvest.local.json`, also those that gave nothing, and one
   line to `harvested-sessions.txt`:
   `<run date> · <n> projects · <n> sessions · newest <date of the newest session>`.
10. **Report.** Projects and sessions read; rows with session evidence and rows read-only; how many
    items were checked and how many failed; per finding its id, verdict and the fix with `file:line`;
    what was dropped and why. End with the ids you recommend for `/framework-audit-fix`.
11. **Critique the run** in a throwaway `sonnet` sub-agent: hand it the run's notes; it returns one
    line, a better slice or a missing item type for this command. An obvious, safe change is made here;
    the line goes last in the report as `Process note`.

A session of a coghatch project can teach a framework lesson or an Inngest-on-Kubernetes lesson; it
is written without any client name and filed by the same steps.
