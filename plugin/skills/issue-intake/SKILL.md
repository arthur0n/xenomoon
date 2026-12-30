---
name: issue-intake
agents: [orchestrator]
domain: universal
description: Turn raw notes into tracked work — separate a DEFECT from product INTENT before anything else, file a clean issue, and link a PRD on the issue when the product-owner writes one. Load when someone drops feedback, a bug report, or a "we want X" that has to become an issue.
---

# Intake — what kind of thing is this?

## 0. Resolve the repo before anything writes

Intake's first real action CREATES something on GitHub, and a create cannot be taken back quietly.
So settle the target first: take the repo (and the `gh` account the project pins, if any) from the
project's `CLAUDE.md`, or resolve it with
`gh repo view --json nameWithOwner -q .nameWithOwner` (a read, and allowed). **A 404, or an account
that does not match what the project documents, stops intake** — do not guess and do not file
"somewhere".

issuekit resolves the repo itself from `.issuekit.json` and the project's `github.issuesRepo` (the issues go to the project's issues repo, which may not be the code repo), so normally you pass nothing; check it
agrees with the project's own docs, and pass `--repo` only when you must override it deliberately.

Someone just described something. Before it becomes an issue, it has to be classified, because the
two kinds go to entirely different places and the wrong choice wastes an entire pipeline run.

## 1. DEFECT or INTENT — decide this first

**DEFECT** — something is **broken** against how it already works: a crash, an error, a wrong
result, data blank or leaked, a regression. → a `bug` issue, investigated by triage.

**INTENT / product change** — a statement about how the product **should** behave: a new feature, a
vague ask ("we want X"), a "we don't use Y, do Z" that expresses a business rule or a change of
direction. **This is not a bug.** There is no defect to trace; there is a decision to capture. → the
product-owner interviews, captures the rule verbatim, and writes a PRD.

**Never file intent as a bug and send it to triage.** The triage stage would manufacture a code
hypothesis for a thing that was never broken — which is the exact failure this pipeline exists to
stop, and it burns a real investigation to conclude "working as designed".

If a note mixes both — a genuine bug AND an "and also it should…" — **split it**: a `bug` issue for
the defect, and route the intent to the design path.

## 2. Restructure the notes into a clean issue

**Do not invent facts.** Use only what the notes contain; leave a field out rather than filling it.

**Title:** one short line (the tool refuses a long one and names the limit), specific, almost imperative — "Stats page shows blank after completing a session".

**Body:** the tool builds it from fields. Only `whatHappened` is required.

```json
{
  "whatHappened": "…",
  "expected": "…",
  "steps": ["…", "…"],
  "area": "signed-in user, stats page",
  "env": "prod URL or local dev",
  "changes": ["src/stats.js — fill the empty page", "CLAUDE.md — add the test command"]
}
```

`expected`, `steps`, `area` and `env` are given only if the notes contain them.
`changes` is needed in a project session: one line per thing the issue changes, "<file or area> — <what>".

**Label:** `bug` for a defect, `feedback` otherwise. An intent note filed here for tracking is
`feedback` — **never `bug`**, because the label is what routes it later.
A repo without `bug`, `feedback` or `design` is fine: `issuekit new` and `issuekit patch --add-label`
create the missing label themselves. Any other unknown label is refused by name.

**Several distinct problems in one note → one issue each.** A muddled issue cannot be triaged, fixed
or closed as a unit, and it will be reopened for the half nobody addressed.

**File it through issuekit, not raw `gh`:**

```
issuekit new --title "<title>" --from-file <json> --label <bug|feedback>
```

Raw `gh issue` writes are DENIED for every agent — the tracker is owned by issuekit, and the refusal
names the command to use. `new` also warns on a probable
duplicate before creating, which raw `gh` does not. Echo each number and URL.

## 3. Route it

- **Defect** → triage it, or say plainly that it is ready for triage. Run the stage yourself; do not
  hand the user a command.
- **The owner's request said bug or outage** → the bug route: start each issue's flow with
  `route: "bug"` and his words in `request`. It starts at Triage, and he gets no form before the
  cause is written (`plugin/docs/flow/README.md`, "A bug goes to its cause first").
- **Intent** → the design path below.

## 4. The design path — the PRD, and linking it

Intent goes to the **`product-owner`**, foreground only: it round-trips forms with the human, so a
backgrounded run cannot pause for the answers and stalls. It interviews, captures business rules
verbatim, writes each confirmed rule to the project library with `mcp__ui__library` (kind `business-rules`, after the owner's yes), and writes one small PRD
to `design/<slug>.md`.

**Linking the PRD on the issue is yours** — the product-owner stays domain-neutral and does not
touch GitHub:

- **the intent already had an issue** → the PRD link and the Acceptance list go in ONE comment,
  replaced in place: `issuekit record <N> --kind prd --from-file <json>`, then
  `issuekit patch <N> --add-label design`

  ```json
  { "prd": "design/<slug>.md", "acceptance": ["…", "…"] }
  ```

- **no issue yet, and the work warrants tracking** → `issuekit new --title "<PRD title>" --from-file <json> --label design`
  with the intake fields of section 2. `new` prints the number of the issue: use it as `<N>` in the
  prd record above
- **a change only to CLAUDE.md, .gitignore or library entries** → no issue of its own. It waits on
  the board for the next real issue (the tasks tool, op `add` with `nextIssue`) and goes into that
  issue's contract. `issuekit new` needs its `changes` lines, "<file or area> — <what>", and refuses
  an issue only for these files. Only the owner's own words asking for that issue open it
  (`--owner-said`).
- **the slice is trivial and needs no tracker entry** → skip the issue, and say so

If a label does not exist and the edit fails, **say which** — never silently drop it. The `design`
label is how the next stage finds this work.

**Language: the project's, not yours by default.** Where the project's own instructions state a
language for what it writes to its tracker, write the PROSE in that language — a tracker read by
people who work in Portuguese should not fill up with English because the framework's skills happen
to be written in it. Absent any such statement, English.

**The structure is not prose and is never translated**: every LABEL (`bug`, `feedback`, `design`) stays exactly as written, because labels are what the later stages QUERY on — a translated label is an issue no queue can find — and so do the JSON field names (`whatHappened`, `prd`, `acceptance` …). The tool builds the body and the comment from them. Translate what you write INTO those fields, never the fields themselves.

**The PRD linkage is structure too** — the prd record carries the PRD path and the Acceptance list. Later stages read it with `issuekit show <N> --piece prd`, and the Review step reads that Acceptance as part of the contract. A PRD left unlinked silently stops being anybody's spec — implement builds from the issue prose alone and nobody notices the scope that went missing.

## 5. Then keep going

Report the PRD path, the ordered slices with what each touches, any open questions the product-owner
left, and the issue numbers or URLs. Then **execute the next stage yourself** — an agreed small
slice goes to implement; a genuine defect that surfaced instead goes to triage.
