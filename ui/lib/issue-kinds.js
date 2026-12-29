/**
 * The templates of the record texts an agent leaves on an issue (issue #114): the agent
 * gives FIELDS, this file builds the text, so the agent cannot change the template. One
 * frozen table `KINDS`: per kind its fields with their limits, its whole-text limit and its
 * mode. A text over a limit is refused with `{ error }`, never cut. The gate-read kinds live
 * in ./issue-kinds.gate.js; the intake and contract bodies, the prd and the attempt in
 * ./issue-kinds.body.js. Pure:
 * no fs, no `process`, no imports from ui/server.
 */

import {
  RECORD_KINDS,
  clean,
  field,
  fieldError,
  given,
  issueOf,
  item,
  kind,
  markOf,
  over,
} from "./issue-texts.js";
import { EVIDENCE, GATE_KINDS, savedPathForm } from "./issue-kinds.gate.js";
import { BODY_KINDS } from "./issue-kinds.body.js";

/** @typedef {import("./issue-texts.js").Limit} Limit */
/**
 * One field of a kind. `list`: the value is an array of one-line entries, each rendered as
 * a nested list item, and `lines` caps the entries. `heading`: the value goes into the
 * heading, not into the list. `values`: the only values allowed. `form`: the shape a text (or
 * each list entry) must have, with the words that name it in a refusal. `fix`: what a
 * refusal of a too-long text says to do (default "shorten it"). `saved`: the value is a
 * saved-evidence path of the record's issue (`savedPathForm`), not a free `form`.
 * @typedef {Readonly<{ name: string, label: string, required: boolean, lines: number,
 *   chars: number, values?: ReadonlyArray<string>, list?: boolean, heading?: boolean,
 *   form?: Readonly<{ re: RegExp, text: string }>, fix?: string, saved?: boolean }>} FieldSpec
 */
/** @typedef {Readonly<Record<string, unknown>>} Fields */
/**
 * One kind. `mode`: `replace` = one comment per issue, replaced in place; `append` = a new
 * comment each time; `body` = the body of the issue itself. `heading` builds the heading
 * line; `rule` (optional) is a check across fields; `render` (optional) replaces the default
 * text for a kind whose heading and marker lines are fixed by other code (null: the default
 * text). `guard` (optional): the refusal of a field text that could forge a line other code
 * reads, or null. `wholeFix`: what a refusal of the whole text says to do.
 * @typedef {Readonly<{ mode: "replace" | "append" | "body", whole: Limit,
 *   fields: ReadonlyArray<FieldSpec>, heading: (f: Fields, issue: string) => string,
 *   rule?: (f: Fields) => string | null,
 *   render?: (kind: string, spec: KindSpec, f: Fields, issue: string) => string | null,
 *   guard?: (what: string, text: string, fs: FieldSpec) => string | null,
 *   wholeFix?: string }>} KindSpec
 */

const YES_NO = ["yes", "no"];
/** One fact a Direction question rests on (#213): the questions, the fact, its verdict, where read. */
const FACT_FORM = "`Q<n>[,Q<n>]: <fact> — holds|wrong|not found — <where read>`";
const FACT = {
  re: /^Q\d+(,Q\d+)*: \S.* — (holds|wrong|not found) — \S.*$/,
  text: FACT_FORM,
};
const NEEDS_INFO = "needs information";
const WAITING_OWNER = "waiting for the owner";

/** @param {string} s */
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** @param {Fields} f */
function waitingRule(f) {
  const has = (/** @type {string} */ n) => given(f[n]);
  if (f.state === NEEDS_INFO) {
    if (has("decision") || has("missing"))
      return `state "${NEEDS_INFO}" takes established and needed, not decision or missing: remove them, or set state to "${WAITING_OWNER}"`;
    if (!has("established") || !has("needed"))
      return `state "${NEEDS_INFO}" needs both established and needed: give what was established so far and the specific questions`;
    return null;
  }
  if (has("established") || has("needed"))
    return `state "${WAITING_OWNER}" takes decision or missing, not established or needed: remove them, or set state to "${NEEDS_INFO}"`;
  if (has("decision") === has("missing"))
    return `state "${WAITING_OWNER}" takes exactly one of decision or missing: give one named decision with its options, or one named missing thing`;
  return null;
}

/** The Triage record's `cause` (#319): whether a bug's cause is found. */
export const CAUSE_VALUES = ["found", "not found"];

