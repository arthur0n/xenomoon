// The prompt texts of mcp__ui__codex: the shared audit/design rubric pieces and the two prompt
// builders that wrap them. Moved out of codex-tool.js unchanged (#110); codex-tool.js imports them.

// The framework's audit rubric. This is the whole reason kind:"audit" exists: the vendored
// adversarial template is calibrated for PRECISION ("prefer one strong finding over several weak
// ones"), which on a live project produced one finding per round for ten rounds. The companion's
// `task` verb carries no template and no outputSchema, so the rubric and the output shape must
// both live in the prompt text. Wording is domain-agnostic BY REQUIREMENT — this file is inside
// check:agnostic's scan scope. The read-only rule, the ladder, the output block and the TOTAL
// trailer are SHARED with the design attack below — one rubric text, two openings.
const READ_ONLY_RULE = [
  "- Never run `git fetch` or any writing command — your sandbox is read-only; the attempt",
  "  fails and burns the run. Local read-only git commands (`git diff`, `git log`) are fine.",
];
const LADDER_AND_OUTPUT = [
  "Severity ladder — label every finding with exactly one:",
  "  [P0] data loss, a security hole, or a break in the main path",
  "  [P1] wrong behavior under a real, reachable condition",
  "  [P2] a defect with a workaround, or a correctness risk under future change",
  "  [P3] hygiene: dead code, misleading names, guards missing with no live impact",
  "",
  "Output — markdown, findings ordered P0 first, one block each:",
  "## [P0] <one-line title>",
  "- where: <path>:<line>-<line>",
  "- what: <what is wrong, 1-2 sentences>",
  "- why: <the concrete failure scenario>",
  "- fix: <the smallest correct change>",
  "",
  "End with exactly one line: TOTAL: <n> findings (<a> P0, <b> P1, <c> P2, <d> P3)",
];
const AUDIT_RUBRIC = [
  "You are auditing code in this repository. This is an EXHAUSTIVE ADVERSARIAL AUDIT, not a",
  "review: attempt to refute the code's correctness, and enumerate everything that survives",
  "your own scrutiny.",
  "",
  "Rules:",
  "- Enumerate EVERY defect you can substantiate. Do NOT prefer one strong finding, do NOT stop",
  "  at the first problem, and do NOT collapse a class of problems into one item.",
  "- Every finding needs file:line evidence from code you actually read, and a concrete,",
  "  reachable failure scenario. If you cannot point at a line, drop the finding.",
  "- Read ONLY files relevant to the stated scope; do not crawl the whole repository.",
  ...READ_ONLY_RULE,
  '- "Nothing found" is a valid answer ONLY if you inspected the whole scope and say so.',
  "",
  ...LADDER_AND_OUTPUT,
].join("\n");

// The design attack: same ladder and output, aimed at a design that exists only as text (no
// diff for a review verb to read). It always OPENS the prompt, so the design text is never the
// first token the companion parses — a leading dash in it cannot be read as a flag.
const DESIGN_RUBRIC = [
  "You are attacking a DESIGN for this repository before any code for it exists. This is an",
  "EXHAUSTIVE ADVERSARIAL DESIGN REVIEW: attempt to refute the approach, and enumerate every",
  "problem that survives your own scrutiny.",
  "",
  "Rules:",
  "- Read the repository files the design names and verify every fact it states about them",
  "  (paths, functions, current behavior). A stated fact the code contradicts is a finding.",
  "- Enumerate EVERY problem you can substantiate. Do NOT prefer one strong finding, do NOT stop",
  "  at the first problem, and do NOT collapse a class of problems into one item.",
  "- Every finding needs evidence: file:line from code you actually read, or the design line it",
  "  attacks quoted verbatim. If you can point at neither, drop the finding.",
  "- Never write, edit or create any file. You review; you do not implement.",
  ...READ_ONLY_RULE,
  '- "Nothing found" is a valid answer ONLY if you checked every claim the design makes and say so.',
  '- In the output block, `where:` is <path>:<line> or design: "<the quoted design line>".',
  "",
  ...LADDER_AND_OUTPUT,
].join("\n");

/** A string field that carries text — empty or whitespace-only counts as absent.
 * @param {string | undefined} s @returns {s is string} */
export const present = (s) => typeof s === "string" && s.trim() !== "";

/** The audit prompt: rubric + scope + the caller's focus. The `task` verb takes no --base/--scope
 * flags, so scope becomes a SENTENCE — passing those flags to `task` would be a usage error.
 * Focus APPENDS to the rubric, never replaces it. `only` is a RESTRICTIVE scope (a re-check
 * after a fix): it replaces the scope sentence, and nothing outside it is reported.
 * @param {{ focus?: string, base?: string, scope?: string, only?: string }} input
 * @returns {string} */
export function auditPrompt(input) {
  const only = present(input.only);
  const scope = only
    ? `Scope: ONLY ${input.only}. Read and report only what is inside this scope; a finding ` +
      "outside it is not reported, even if you see one."
    : input.base
      ? `Scope: the changes on this branch relative to \`${input.base}\`.`
      : input.scope === "working-tree"
        ? "Scope: the uncommitted working tree as it stands."
        : input.scope === "branch"
          ? "Scope: everything this branch changes."
          : "Scope: the working tree as it stands.";
  const focus = !input.focus
    ? ""
    : only
      ? `Weight these areas first: ${input.focus}.`
      : `Weight these areas first, but audit everything in scope: ${input.focus}.`;
  return [AUDIT_RUBRIC, "", scope, focus].filter(Boolean).join("\n");
}

/** The line a one-slice Design's attack adds (#110): same rubric and effort, but the findings
 * are judged against what a small change needs, so Codex does not push a bigger scope. */
export const ONE_SLICE_NOTE =
  "This is a small change: one slice. Attack it as fully as any other, but judge each finding " +
  "by what this change needs; do not propose a bigger scope.";

/** The design-attack prompt: rubric, the caller's focus, the one-slice note when the approved
 * Design has exactly one slice, then the design text verbatim between markers. Any other slice
 * count (or none) gives the plain prompt.
 * @param {{ focus?: string, design?: string }} input
 * @param {{ slices?: number }} [opts] the approved Design's slice count, from the attack pin
 * @returns {string} */
export function designPrompt(input, opts = {}) {
  const focus = input.focus
    ? `Weight these areas first, but attack the whole design: ${input.focus}.`
    : "";
  const small = opts.slices === 1 ? ONE_SLICE_NOTE : "";
  return [DESIGN_RUBRIC, "", focus, small, "--- DESIGN ---", input.design, "--- END DESIGN ---"]
    .filter(Boolean)
    .join("\n");
}
