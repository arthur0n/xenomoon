/**
 * The gate-read record kinds of ui/lib/issue-kinds.js (issue #114): qa, review, proof. Their
 * texts are read by the commit gate (plugin/hooks/commit-gate.sh), issuekit-push `laneVerdict`
 * and issuekit-show `digestOf`, so their heading and marker lines are fixed. Pure: no fs, no
 * `process`, no imports from ui/server.
 */

import { clean, field, given, kind, markOf } from "./issue-texts.js";
import { MAX_UNIT_TESTS } from "./design-tests.js";

/** @typedef {import("./issue-kinds.js").KindSpec} KindSpec */
/** @typedef {import("./issue-kinds.js").Fields} Fields */

const SHA = { re: /^[0-9a-f]{40}$/, text: "a full 40-hex sha (git rev-parse HEAD)" };
const FINGERPRINT = { re: /^[0-9a-f]{40}$/, text: "a 40-hex fingerprint (issuekit fingerprint)" };
const SHORT = { re: /^[0-9a-f]{7,40}$/, text: "a short sha (git rev-parse --short HEAD)" };
const GATE = ["ok", "fail", "n-a"];
const FINDING = { re: /^(none|\S+:\d+ — \S.*)$/, text: "`path:line — hole + consequence`" };
/** The marker lines the commit gate reads (plugin/hooks/commit-gate.sh latest_verdict and
 * content_mark) and the blocking markers of the skills (qa-method, adversarial-review "The
 * marker depends on the verdict"); a field line may not start with one. */
const GATE_MARKS = [
  "qa-verified:",
  "qa-content:",
  "qa-blocked-at:",
  "review-verified:",
  "review-content:",
  "review-changes-at:",
  "code-repo:",
];
const NO_PROOF = "no proof, the owner's decision";

/** The words a QA pass gives each unit test of the Design, and a Review pass (#241); the one home
 * of the entry form `<file> — <word>`, or `<file> — <word> — instead of <Design file>: <why>` when
 * the test now lives in another file (no new Design). Checked against the Design by
 * ui/server/cli/issuekit-record.tests.js. */
export const UNIT_TEST_WORDS = Object.freeze({ qa: "ran green", review: "covers the change" });
/** The entry that says why a change on the small route has no unit test (#324): `none — <why>`. */
export const NO_UNIT_TEST = /^none — \S/;
/** The optional `unitTest` field of a qa or review record: one entry per unit test, as many as a
 * Design may name (MAX_UNIT_TESTS), or `none — <why>`. @param {string} word */
const unitTestField = (word) =>
  field("unitTest", "UNIT TEST", false, MAX_UNIT_TESTS, 800, {
    list: true,
    form: {
      re: new RegExp(`^(\\S+ — ${word}( — instead of \\S+: \\S.*)?|none — \\S.*)$`),
      text: `\`<file> — ${word}\`, \`<file> — ${word} — instead of <Design file>: <why>\`, or \`none — <why>\``,
    },
  });

/** The changed lines up to which a change is small (#324): over it, the review of an issue on the
 * small route needs the reviewer's line on the size (`sizeNote`). */
export const SMALL_LIMIT = 20;

/** One part of owner/name: the conservative set of the characters GitHub allows in an owner
 * or a repository name (no path separator can come from it). */
const REPO_PART = /^[A-Za-z0-9._-]+$/;

/**
 * The folder of a repository's evidence: `<owner>__<repo>`, lower-cased (GitHub names are
 * case-insensitive, so one repository has one folder), or null when `repo` is not owner/name
 * of the characters [A-Za-z0-9._-]. An owner holding `__` or ending in `_` is refused too, so
 * the first `__` of a folder name always ends the owner and two repositories never share one.
 * @param {unknown} repo @returns {string | null}
 */