/** A cause marked found has its root cause written (#319). @param {Fields} f */
const triageRule = (f) =>
  f.cause === "found" && !given(f.rootCause)
    ? 'cause "found" needs the root cause: write it in rootCause, or set cause to "not found"'
    : null;

/** The one table of the record templates. A later kind is added here as data. */
export const KINDS = Object.freeze({
  screening: kind({
    mode: "replace",
    whole: { lines: 8, chars: 1500 },
    heading: (_f, issue) => `## 🧭 Screening — #${issue}`,
    fields: [
      field("duplicate", "Duplicate", true, 1, 3, { values: YES_NO }),
      field("searched", "Searched", true, 2, 500),
      field("kind", "Kind", true, 1, 9, { values: ["bug", "behaviour"] }),
      field("fitsOneIssue", "Fits one issue", true, 1, 3, { values: YES_NO }),
      field("missing", "Missing", false, 2, 800),
    ],
  }),
  triage: kind({
    mode: "replace",
    whole: { lines: 43, chars: 7200 },
    heading: (f) => `## 🔍 Triage — ${clean(f.summary)}`,
    rule: triageRule,
    fields: [
      field("summary", "Summary", true, 1, 150, { heading: true }),
      field("severity", "Severity", true, 1, 8, { values: ["critical", "high", "medium", "low"] }),
      field("area", "Area", true, 1, 70),
      field("confidence", "Confidence", true, 1, 6, { values: ["high", "medium", "low"] }),
      field("symptom", "Symptom", false, 2, 400),
      field("existsToday", "Exists today", false, 9, 900, { list: true }),
      field("alreadyBuilt", "Already built", false, 1, 200),
      field("report", "Report", false, 1, 200),
      field("rootCause", "Root cause", false, 2, 800),
      // A bug's cause (#319): the tasks tool opens Direction on the bug route only when it says found.
      field("cause", "Cause", false, 1, 9, { values: CAUSE_VALUES }),
      field("regression", "Regression", false, 1, 200),
      field("deeperProblem", "Deeper problem", false, 1, 200),
      field("productQuestions", "Product questions", false, 5, 1200, { list: true }),
      field("record", "RECORD", false, 1, 200),
      field("needsFromReporter", "Needs from reporter", false, 2, 300),
      field("factCheck", "Fact check", false, 8, 1600, {
        list: true,
        form: FACT,
        fix: `keep the 8 facts the first questions rest on, each as ${FACT_FORM}`,
      }),
      EVIDENCE,
    ],
  }),
  waiting: kind({
    mode: "append",
    whole: { lines: 12, chars: 3000 },
    heading: (f, issue) => `## ⏳ ${capital(clean(f.state))} — #${issue}`,
    rule: waitingRule,
    fields: [
      field("state", "State", true, 1, 21, { values: [NEEDS_INFO, WAITING_OWNER] }),
      field("established", "What we established so far", false, 4, 800, { list: true }),
      field("needed", "What we still need from you", false, 4, 800, { list: true }),
      field("decision", "Decision", false, 3, 600),
      field("missing", "Missing", false, 2, 400),
      EVIDENCE,
    ],
  }),
  ...GATE_KINDS,
  ...BODY_KINDS,
});

/** @param {string} k @returns {KindSpec | undefined} */
const specOf = (k) => /** @type {Record<string, KindSpec>} */ (KINDS)[k];

/** The mode of `kind`: `replace`, `append` or `body`. @param {string} k */
export function modeOf(k) {
  const spec = specOf(k);
  if (!spec)
    throw new TypeError(
      `modeOf: "${k}" has no template. Use one of ${Object.keys(KINDS).join(", ")}.`,
    );
  return spec.mode;
}

/** The rendered list item of one given field; the evidence path in backticks.
 * @param {FieldSpec} fs @param {unknown} v */
function fieldItem(fs, v) {
  const label = `**${fs.label}:**`;
  if (fs === EVIDENCE) return item("- ", `${label} \`${clean(v)}\``);
  if (Array.isArray(v))
    return item("- ", `${label}\n${v.map((e) => item("- ", clean(e))).join("\n")}`);
  return item("- ", `${label} ${clean(v)}`);
}

/** The default text: mark, heading, one list item per given field.
 * @param {string} k @param {KindSpec} spec @param {Fields} f @param {string} issue */
