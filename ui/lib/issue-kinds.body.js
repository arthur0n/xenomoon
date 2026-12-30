/**
 * Record kinds of ui/lib/issue-kinds.js (issue #114) whose text other code reads by its own
 * rules: the two BODY kinds of an issue, `intake` (the body an issue is filed with, before
 * Direction) and `contract` (plugin/docs/flow/contract.md "The shape"; its "How far" line is
 * read by ui/server/cli/how-far.js `readHowFar`); `prd`, the comment that links the PRD and
 * holds its Acceptance list (read by ui/server/cli/issuekit-show.js `--piece prd`); and
 * `attempt`, the attempt comment (its marker and heading are read by issuekit-show.js
 * `isAttempt` and `resultOf`). Pure: no fs, no `process`, no imports from ui/server.
 */

import { clean, field, given, item, kind, markOf } from "./issue-texts.js";
import { forgedLine } from "./issue-kinds.gate.js";
import { STOP_LABELS } from "./stop-points.js";

/** @typedef {import("./issue-kinds.js").KindSpec} KindSpec */
/** @typedef {import("./issue-kinds.js").Fields} Fields */

/** A line the "How far" reader would take as its label (how-far.js LABEL_LINE: optional
 * bullet, optional bold, any case and spacing). */
const HOW_FAR_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?\s*how\s+far\s*(?:\*\*)?\s*:/i;
/** The old-shape PRD link line of an issue body (plugin/skills/issue-intake/SKILL.md section
 * 4), the line issuekit-show.js `--piece prd` reads when no prd comment exists. */
export const PRD_LINE = /^\s*\*\*PRD:\*\*/;
const CONFIRMED = ", as the owner confirmed";
const LIST_JOIN = "; ";

/** The refusal of a body field line (contract, intake) that could add a "How far" line, an
 * old-shape PRD link or start a heading, or null (a fence line and `<!--` are refused for every
 * kind by checkField in ./issue-kinds.js). @type {NonNullable<KindSpec["guard"]>} */
function bodyGuard(what, text) {
  for (const line of text.split("\n")) {
    if (HOW_FAR_LINE.test(line))
      return `${what} has a line that reads as a "How far:" line, and code reads only one: reword it so it does not start with "How far:"`;
    if (PRD_LINE.test(line))
      return `${what} has a line starting with "**PRD:**", which reads as the PRD link of the issue: remove it and record the PRD with \`issuekit record <N> --kind prd\``;
    if (line.trimStart().startsWith("#"))
      return `${what} has a line starting with "#", which would start a heading inside the issue body: remove the "#"`;
  }
  return null;
}

/** The intake body, as plugin/skills/issue-intake/SKILL.md section 2 shows it: one
 * `**Label:** text` line per given field (the steps numbered under their label), then the
 * filed-from note, and as its LAST line the record mark of kind intake (hidden on GitHub; not
 * the contract mark, so issuekit-record.js `isContract` keeps it as the original text).
 * @type {NonNullable<KindSpec["render"]>} */
function intakeRender(k, spec, f) {
  const lines = spec.fields
    .filter((fs) => given(f[fs.name]))
    .flatMap((fs) => {
      const v = f[fs.name];
      if (!Array.isArray(v)) return [`**${fs.label}:** ${clean(v)}`];
      return [`**${fs.label}:**`, ...v.map((e, i) => item(`${i + 1}. `, clean(e)))];
    });
  return [...lines, "", "> Filed from raw notes.", markOf(k)].join("\n");
}

/** The prd comment: mark, heading, the PRD path in backticks, the Acceptance entries as list
 * items. @type {NonNullable<KindSpec["render"]>} */
function prdRender(k, spec, f, issue) {
  const [path, acceptance] = spec.fields;
  const entries = Array.isArray(f.acceptance) ? f.acceptance : [];
  return [
    markOf(k),
    spec.heading(f, issue),
    "",
    `**${path?.label}:** \`${clean(f.prd)}\``,
    "",
    `**${acceptance?.label}:**`,
    ...entries.map((e) => item("- ", clean(e))),
  ].join("\n");
}

/** The contract body: one plain `Label: text` line per field, as in the shape; a list is one
 * line, its entries joined by "; ". The LAST line is the record mark of kind contract: the
 * proof that issuekit wrote this body (issuekit-record.js `isContract`), hidden on GitHub. It
 * counts toward the whole limit like any line; the largest legal contract still fits.
 * @type {NonNullable<KindSpec["render"]>} */
