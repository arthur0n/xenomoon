# Dune review: issue updates (THROWAWAY, delete after posting)

Source: Dune review of arthur0n/xenomoon at efa83a0, 2026-11-15. Repo: `arthur0n/xenomoon`.
This file is NOT gitignored. Do not commit it. Nothing here is posted yet.

## Instructions for the agent

- Post each block exactly as written. Do not rewrite, merge or add to the text.
- A block is the text between `<!-- BEGIN id -->` and `<!-- END id -->`, markers excluded.
- `COMMENT` blocks: write the block to a temp file, then
  `gh issue comment <N> --repo arthur0n/xenomoon --body-file <file>`.
- `NEW` blocks: `gh issue create --repo arthur0n/xenomoon --title "<title>" --label "<labels>" --body-file <file>`.
- Blocks N1 to N3 are PROPOSALS. Post them only if the owner has not removed them from this file.
- After posting, list each issue or comment URL, then delete this file.
- Numbers marked "measured" are grep counts at efa83a0, not a full audit.

---

## C1 · COMMENT on #87

<!-- BEGIN C1 -->
Proposed addition to "Done when" (from the Dune review, 2026-11-15): enforce the helper, not only provide it.

- A check in `npm run validate` fails when a file under `ui/server/**` writes to disk directly (`writeFileSync`, `writeFile`, `appendFileSync`, `renameSync`). Writes go through the new `ui/lib/` helper or through a named project-side store module.
- No allowlist inside feature code. The set of modules allowed to write is one list in the check itself, so adding a writer is a reviewed change to the check.
- The error names the helper to call.

Why: without the check, the next writer skips the helper and the lost update comes back with no signal. Same idea as `ui/structure.check.js`: the rule lives in a check, not in a doc.

Size of the change (measured): about 30 non-test files under `ui/server` and `ui/lib` write to disk directly today.

Belongs to the "safe writes" half of this issue, not the library gate.
<!-- END C1 -->

---

## C2 · COMMENT on #88

<!-- BEGIN C2 -->
Proposed addition to "Done when" (from the Dune review, 2026-11-15): one owner for the process lifecycle, enforced.

- A check in `npm run validate` fails when any file other than the hub's lifecycle module (`ui/server/features/hub/lifecycle.js`) runs `start_server` or `stop_server`, or spawns `ui/server/core/index.js`.
- The error names the hub call to use.

Why: this issue removes the callers that go around the hub (`xenomoon.js`, `start-profile.js`, the restart in `core/index.js`). Without a check, a new verb can add one back, and `plugin/library/verdicts/hub-owns-the-process-lifecycle.md` stays a rule only on paper.
<!-- END C2 -->

---

## C3 · COMMENT on #64

<!-- BEGIN C3 -->
Two proposed additions (from the Dune review, 2026-11-15).

1. The hub page does not join the central list. Facts above note that `ui/client/core/main.js` imports every feature init and calls them in order. The hub page should ship as its own entry, so adding it edits no shared file. A general fix is proposed in a separate issue.
2. A way to verify the page by name. A short feature map of the hub page from the user's view (tab bar, add project, status dot states: idle, working, waiting for you), plus one small driver CLI that an agent can run to open the hub, read each tab's status and report it. "Done when" for this issue can then be checked by a command, not by a screenshot.
<!-- END C3 -->

---

## C4 · COMMENT on #86

<!-- BEGIN C4 -->
Proposed addition to "Done when" (from the Dune review, 2026-11-15): one definition of "a project's terms".

Facts above list two copies of the rule: `namesFor` (known-projects.js, min 4 chars, 21 generic words) and `denylistFor` (contamination.js, min 3 chars, 8 generic words). The comment in `scripts/check-spine-agnostic.sh` says there is one definition.

- All four guards, promotion and client-docs call one shared function.
- A test fails if a second copy of the rule appears.

Why: this is the client-to-client boundary. Two definitions mean a name can pass one guard and fail another.
<!-- END C4 -->

---

## C5 · COMMENT on #70

<!-- BEGIN C5 -->
Research input to add to the inventory (Dune review, 2026-11-15).