function defaultRender(k, spec, f, issue) {
  const items = spec.fields.filter((fs) => !fs.heading && given(f[fs.name]));
  return [
    markOf(k),
    spec.heading(f, issue),
    "",
    ...items.map((fs) => fieldItem(fs, f[fs.name])),
  ].join("\n");
}

/** The text of a kind: its own render, or the default text.
 * @param {string} k @param {KindSpec} spec @param {Fields} f @param {string} issue */
const textOf = (k, spec, f, issue) =>
  spec.render?.(k, spec, f, issue) ?? defaultRender(k, spec, f, issue);

/** The fields of a kind, for an error text. @param {KindSpec} spec */
export const fieldList = (spec) =>
  spec.fields
    .map(
      (fs) =>
        `${fs.name}${fs.required ? "" : " (optional)"}${fs.values ? ` [${fs.values.join(" | ")}]` : ""}${fs.list ? " (list)" : ""}`,
    )
    .join(", ");

/** The form a field's text must have on issue `issue` of `repo`, or undefined.
 * @param {FieldSpec} fs @param {string} issue @param {string} [repo] */
export const formOf = (fs, issue, repo) => (fs.saved ? savedPathForm(issue, repo) : fs.form);

/** @param {unknown} v */
const cleanValue = (v) =>
  typeof v === "string"
    ? clean(v)
    : Array.isArray(v)
      ? /** @type {unknown[]} */ (v).map((e) => (typeof e === "string" ? clean(e) : e))
      : v;

/**
 * The ONE normalisation of a record's fields: every text value and every text entry of a list
 * cleaned (CRLF → LF, trimmed); any other value as it is (its field check refuses it).
 * checkRecord and renderRecord call it once, up front, so the field checks, the rules, the
 * guards and the renderers all see the same values.
 * @param {Fields} f @returns {Fields}
 */
export const cleanFields = (f) =>
  Object.freeze(Object.fromEntries(Object.entries(f).map(([n, v]) => [n, cleanValue(v)])));

/** The refusal of a text that is not of its form, or null.
 * @param {string} what @param {string} text @param {FieldSpec["form"]} form */
const formError = (what, text, form) =>
  form && !form.re.test(text)
    ? `${what} is "${text.slice(0, 80)}", not ${form.text}: write it as ${form.text}`
    : null;

/** A fence line (three or more backticks or tildes after optional spaces): in a list item it
 * opens a code block that can swallow the rest of the comment on GitHub. */
