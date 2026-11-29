/**
 * Two record kinds of ui/lib/issue-kinds.js (issue #114) whose text other code reads by its
 * own rules: `contract`, the BODY of an issue (plugin/docs/flow/contract.md "The shape"; its
 * "How far" line is read by ui/server/cli/how-far.js `readHowFar`), and `attempt`, the attempt
 * comment (its marker and heading are read by ui/server/cli/issuekit-show.js `isAttempt` and
 * `resultOf`). Pure: no fs, no `process`, no imports from ui/server.
 */

import { clean, field, given, kind, markOf } from "./issue-texts.js";
import { forgedLine } from "./issue-kinds.gate.js";

/** @typedef {import("./issue-kinds.js").KindSpec} KindSpec */
/** @typedef {import("./issue-kinds.js").Fields} Fields */

/** A line the "How far" reader would take as its label (how-far.js LABEL_LINE: optional
 * bullet, optional bold, any case and spacing). */
const HOW_FAR_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?\s*how\s+far\s*(?:\*\*)?\s*:/i;
const CONFIRMED = ", as the owner confirmed";
const LIST_JOIN = "; ";

/** The refusal of a contract field line that could add a "How far" line or start a heading, or
 * null (a fence line is refused for every kind by checkField in ./issue-kinds.js).
 * @type {NonNullable<KindSpec["guard"]>} */
function contractGuard(what, text) {
  for (const line of text.split("\n")) {
    if (HOW_FAR_LINE.test(line))
      return `${what} has a line that reads as a "How far:" line, and code reads only one: reword it so it does not start with "How far:"`;
    if (line.trimStart().startsWith("#"))
      return `${what} has a line starting with "#", which would start a heading inside the contract: remove the "#"`;
  }
  return null;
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

/** The body and attempt kinds, in table order. */
export const BODY_KINDS = Object.freeze({
  contract: kind({
    mode: "body",
    whole: { lines: 20, chars: 4000 },
    heading: () => "",
    render: contractRender,
    guard: contractGuard,
    fields: [
      field("what", "What", true, 3, 600),
      field("why", "Why", true, 1, 200),
      field("doneWhen", "Done when", true, 6, 1200, { list: true }),
      field("notInScope", "Not in scope", true, 2, 400),
      field("howFar", "How far", true, 1, 19, {
        values: ["pull request opened", "merged", "deployed"],
      }),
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
});
