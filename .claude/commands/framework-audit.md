---
description: Framework self-audit — score agents/skills/orchestrator/commands and the assembled session context across 13 quality dimensions (D1–D13), file findings on the index issue, propose fixes, critique itself. Manual, human-run. Forge-local (not shipped).
argument-hint: "[D1..D13 | <finding id> | all]"
allowed-tools: Read, Glob, Grep, Bash, Write, Edit, Agent, Skill, mcp__ui__form, mcp__ui__tasks, mcp__ui__ask
model: opus
---

# Framework self-audit — keep the spine clean as it grows

Xenomoon is a self-improvement framework: each run inspects the framework's own spine (agents,
skills, orchestrator texts, the assembled context, and its own commands), finds quality drift,
proposes concrete fixes, files what it found so the next run skips it, and critiques itself. The
framework ships to every project, so a project's name in a skill, an overgrown agent, a misleading
name or a bloated prompt degrades every project silently.

It is **forge-local and human-run**, and it **reports and proposes only**: it does not auto-fix,
schedule itself or write under `plugin/`. Each finding gets a stable id; the human picks, and
**`/framework-audit-fix <ids>`** applies only those.

## Where the data lives (paths are repo-relative; cwd = forge root)

The texts of a session, as `node ui/server/cli/context-count.js` lists them from the loader:

- **Spine:** `ui/orchestrator-spine.md`, in every session; a domain never overrides it.
- **Domain text:** `domains/*/orchestrator.md`, appended after the spine, read in place.
- **Integration blocks:** `ui/hermes-block.md`, `ui/codex-block.md`, `ui/kimi-block.md` (each when
  that worker is on) and `ui/claude-reviewer-block.md` (when Codex is off).
- **Inline blocks** in `ui/server/core/config.js`: `getEconomicsBlock`, `getIssuekitBlock`,
  `getBranchModelBlock`, in every session.
- **Agents:** `plugin/agents/*.md` and a pack's `domains/*/plugin/agents/*.md` when it has any. The
  description is in the main session, the prompt in that agent only.
- **Skills:** `plugin/skills/*/SKILL.md` and `domains/*/plugin/skills/*/SKILL.md`: frontmatter
  `name`/`description`/`agents` + body.
- **Tool descriptions:** `ui/server/mcp-tools/`, registered in `ui-server.js`.

Beside them:

- **Commands:** the plugin ships none. The forge-local ones: glob `.claude/commands/*.md`.
- **Library:** `plugin/library/**/*.md` ships to every project and holds AGNOSTIC records only; a
  pack's records are in `domains/<name>/plugin/library/`. A project's facts live in the project's repo.
- **Open findings:** one line each on the index issue #202, written only by
  `node ui/server/cli/issuekit.js finding add | list | done`.
- **Fixed findings:** records in `docs/library/findings/` (`index.md` is the generated list):
  `node ui/server/cli/library-records.js search --project . --kind findings --text <word>`
  (`--held-by text` lists the records only text holds, the ones that can drift back).

**Search with the Grep tool or `/opt/homebrew/bin/rg` (full path), not bash `grep`**: the `rtk` hook
drops and mangles matches. `rg -h` prints help; the no-filename flag is `-I`. Use `wc` / `rg --files`
for sizes. Do not slurp every file into context.