function contractRender(k, spec, f) {
  const value = (/** @type {import("./issue-kinds.js").FieldSpec} */ fs) => {
    const v = f[fs.name];
    const text = Array.isArray(v) ? v.map(clean).join(LIST_JOIN) : clean(v);
    return fs.name === "howFar" || fs.name === "proof" ? `${text}${CONFIRMED}` : text;
  };
  return [...spec.fields.map((fs) => `${fs.label}: ${value(fs)}`), markOf(k)].join("\n");
}

/** @type {Record<string, string>} */
const RESULT_EMOJI = { failed: "❌", fixed: "✅", partial: "⚠️", blocked: "🚫" };
/** The fields shown inside a fenced block, and the flag that takes each as a file. */
const FENCED = Object.freeze({ commands: "--commands-file", evidence: "--evidence-file" });

/** The refusal of an attempt field line that a reader could take as a heading or a gate marker
 * (the fenced blocks sit at column 0, so they are guarded too), or null. A fence line is refused
 * for every kind by checkField in ./issue-kinds.js. @type {NonNullable<KindSpec["guard"]>} */
function attemptGuard(what, text, fs) {
  const hit = forgedLine(text, "#");
  if (!hit) return null;
  const flag = fs.name in FENCED ? FENCED[/** @type {keyof typeof FENCED} */ (fs.name)] : null;
  const why = hit.marker
    ? `a marker line the commit gate reads`
    : "which a reader could take as a heading (a QA or REVIEW verdict, a Design or Plan)";
  const fix = flag ? `pass the output as a file with ${flag}` : `remove the "${hit.start}"`;
  return `${what} has a line starting with "${hit.start}", ${why}: ${fix}`;
}

/** @param {Fields} f */
function attemptRule(f) {
  for (const [name, flag] of Object.entries(FENCED))
    if (given(f[name]) && given(f[`${name}File`]))
      return `give ${name} or ${name}File, not both: keep the file (${flag}) for long output`;
  return null;
}

/** A fenced field: the verbatim block, or the path of the file that holds it.
 * @param {string} label @param {string} fence @param {unknown} text @param {unknown} file */
const block = (label, fence, text, file) => {
  if (given(file)) return [`**${label} (verbatim):** in \`${clean(file)}\``];
  if (given(text)) return [`**${label} (verbatim):**`, `\`\`\`${fence}`, clean(text), "```"];
  return [];
};

/** The attempt text: the record mark, then the marker line and heading that
 * ui/server/cli/issuekit-show.js reads (isAttempt, resultOf), then the given fields and the footer.
 * @type {NonNullable<KindSpec["render"]>} */
function attemptRender(k, spec, f, issue) {
  const line = (/** @type {string} */ label, /** @type {unknown} */ v) =>
    given(v) ? [`**${label}:** ${clean(v)}`] : [];
  const touched = Array.isArray(f.touched) ? f.touched.map((t) => `\`${clean(t)}\``) : [];
  return [
    markOf(k),
    `<!-- issuekit:attempt n=${clean(f.n)} result=${clean(f.result)} -->`,
    spec.heading(f, issue),
    ...line("Hypothesis", f.hypothesis),
    ...line("Approach", f.approach),
    ...(touched.length ? [`**Touched:** ${touched.join(", ")}`] : []),
    ...block("Commands", "sh", f.commands, f.commandsFile),
    ...block("Evidence", "", f.evidence, f.evidenceFile),
    ...line("Conclusion / DO-NOT-RETRY", f.conclusion),
    "",
    "---",
    `*issuekit · ${clean(f.agent)} · ${clean(f.head)} · ${clean(f.time)}*`,
  ].join("\n");
}

/** @param {string} flag */
const asFile = (flag) =>
  `pass the long output as a file with ${flag} (the issue carries the path and a short conclusion)`;

/** The contract's How far values: the stop labels (#151; "go live" is one of them, #201). */
const HOW_FAR_VALUES = Object.values(STOP_LABELS);
const HOW_FAR_MAX = Math.max(...HOW_FAR_VALUES.map((v) => v.length));