export function repoFolder(repo) {
  const m = typeof repo === "string" ? /^([^/]+)\/([^/]+)$/.exec(repo) : null;
  const owner = m?.[1] ?? "";
  const name = m?.[2] ?? "";
  if (!REPO_PART.test(owner) || !REPO_PART.test(name)) return null;
  if (owner.includes("__") || owner.endsWith("_")) return null;
  return `${owner}__${name}`.toLowerCase();
}

/** The refusal of a repository that has no evidence folder. @param {unknown} repo */
export const repoFolderError = (repo) =>
  `evidence: the repository "${String(repo)}" is not owner/name of the characters A-Z a-z 0-9 . _ - (an owner with "__" or ending in "_" is refused too). Pass the repository as owner/name, e.g. octo/app.`;

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The ONE form of a saved-evidence path on issue `issue` of `repo`: exactly what saveEvidence
 * (ui/server/cli/issuekit-evidence.js) returns,
 * `.xenomoon/evidence/<owner>__<repo>/<issue>/<safe name>.txt`. With no `repo` any
 * well-formed repository folder is taken (the command always passes its repo); a `repo` that
 * has no folder throws (a caller bug).
 * @param {string} issue the issue digits (checkRecord's issueOf) @param {string} [repo] owner/name */
export function savedPathForm(issue, repo) {
  const folder = repo === undefined ? null : repoFolder(repo);
  if (repo !== undefined && !folder) throw new TypeError(repoFolderError(repo));
  const seg = folder ? escapeRe(folder) : "[a-z0-9._-]+__[a-z0-9._-]+";
  const shown = folder ?? "<owner>__<repo>";
  return Object.freeze({
    re: new RegExp(`^\\.xenomoon/evidence/${seg}/${issue}/[A-Za-z0-9_-]+\\.txt$`),
    text: `a path issuekit saved for this issue, .xenomoon/evidence/${shown}/${issue}/<name>.txt (pass the file with its file flag and let issuekit save it)`,
  });
}

/** The optional `evidence` field of qa, review, proof, triage and waiting: the project-relative
 * path of the saved evidence file. Only `issuekit record --evidence-file` fills it. */
export const EVIDENCE = field("evidence", "EVIDENCE", false, 1, 300, { saved: true });

/** The first line of `text` that could forge a heading or a gate marker line: one that starts,
 * after spaces or tabs, with `head`, or with a gate marker; null when none. The one guard of the
 * gate-read kinds and the attempt. @param {string} text @param {string} head
 * @returns {{ start: string, marker: boolean } | null} */
export function forgedLine(text, head) {
  for (const line of text.split("\n").map((l) => l.trimStart())) {
    if (line.startsWith(head)) return { start: head, marker: false };
    const m = GATE_MARKS.find((g) => line.startsWith(g));
    if (m) return { start: m, marker: true };
  }
  return null;
}

/** The line that names the code repo a verdict or reviewer evidence is about (#198). */
const CODE_REPO_RE = /^code-repo: ([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)[ \t]*$/;
/** A line that opens or closes a ``` fence: no `code-repo:` line inside one is read. */
const FENCE_RE = /^[ \t]*```/;

/** A qa or review text with `code-repo: <repo>` put just before its gate marker lines (written by
 * `issuekit record`; a field can hold no such line, `forgedLine`). @param {string} body
 * @param {string} repo owner/name @returns {string} */
export function stampCodeRepo(body, repo) {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => GATE_MARKS.some((g) => l.startsWith(g)));
  lines.splice(at < 0 ? lines.length : at, 0, `code-repo: ${repo}`);
  return lines.join("\n");
}

/** THE reader of the code repo of a comment (#198): the owner/name of its `code-repo:` lines
 * (a QA or review record, or a `## 🔎 CODEX REVIEW` / `## 🔎 INTERNAL REVIEW` evidence comment),
 * null when it has none (an older record) or when they name two different repos (ambiguous).
 * CRLF and a bare CR count as a newline; lines inside a ``` fence are not read. The hook's jq copy
 * (plugin/hooks/commit-gate.sh CODE_REPO_JQ) gives the same answer, lower-cased.
 * @param {unknown} body @returns {string | null} */
export function codeRepoOf(body) {
  if (typeof body !== "string") return null;
  let fenced = false;
  /** @type {string | null} */
  let last = null;
  const seen = new Set();
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE_RE.test(line)) fenced = !fenced;
    const m = fenced ? null : CODE_REPO_RE.exec(line);
    if (m?.[1]) {
      last = m[1];
      seen.add(last.toLowerCase());
    }
  }
  return seen.size === 1 ? last : null;
}

/** The evidence line, or nothing when no evidence was given. @param {Fields} f */
export const evidenceLine = (f) =>
  given(f.evidence) ? [`**${EVIDENCE.label}:** \`${clean(f.evidence)}\``] : [];

/** The rule of the gate marks: verified and content on a pass; verified (written as the block
 * marker) and no content on a block.
 * @param {Fields} f @param {boolean} pass @param {string} word the verdict word
 * @param {string} mark the block marker, such as `qa-blocked-at` */
function marksRule(f, pass, word, mark) {
  const both = given(f.verified) && given(f.content);
  if (pass && !both)
    return `verdict "${word}" needs both verified (git rev-parse HEAD) and content (issuekit fingerprint): give the two values you took when you tested`;
  if (!pass && given(f.content))
    return `verdict "${word}" never carries content: remove it (a blocking verdict with a pass mark would let a blocked change commit)`;
  if (!pass && !given(f.verified))
    return `verdict "${word}" needs verified, the full sha of the commit you judged (git rev-parse HEAD): give it; it is written as the last line "${mark}: <sha>"`;
  return null;
}

/** Every rule and render below receives the fields already cleaned by checkRecord /
 * renderRecord (ui/lib/issue-kinds.js `cleanFields`), so `f.verdict === "PASS"` compares the
 * same value the field check took.
 * @param {Fields} f */
function qaRule(f) {
  const pass = f.verdict === "PASS";
  if (pass && given(f.blockers))
    return `verdict "PASS" takes no blockers: remove them, or set verdict to "BLOCKED"`;
  if (!pass && !given(f.blockers))
    return `verdict "BLOCKED" needs blockers: give each failing check or missing test, one line each`;
  const failed = ["validate", "build", "test", "smoke"].find((g) => f[g] === "fail");
  if (pass && failed)
    return `verdict "PASS" with gate "${failed}" at fail: set verdict to "BLOCKED" and name it in blockers`;
  return marksRule(f, pass, clean(f.verdict), "qa-blocked-at");
}

/** @param {Fields} f */
function reviewRule(f) {
  const pass = f.verdict === "pass";
  const list = Array.isArray(f.findings) ? f.findings.map(clean) : [];
  if (pass && list.some((e) => e !== "none"))
    return `verdict "pass" takes findings "none" only: remove the findings, or set verdict to "changes"`;
  if (!pass && (list.length === 0 || list.includes("none")))
    return `verdict "changes" needs findings, each \`path:line — hole + consequence\`, and no "none": give them, or set verdict to "pass"`;
  if (Number(clean(f.changedLines)) > SMALL_LIMIT && !given(f.sizeNote))
    return `the change is ${clean(f.changedLines)} changed lines, over ${SMALL_LIMIT} for a small change: give "sizeNote", one line on the size (verdict "pass" keeps the short path, "changes" sends it to Fix)`;
  return marksRule(f, pass, clean(f.verdict), "review-changes-at");
}

/** @param {Fields} f */
function proofRule(f) {
  const has = (/** @type {string} */ n) => given(f[n]);
  // notRun names what an offline "works" close did not run (#237); no other result closes offline
  if (has("notRun") && f.result !== "works")
    return `result "${clean(f.result)}" takes no notRun: remove it (notRun names what a "works" proof closed offline did not run)`;
  if (f.result === "none")
    return ["step", "expected", "shown", "missing", "revision", "evidence"].some(has)
      ? `result "none" takes no other field: remove them (the text says "${NO_PROOF}")`
      : null;
  const absent = ["step", "expected", "shown"].find((n) => !has(n));
  if (absent)
    return `result "${clean(f.result)}" needs step, expected and shown: give "${absent}" (the evidence)`;
  if ((f.result === "setup not ready") !== has("missing"))
    return f.result === "setup not ready"
      ? `result "setup not ready" needs missing: name the missing thing and its one-line fix`
      : `result "${clean(f.result)}" takes no missing: remove it, or set result to "setup not ready"`;
  return null;
}

/** `**LABEL:** value`, or the label then one `- ` line per entry. @param {string} label @param {unknown} v */
const labelled = (label, v) =>
  Array.isArray(v)
    ? [`**${label}:**`, ...v.map((e) => `- ${clean(e)}`)]
    : [`**${label}:** ${clean(v)}`];

/** The footer of a gate-read verdict: rule, signature with the short sha, then the marker
 * lines LAST, as the commit gate reads them: on a pass the two pass marks, on a block the
 * block mark.
 * @param {string} key @param {string} block @param {string} who @param {Fields} f @param {boolean} pass */
const footer = (key, block, who, f, pass) => [
  "",
  "---",
  `*${who} · ${clean(f.head)}*`,
  ...(pass
    ? [`${key}-verified: ${clean(f.verified)}`, `${key}-content: ${clean(f.content)}`]
    : [`${key}-${block}: ${clean(f.verified)}`]),
];

/** The QA text of plugin/skills/qa-method/SKILL.md §5. @type {NonNullable<KindSpec["render"]>} */
function qaRender(k, spec, f, issue) {
  const g = (/** @type {string} */ n) => clean(f[n]);
  return [
    markOf(k),
    spec.heading(f, issue),
    "",
    `**GATES:** validate ${g("validate")} · build ${g("build")} · test ${g("test")} · smoke ${g("smoke")}`,
    ...labelled("REGRESSION TEST", f.regressionTest),
    ...labelled("TREE", f.tree),
    ...(given(f.unitTest) ? labelled("UNIT TEST", f.unitTest) : []),
    ...(given(f.blockers) ? labelled("BLOCKERS", f.blockers) : []),
    ...evidenceLine(f),
    ...footer("qa", "blocked-at", "QA gate · tester", f, f.verdict === "PASS"),
  ].join("\n");
}

/** The REVIEW text of plugin/skills/adversarial-review/SKILL.md §4. @type {NonNullable<KindSpec["render"]>} */
function reviewRender(k, spec, f, issue) {
  const pass = f.verdict === "pass";
  const findings = /** @type {unknown[]} */ (pass ? [] : f.findings).map((e) =>
    clean(e).replace(/^(\S+:\d+) — /, "`$1` — "),
  );
  return [
    markOf(k),
    spec.heading(f, issue),
    "",
    ...labelled("PROBED", f.probed),
    ...(pass ? labelled("FINDINGS", "none") : labelled("FINDINGS", findings)),
    ...labelled("OWNER'S LIST", given(f.ownersList) ? f.ownersList : "none"),
    ...labelled("TEST GUARDS BUG", f.testGuardsBug),
    ...(given(f.unitTest) ? labelled("UNIT TEST", f.unitTest) : []),
    ...(given(f.changedLines) ? labelled("CHANGED LINES", f.changedLines) : []),
    ...(given(f.sizeNote) ? labelled("SIZE", f.sizeNote) : []),
    ...evidenceLine(f),
    ...footer("review", "changes-at", "adversarial review · senior-analyst", f, pass),
  ].join("\n");
}

/** The fixed text of result "none"; any other result takes the default text (null).
 * @type {NonNullable<KindSpec["render"]>} */
const proofRender = (k, spec, f, issue) =>
  f.result === "none" ? [markOf(k), spec.heading(f, issue), "", NO_PROOF].join("\n") : null;

/** The refusal of a text that could forge a heading or a gate marker line in a gate-read
 * kind, or null. @type {NonNullable<KindSpec["guard"]>} */
function forgeError(what, text) {
  const hit = forgedLine(text, "## ");
  if (!hit) return null;
  return hit.marker
    ? `${what} has a line starting with "${hit.start}", a marker line the commit gate reads: remove it (give the value in its own field)`
    : `${what} has a line starting with "## ", which a gate could read as a verdict heading: remove the "## "`;
}

/** The gate-read kinds, in table order. */
export const GATE_KINDS = Object.freeze({
  qa: kind({
    mode: "append",
    whole: { lines: 21, chars: 4000 },
    heading: (f) => `## 🧪 QA — ${clean(f.verdict)}`,
    rule: qaRule,
    render: qaRender,
    guard: forgeError,
    fields: [
      field("verdict", "Verdict", true, 1, 7, { values: ["PASS", "BLOCKED"], heading: true }),
      field("validate", "validate", true, 1, 4, { values: GATE }),
      field("build", "build", true, 1, 4, { values: GATE }),
      field("test", "test", true, 1, 4, { values: GATE }),
      field("smoke", "smoke", true, 1, 4, { values: GATE }),
      field("regressionTest", "REGRESSION TEST", true, 1, 600),
      field("tree", "TREE", true, 1, 350),
      unitTestField(UNIT_TEST_WORDS.qa),
      field("blockers", "BLOCKERS", false, 6, 1500, { list: true }),
      field("head", "head", true, 1, 40, { form: SHORT }),
      field("verified", "qa-verified", false, 1, 40, { form: SHA }),
      field("content", "qa-content", false, 1, 40, { form: FINGERPRINT }),
      EVIDENCE,
    ],
  }),
  review: kind({
    mode: "append",
    whole: { lines: 31, chars: 4000 },
    heading: (f) => `## 🔎 REVIEW — ${clean(f.verdict)}`,
    rule: reviewRule,
    render: reviewRender,
    guard: forgeError,
    fields: [
      field("verdict", "Verdict", true, 1, 7, { values: ["pass", "changes"], heading: true }),
      field("probed", "PROBED", true, 1, 600),
      field("findings", "FINDINGS", false, 8, 2000, { list: true, form: FINDING }),
      field("ownersList", "OWNER'S LIST", false, 4, 800, { list: true }),
      field("testGuardsBug", "TEST GUARDS BUG", true, 1, 300, {
        form: { re: /^(yes|no) — \S/, text: "`yes — <one line>` or `no — <one line>`" },
      }),
      unitTestField(UNIT_TEST_WORDS.review),
      field("changedLines", "CHANGED LINES", false, 1, 6, {
        form: { re: /^\d+$/, text: "the count issuekit writes (issuekit size <N>)" },
      }),
      field("sizeNote", "SIZE", false, 1, 300),
      field("head", "head", true, 1, 40, { form: SHORT }),
      field("verified", "review-verified", false, 1, 40, { form: SHA }),
      field("content", "review-content", false, 1, 40, { form: FINGERPRINT }),
      EVIDENCE,
    ],
  }),
  proof: kind({
    mode: "append",
    whole: { lines: 12, chars: 4000 },
    heading: (f) => `## ✅ PROOF — ${clean(f.result)}`,
    rule: proofRule,
    render: proofRender,
    guard: forgeError,
    fields: [
      field("result", "Result", true, 1, 15, {
        values: ["works", "failed", "setup not ready", "none"],
        heading: true,
      }),
      field("step", "Step", false, 1, 300),
      field("expected", "Expected", false, 1, 300),
      field("shown", "Shown", false, 2, 400),
      field("missing", "Missing", false, 2, 400),
      field("revision", "Revision", false, 1, 80),
      field("notRun", "Not run", false, 2, 400),
      EVIDENCE,
    ],
  }),
});