**Grep or graphify, by question shape.** A conceptual question ("how does the verify flow span
agents", D6/D8): `graphify query "<question>"` first, when `graphify-out/` exists. A literal sweep
(D2/D3): full-path `rg`, because the graph stores structure, not prose, and cannot list every
occurrence.

## Preflight — before any dimension

1. **Resolve every ref.** Check each path and each `npm run …` this command names against the repo and
   `package.json`. When one is gone, stop: file one **D7** finding with the stale refs, so the map is
   fixed before anything is audited against it.
2. **Then the reverse.** Run `node ui/server/cli/context-count.js` and compare its list with the map
   above. A text it lists that the map does not name is a blind spot no dimension opens: add it to the
   map and to the dimension that owns it, and file it as **D7**. Then read the prompt assembly itself,
   `orchestratorAppend()` in `ui/server/core/session.js` and the `get*Block` functions in
   `ui/server/core/config.js`, and name anything a session receives that the script's list lacks.
3. **Run `rtk npm run validate`.** Its exit status and its `check:skills` warnings are inputs of D1 and
   D8, and a red gate changes how everything after it reads. Record pass/fail and the real errors.
4. **Run `rtk npm run check:deps`.** It is outside `validate` because a new advisory must not turn a
   commit red. It always exits 0: read its output. D12 decides.

## Steps

0. **Read `plugin/skills/caveman-forge/SKILL.md`** and report in that style. The report is terse, with all technical substance kept.

1. **Read the open findings and the records.** `finding list 202`, and a search of
   `docs/library/findings/` for each candidate's topic. Do not raise again what is open or fixed.

2. **Pick scope.** Default `all`. A **dimension id** (`D3`) audits that one; a **finding id**
   re-verifies that open finding against current files, no fresh scan. Skip a dimension audited
   recently unless its area changed since (check git).

3. **Audit each dimension, in one context.** The spine fits one context, so gather and judge here, with
   no sub-agent per dimension.

   - **D1 — Agents with too many skills.** Read the `check:skills` warnings; its count includes index
     expansion, a hand count does not. The soft cap is `INDEX_SOFT_CAP` in
     `ui/server/cli/gen-skill-scope.js` (12). A pack names its own builders in `domain.json`
     (`builders`). For a flagged agent, judge whether its skills cluster into a sub-domain that
     deserves its own agent; name the split.

   - **D2 — Project/path contamination.** `check:agnostic` and `check:contamination` hold the known
     names; look for what they cannot know. In skills, agent prompts (`description`, `name`, body,
     cache namespaces) and `plugin/library/**/*.md`: project proper nouns, entity and screen names,
     binary names, hardcoded paths, "project-local" self-declarations. Quote `file:line`. **Skill =
     METHOD, project = FACTS:** strip the text to the method; never move the worked example into
     `plugin/library/`. A shipped file that cites `docs/roadmap/`, a `Phase-N` id or a phase gate is
     the same bug: give the technical reason instead. `docs/roadmap/*.md` itself is never a target.

   - **D3 — Name vs scope.** Does each skill's and agent's `name` match what it covers? Flag a name too
     broad or too narrow and propose a truer one. Scope includes PARADIGM: a skill silently locked to
     one platform, rendering mode or domain the framework has more than one of. The usual fix is to
     declare that scope in the description, not to make one skill cover both.

   - **D4 — Data-driven orientation.** Does a skill teach a data-driven system or a hardcoded one-off?
     Flag only MULTI-instance systems that hardcode each instance. Most D4 flags are false positives.

   - **D5 — Agent prompt bloat / duplication.** Flag the largest prompts and prose repeated verbatim
     across agents (`context-count.js --repeats`). Extract to a shared skill only when BOTH hold: (a)
     several agents use it, and (b) it loads reliably (listed in the frontmatter `skills:`). A rule
     that cannot tolerate a missed load stays inline. Best case: a verbatim block in 3 or more agents
     that is needed only at a known step.

   - **D6 — Orchestrator (all layers).** Read the spine, the domain texts and every block of the map. A
     block routes work and gates consent, so it is orchestrator text too. Flag: a directive repeated
     across agents that should be central; step-by-step prose that belongs in a skill; tone that
     dilutes routing; a spine rule a domain or block restates or contradicts; prose that drifted from
     the tool it describes; an agent name that does not exist. Propose the move or trim. **Search for
     stray copies** too: an orchestrator, agent or skill copied into a project never gets an update,
     and reading one file does not show it.

   - **D7 — The framework's own commands.** Every `.claude/commands/*.md`: stale paths and scripts,
     scope creep, dead steps, whether it still critiques itself, and the D2/D3/D5 lenses.
     **Enumeration drift:** a hardcoded list of sibling files where a glob or a pointer to the owning
     file stays current. The dimension list (D1–D13) is the same in `/harvest-sessions`,
     `/framework-feedback`, `.claude/framework-audits/README.md` and
     `docs/process/self-improvement.md`.

   - **D8 — Verification flow completeness.** Does the verify story hold end to end? (a) The framework
     gate: the scripts `validate:run` in `package.json` runs. (b) The project flow: the checklists in
     `plugin/docs/flow/`, the core agents that build and check (`developer`, `tester`, `uat-runner`),
     and the active pack's verify skills. Flag: a `check:*` a doc or skill claims that `validate:run`
     does not run (`check:deps` is outside on purpose); a check nothing composes; a builder with a
     verify skill and no verification step; a skill that re-teaches another's job instead of pointing
     at it.

   - **D9 — Harness still load-bearing under the current model.** Scaffolding encodes assumptions about
     model limits, and they go stale.
     - **Strip** — does a scaffold (model tier, context mitigation, decomposition, multi-step gate)
       still earn its context cost? Name what to remove and the sample task that would prove it.
     - **Harden** — is there a fuzzy agent judgment a deterministic tool should replace? Name the
       check or tool to draft.
     - On a major model release: strip one scaffold on a sample task, measure, decide keep, strip or
       retier. Say which D9 findings are measured and which are hypotheses.

   - **D10 — Abstraction level / domain layering.** Each capability sits at ONE altitude: a GENERIC
     baseline (layout, naming, warnings-as-errors, structural workflow) or a DOMAIN payload. D2 catches
     one project's facts; D10 catches one domain's payload in a capability whose name or role promises
     generality ("conventions", "baseline", "use FIRST"), such as a stack-specific call stamped as
     non-negotiable. **Second-domain test:** read it from another domain of the framework. Does the
     generic half still apply, and does the payload fall away? Also flag an inverted dependency: a
     generic workflow inside a domain-named capability, so a second domain depends on the first. Fix:
     the generic baseline becomes its own capability, the payload a thin layer on top. A payload-tier
     capability may carry domain constants.

   - **D11 — Research-loop wiring.** The loop struggle → research → wire-local → proceed must be
     REACHABLE. Flag any dead link: (a)
     the spine sends a capability or knowledge gap to Hermes first and, with Hermes off or failed
     twice, to the `researcher`; (b) `ui/hermes-block.md` carries the dispatch, compound and feedback
     parts, sends each answer to the `fact-checker` before it is used, names agents that exist, and no
     text tells the orchestrator to pass project text to Hermes; (c) the sources registry
     `research-skill-gap` points at (`library/sources/skill-sources.md`) is in the pack, or the skill
     says what to do without one; (d) the `research-*` skills are scoped to the `researcher`; (e) the
     `researcher` section "Where you sit in the research flow" is there: fallback research, a library
     record from `verified` claims only.

   - **D12 — Supply chain (the pinned tree).** Read the `check:deps` output. `npm ci` installs the
     lockfile exactly, so the risk is a careless regeneration. In order: (a) **Age before advisories:**
     a version younger than `MIN_AGE_DAYS` (7) is HELD however severe the advisory it fixes. (b) **No
     publish date is not permission:** an unreachable registry, an unpublished version and a tampered
     answer look the same; all wait. (c) **Judge what a bump PULLS IN:** an aged bump can add a
     two-day-old transitive package. (d) **Never `npm audit fix`:** it applies the held ones too. Bump
     per package, re-run the check, read what landed. (e) **Tool versions:** the `tools:` part covers
     the Hermes and Codex command lines. `newer available` is a finding, one per tool; the update runs
     only when the owner applies it, and after a Hermes update `npm run hermes:check` tells whether the
     carried local fix must be re-applied. `not checked: <reason>` is reported as not checked. File a
     finding per package past quarantine and still pinned old; a HELD one is `later` with the date it
     becomes eligible. An advisory with no published fix is not a finding.

   - **D13 — Constraints.** The whole assembled context of one domain, read as a session gets it, one
     domain at a time. Inputs: `node ui/server/cli/context-count.js --domain=<name>` (the table), then
     `--repeats`, `--words` and `--check`, and the newest `/harvest-sessions` findings. Look for:
     - a rule with more than one home, also reworded (`--repeats` finds only the same words);
     - two texts that conflict: spine, domain, block, agent, skill, tool description, and the owner's
       and the project's own instruction files when a harvest reported them;
     - drift: text about a tool, agent, file or script that is gone or works differently. Check each
       against the code;
     - text no session used;
     - an order the agent cannot follow: compare it with the agent's `tools:` and with what the hooks
       refuse.

     A cut needs a named remaining home (`file:line`) or evidence of no use. A finding without
     evidence is filed as `later` and says `no evidence`. A text near its ceiling is cut, not given a
     higher one.

3b. **Second look outside (every pass).** Compare with one outside reference:
`https://github.com/mattpocock/skills/tree/main/skills`. The question is narrow: does it hold an idea
that fixes a finding of THIS pass, or a pattern our skills, checklists (`plugin/docs/flow/`) or
orchestrator lack?

- Read the `README.md` and the folder listing
  (`https://api.github.com/repos/mattpocock/skills/contents/skills`) through a `sonnet` agent or
  `curl`; open one skill in full only when its description matches a finding or a weak step. If the
  address does not resolve, say so and skip the step.
- An idea gets the scrutiny of step 4, is written in our own words in the file that owns the rule, and
  is never a copied skill file. A check or a structure beats more text. An idea that adds a reviewer, a
  review round or a new kind of issue is `skip` unless the owner asked for it.
- Already decided, not raised again without new evidence: two parallel reviewers and a smell list,
  standards hidden from the builder until review, "do not triage what you wrote yourself", plan pieces
  as tracker tickets.
- Report it as its own short block: what was read, the date, each idea as `take` / `later` / `skip`
  with one line of why. A `take` becomes a finding with a normal id.

**The yardstick: four layers, strongest first** (the Dune layers,
`https://github.com/Dahhrk/dark-factory/blob/main/docs/dune-method.md`): code structure; lint,
compiler and CI; rules and skills; a person in review. Hold this pass against it:

- Name the layer of each proposed fix (step 5).
- Count the lines marked `[judgment]` and `[code, not built]` in `plugin/docs/flow/*.md` and write the
  two numbers in a comment on the index issue (`gh issue comment 202`); the last pass's numbers are in
  the newest such comment. A rise is a finding.
- A rule corrected twice since the last pass (the debrief queue, git log of the rule files) is a
  candidate for a check: name it.

4. **Judge and id each finding.** Most findings are false positives until checked against the files:
   generic industry vocabulary is not contamination; a single-consumer pattern is not something to
   extract. Keep what survives; reclassify the rest to `skip`/`later` with the reason. A false "fix
   this" is worse than silence. The id is `<Dn>-<slug>` (`D1-roster-overlap`), the same across runs for
   the same issue.
   **Then classify the SCOPE** (`plugin/docs/process/updates-routing.md`): a FRAMEWORK defect → a line
   on the index issue. A missing DOMAIN capability → not filed; put the draft content in the report for
   the human to take through the promotions board. A PROJECT-only fact → noted in the report for the
   project's own library.

5. **Record — one sentence, layer first.** Name what would hold the fix: a **structure**, a
   **check / hook / tool**, or **text only with the reason** ("judgment, because …"). A fix that is one
   more sentence where a check or a structure could do the job is rewritten before it is filed. Then:
   `finding add 202 --id <Dn>-<slug> --verdict fix-now|later --line "<one sentence>"`: the problem, the
   layer and the fix in at most 200 characters, no line break, no project name. `skip` is not filed.
   The evidence (`file:line`, counts) stays in the report.

6. **Present — the 6 buckets** (`plugin/skills/research-presenting/SKILL.md`), the verdict on top:
   1. **The ideal** — what this dimension should look like.
   2. **Current state** — what the audit found, with evidence.
   3. **No-brainers** — mechanical, safe fixes, by `id`.
   4. **Improvements** — need rework or judgment, and HOW, by `id`.
   5. **System / Later** — ideas to park; filed as `later`.
   6. **Skip** — looked like issues, not worth the churn; say why.

   Each finding is `fix-now` (3/4), `later` (5) or `skip` (6). With `mcp__ui__form`: a read-only `note`
   with the buckets and evidence, then a **multiSelect** of the bucket 3/4 ids, your recommendation
   first. Without it: tell the human to run `/framework-audit-fix <ids>`.

7. **Self-critique, in a throwaway subagent.** Hand it the run's notes. It proposes one fix to THIS
   command or the finding format (a better signal, a missing dimension, a step that did not pay off),
   applies it here when it is obvious and safe, and returns one line: the `Process note` at the end of
   the report (or `none`). Edits to this command are the only file writes the audit makes.