/** The body, attempt and prd kinds, in table order. */
export const BODY_KINDS = Object.freeze({
  contract: kind({
    mode: "body",
    whole: { lines: 20, chars: 4000 },
    heading: () => "",
    render: contractRender,
    guard: bodyGuard,
    fields: [
      field("what", "What", true, 3, 600),
      field("why", "Why", true, 1, 200),
      field("doneWhen", "Done when", true, 6, 1200, { list: true }),
      field("notInScope", "Not in scope", true, 2, 400),
      field("howFar", "How far", true, 1, HOW_FAR_MAX, { values: HOW_FAR_VALUES }),
      field("proof", "Proof", true, 2, 400),
      field("businessRules", "Business rules", true, 5, 1000, {
        list: true,
        form: { re: /^["“].*["”]$/, text: 'the owner\'s words in quotes, such as "keep it short"' },
      }),
    ],
  }),
  attempt: kind({
    mode: "append",
    whole: { lines: 20, chars: 3000 },
    wholeFix: `${asFile("--commands-file / --evidence-file")}, or shorten the fields`,
    heading: (f) =>
      `## 🔁 Attempt ${clean(f.n)} — ${RESULT_EMOJI[clean(f.result)] ?? "•"} ${clean(f.result).toUpperCase()}`,
    rule: attemptRule,
    render: attemptRender,
    guard: attemptGuard,
    fields: [
      field("n", "n", true, 1, 6, {
        heading: true,
        form: { re: /^[1-9]\d*$/, text: "the attempt number, such as 3" },
      }),
      field("result", "result", true, 1, 7, {
        values: ["failed", "fixed", "partial", "blocked"],
        heading: true,
      }),
      field("hypothesis", "Hypothesis", false, 2, 300),
      field("approach", "Approach", false, 2, 300),
      field("touched", "Touched", false, 8, 800, {
        list: true,
        form: { re: /^[^`\s]+$/, text: "a path with no space or backtick" },
      }),
      field("commands", "Commands", false, 5, 500, { fix: asFile("--commands-file") }),
      field("commandsFile", "Commands file", false, 1, 300, { saved: true }),
      field("evidence", "Evidence", false, 5, 500, { fix: asFile("--evidence-file") }),
      field("evidenceFile", "Evidence file", false, 1, 300, { saved: true }),
      field("conclusion", "Conclusion / DO-NOT-RETRY", true, 2, 300),
      field("agent", "agent", true, 1, 80),
      field("head", "head", true, 1, 40),
      field("time", "time", true, 1, 40),
    ],
  }),
  intake: kind({
    mode: "body",
    // 16 lines and 2000 characters, plus the `changes` label and its 8 lines (#331)
    whole: { lines: 25, chars: 3300 },
    heading: () => "",
    render: intakeRender,
    guard: bodyGuard,
    fields: [
      field("whatHappened", "What happened", true, 3, 500),
      field("expected", "Expected", false, 2, 300),
      field("steps", "Steps to reproduce", false, 6, 900, { list: true }),
      field("area", "Account / area", false, 1, 150),
      field("env", "Env", false, 1, 150),
      // What the issue changes, "<file or area> — <what>" (#331): issuekit new needs it in a
      // project session and refuses an issue only for CLAUDE.md, .gitignore or library entries.
      field("changes", "Changes", false, 8, 1200, { list: true }),
    ],
  }),
  prd: kind({
    mode: "replace",
    whole: { lines: 14, chars: 2500 },
    heading: (_f, issue) => `## 📄 PRD — #${issue}`,
    render: prdRender,
    fields: [
      field("prd", "PRD", true, 1, 200, {
        form: {
          // A project-relative POSIX path: segments of [A-Za-z0-9._-] joined by "/", no segment
          // "." or "..", ending in .md (so no leading /, no ~, no backslash, no drive letter).
          re: /^(?!(?:[^/]*\/)*\.\.?(?:\/|$))(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.md$/,
          text: 'the project-relative path of the PRD file, such as design/<slug>.md: folders and a name ending in .md, of letters, digits, ".", "_" or "-", joined by "/" (no ".." or "." folder, no leading / or ~, no backslash, no drive letter such as C:, no space or backtick)',
        },
      }),
      // 2009: ten entries of 200 characters and the nine line ends between them
      field("acceptance", "Acceptance", true, 10, 2009, {
        list: true,
        form: { re: /^.{1,200}$/u, text: "one line of at most 200 characters" },
      }),
    ],
  }),
});