const FENCE_LINE = /^\s*(`{3,}|~{3,})/;

/** The refusal of a field text with a fence line, for every kind, or null.
 * @param {string} what @param {string} text @param {KindSpec} spec @param {FieldSpec} fs */
function fenceError(what, text, spec, fs) {
  if (!text.split("\n").some((l) => FENCE_LINE.test(l))) return null;
  const takesFile = spec.fields.some((f) => f === EVIDENCE || f.name === "evidenceFile");
  const flag = fs.name === "commands" ? "--commands-file" : "--evidence-file";
  const fix = takesFile
    ? `remove it, and move code output to a file passed with ${flag}`
    : "remove it (this record takes no code block)";
  return `${what} has a fence line (\`\`\` or ~~~), which can swallow the rest of the text on GitHub: ${fix}`;
}

/** The text a list field is measured as, or the refusal of its shape.
 * @param {string} what @param {unknown} v @param {FieldSpec} fs @param {FieldSpec["form"]} form
 * @returns {{ text: string } | { error: string }} */
function listText(what, v, fs, form) {
  if (!Array.isArray(v))
    return { error: `${what} must be a list of one-line texts: pass an array` };
  for (const [i, e] of v.entries()) {
    const c = typeof e === "string" ? clean(e) : "";
    if (c === "")
      return { error: `${what} entry ${i + 1} is empty or not a text: remove it or write it` };
    if (c.includes("\n"))
      return { error: `${what} entry ${i + 1} is more than one line: make each entry one line` };
    const f = formError(`${what} entry ${i + 1}`, c, form);
    if (f) return { error: f };
  }
  return { text: v.map(clean).join("\n") };
}

/** The refusal of one given field, or null.
 * @param {string} k @param {KindSpec} spec @param {FieldSpec} fs @param {unknown} v
 * @param {{ issue: string, repo?: string }} at */
function checkField(k, spec, fs, v, at) {
  const what = `${k}: the field "${fs.name}"`;
  const form = formOf(fs, at.issue, at.repo);
  let text;
  if (fs.list) {
    const r = listText(what, v, fs, form);
    if ("error" in r) return r.error;
    text = r.text;
  } else {
    if (typeof v !== "string") return `${what} must be a text: pass a string`;
    text = clean(v);
    if (fs.values && !fs.values.includes(text))
      return `${what} is "${text}", not one of ${fs.values.join(" | ")}: use one of them`;
  }
  const e =
    fenceError(what, text, spec, fs) ??
    spec.guard?.(what, text, fs) ??
    (fs.list ? null : formError(what, text, form)) ??
    fieldError(what, text, fs, fs.fix);
  if (e) return e;
  if (
    !fs.heading &&
    fieldItem(fs, v)
      .split("\n")
      .some((l) => l.startsWith("#"))
  )
    return `${what} has a line that would start a heading outside its list item: remove the "#" at its start`;
  return null;
}

/** @param {string} k @param {KindSpec} spec @param {Fields} f
 * @param {{ issue: string, repo?: string }} at */
function fieldsError(k, spec, f, at) {
  const names = spec.fields.map((fs) => fs.name);
  const unknown = Object.keys(f).find((n) => !names.includes(n));
  if (unknown) return `${k}: "${unknown}" is not a field of ${k}: remove it or use a listed field`;
  for (const fs of spec.fields) {
    if (!given(f[fs.name])) {
      if (fs.required) return `${k}: the required field "${fs.name}" is missing: give it`;
      continue;
    }
    const e = checkField(k, spec, fs, f[fs.name], at);
    if (e) return e;
  }
  const r = spec.rule?.(f);
  return r ? `${k}: ${r}` : null;
}

/**
 * Refuses fields that do not make a valid text of `kind`: an unknown kind or field, a
 * missing required field, a value outside its allowed values, a field over its lines or
 * characters, `<!--`/`-->` in a field, a field line that would leave its list item as a
 * heading, a broken rule across fields, or the rendered text over the kind's limit. Never
 * cuts or escapes. Every value is cleaned once (`cleanFields`) before any check. An `issue`
 * that is not a positive integer throws (a caller bug). `repo` (owner/name): a saved-evidence
 * path must lie in that repository's folder (`savedPathForm`); a `repo` with no folder throws.
 * @param {string} k @param {unknown} fields @param {{ issue: number | string, repo?: string }} opts
 * @returns {{ error?: string }}
 */
export function checkRecord(k, fields, { issue, repo }) {
  const n = issueOf("checkRecord", issue);
  if (repo !== undefined) savedPathForm(n, repo);
  const spec = specOf(k);
  if (!spec) {
    const known = RECORD_KINDS.includes(/** @type {any} */ (k));
    const fix = known
      ? "add its template to KINDS in ui/lib/issue-kinds.js"
      : `use one of ${Object.keys(KINDS).join(", ")}`;
    return { error: `"${k}" has no template: ${fix}.` };
  }
  if (fields === null || typeof fields !== "object" || Array.isArray(fields))
    return {
      error: `${k}: the fields must be an object of name → value: pass one. Fields of ${k}: ${fieldList(spec)}.`,
    };
  const f = cleanFields(/** @type {Fields} */ (fields));
  const error =
    fieldsError(k, spec, f, { issue: n, ...(repo === undefined ? {} : { repo }) }) ??
    over(
      `${k}: the rendered text`,
      textOf(k, spec, f, n),
      spec.whole,
      spec.wholeFix ?? "shorten the fields",
    );
  return error ? { error: `${error} Fields of ${k}: ${fieldList(spec)}.` } : {};
}

/**
 * The text of a record of `kind`: its own render, or the mark, the heading, then each given
 * field as its own list item, from the cleaned fields (`cleanFields`). Throws on fields
 * `checkRecord` refuses; callers check first.
 * @param {string} k @param {Fields} fields @param {{ issue: number | string, repo?: string }} opts
 * @returns {string}
 */
export function renderRecord(k, fields, opts) {
  const { error } = checkRecord(k, fields, opts);
  if (error) throw new TypeError(`renderRecord: ${error}`);
  const spec = /** @type {KindSpec} */ (specOf(k));
  return textOf(k, spec, cleanFields(fields), issueOf("renderRecord", opts.issue));
}