Dune is an in-house client framework described in Lauren Tan's talk "All Code Is Slop (Except Mine)" (AI Engineer CODE, 2026-11-11): https://ai.engineer/code/2026/talks/lauren-tan
A third-party write-up of its rules: https://github.com/Dahhrk/dark-factory/blob/main/docs/dune-method.md

The one principle relevant to this issue: every repeated correction becomes a check or an API change, before it becomes a line in a rule file. Order of strength: code structure, then lint/compiler/CI, then rules and skills, then a person saying it in review.

Rows this suggests for the comparison table:
- Which rules in `plugin/library/verdicts/` have a check, and which exist only as text.
- Where history lives. Dune bans most code comments because agents read old justifications as rules. Here many comments carry history; the verdicts library may be the better home.

Not applicable here: the `useEffect` ban and the Electron main/renderer split.
<!-- END C5 -->

---

## N1 · NEW (PROPOSAL) · labels: spine,enhancement
Title: spine: import boundaries fail the gate

<!-- BEGIN N1 -->
Source: Dune review, 2026-11-15. Proposal, owner decides.

What: lint rules forbid imports across the layers: `ui/client` never imports `ui/server`, `ui/server` never imports `ui/client`, `ui/lib` imports neither.
Why: the layering is clean today (measured: zero such imports at efa83a0), but only by habit. `eslint.config.js` has no import restriction, so one edit can break it with no signal.
Done when: an import across each boundary fails `npm run lint` with a message that names the right place, and `npm run validate` plus `XENOMOON_DOMAIN=webapp npm test` are green.
Not in scope: `core` importing `features` (separate issue).
Files: `eslint.config.js`.
Chain:
1. xenomoon · code · `no-restricted-imports` per file group · gate green
2. xenomoon · proof · one forbidden import per boundary is refused · Done when
<!-- END N1 -->

---

## N2 · NEW (PROPOSAL) · labels: spine,enhancement
Title: spine: features are found by convention, not listed in a shared file

<!-- BEGIN N2 -->
Source: Dune review, 2026-11-15. Proposal, owner decides.

What: a feature registers itself through a reserved file in its own folder. The shared lists go away.
Why: adding a feature today edits shared files: `ui/client/core/main.js` imports every feature init, `ui/server/mcp-tools/ui-server.js` imports every tool, and `ui/server/core` imports from `features/` (measured: 24 import lines, tests excluded). Every feature change touches the same roots, and `core` depends on the code it should not know about.
Done when: a new client feature and a new MCP tool are each added without editing a shared file; `ui/server/core` imports nothing from `ui/server/features` and a check enforces it; `npm run validate` plus `XENOMOON_DOMAIN=webapp npm test` are green.
Not in scope: the hub page itself (#64).
Files: set by the Facts step.
Chain:
1. xenomoon · code · reserved entry file per feature, loader in core · gate green
2. xenomoon · code · check: core does not import features · gate green
3. xenomoon · proof · one feature and one tool added with no shared-file edit · Done when
<!-- END N2 -->

---

## N3 · NEW (PROPOSAL) · labels: hub,enhancement
Title: hub: a client's stack differences are declared, not discovered

<!-- BEGIN N3 -->
Source: Dune review, 2026-11-15. Proposal, owner decides. The current descriptor was not read for this; the Facts step must check what it already holds.

What: one webapp standard. Each client declares where it differs (for example cloud: AWS or Cloudflare; query layer: knex or drizzle) in its project-side descriptor.
Why: one domain serves several clients whose stacks differ. Today the difference is found at run time by the agent. A declared difference lets skills load by stack, makes an undeclared difference a failure, and gives the monthly narrowing a number.
Done when: a skill tied to one stack does not load for a client that declares another; a client using an undeclared stack choice is reported; a command prints the declared differences per client.
Not in scope: removing any client's difference; that is the client's own work.
Files: set by the Facts step.
Chain:
1. xenomoon · code · declared differences in the project-side descriptor · gate green
2. xenomoon · code · skill scope reads them · gate green
3. xenomoon · proof · two clients with different declarations load different skills · Done when
<!-- END N3 -->
