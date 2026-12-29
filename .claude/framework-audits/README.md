# Framework audit — how it works

Open findings are **lines of one index issue** on the framework repo ("audits: open findings (index)").
A fixed finding is a **record** in `docs/library/findings/`. No file in this folder holds a finding.

## Files

- **`harvested-sessions.txt`** — `/harvest-sessions` coverage: one line per run, dates and counts only.
- **`harvest.local.json`** — git-ignored: which project each harvest label stands for, and the session
  tags already harvested (`sessions`) and already measured by `/token-audit` (`costSessions`). It names projects, so it is never committed.

## Open findings — `issuekit finding`

The lines sit between two markers of the issue body and are written only by the tool:

```bash
node ui/server/cli/issuekit.js finding list 202
node ui/server/cli/issuekit.js finding add  202 --id <Dn-slug> --verdict fix-now|later --line "<one sentence: the problem + the proposed fix>"
node ui/server/cli/issuekit.js finding done 202 --id <id> --record findings/<slug>
```

- A line is `- <id> · <verdict> · <sentence>`: one sentence of at most 200 characters, no line break,
  no project or client name. `add` refuses a known id (any letter case).
- `<id>` is a stable `<Dn>-<slug>` (`D1`..`D13`, the dimensions of `/framework-audit`); the fix
  commands target findings by it.
- `verdict` is `fix-now` (bucket 3/4) or `later` (bucket 5); a skipped finding (bucket 6) gets no line.
- `done` removes the line only when the fix record exists and names what holds it.

## Fixed findings — `docs/library/findings/`

```bash
node ui/server/cli/library-records.js new findings <slug> --project . --audience client --description "…" --why "…" --held-by "<structure | check: <name> | text: <reason>>"
```

- `--held-by` is required by `finding done`: `structure` (the fix is a structure), `check: <name>` (a
  check, hook or tool holds it) or `text: <reason>` (text only, with the reason).
- `docs/library/findings/index.md` is the generated list of what was fixed, one bullet per record;
  nothing in it is written by hand. `npm run check:library` checks the records.

## Who writes what

`/framework-audit`, `/framework-feedback`, `/harvest-sessions` **add** finding lines;
`/framework-audit-fix` writes the record and marks the line **done**. All are human-gated.

The full command loop these fit into is mapped in
[`docs/process/self-improvement.md`](../../docs/process/self-improvement.md).
