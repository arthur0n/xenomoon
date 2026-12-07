// Pure rules behind the React approval cards (permission, ask, form): plain data in, plain data
// out, no DOM and no React. Mirrors ui/client/features/approvals/approvals.js and form.js; the
// cards hold their draft in component state and call these.
import { VERB_KIND, stripEnvPrefix } from "../../../../client/core/format.js";

/** @typedef {import("../../../../lib/types.js").ToolInput} ToolInput */
/** @typedef {import("../../../../lib/types.js").Question} Question */
/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {string | boolean | string[]} FieldDraft - checkbox: boolean; select/multiselect: picks; else text */
/** @typedef {string | number | boolean | string[]} FieldValue */

/** A code point that clearly ends a path: whitespace or a shell/punctuation separator. */
const SEPARATOR = /^[\s"'`:;,()|&<>=[\]{}]$/u;

/** Start/end of text (undefined) or a separator; anything else may continue a name.
 * @param {string | undefined} c one whole code point @returns {boolean} */
const isSeparator = (c) => c === undefined || SEPARATOR.test(c);

/** The whole code point ending just before `i` (a surrogate pair is one).
 * @param {string} t @param {number} i @returns {string | undefined} */
function codePointBefore(t, i) {
  if (i === 0) return undefined;
  const low = t.charCodeAt(i - 1);
  const pair = low >= 0xdc00 && low <= 0xdfff && i >= 2 && t.charCodeAt(i - 2) >= 0xd800;
  return pair && t.charCodeAt(i - 2) <= 0xdbff ? t.slice(i - 2, i) : t[i - 1];
}

/** The whole code point starting at `i`. @param {string} t @param {number} i
 * @returns {string | undefined} */
const codePointAt = (t, i) =>
  i < t.length ? String.fromCodePoint(/** @type {number} */ (t.codePointAt(i))) : undefined;

/** The project folder cut out of a text, only where it is clearly the whole path. Rule: the
 * folder is cut only when the code point before it is start of text, whitespace or a separator,
 * and the one after is end of text, whitespace, a separator (→ ".") or `/` (`<dir>/` → "").
 * Anything else (letters of any script, digits, marks, emoji, `-_.~+@%\*?$`) keeps the text in
 * full. A trailing `/` on the folder is ignored; the folder `/` shortens nothing.
 * @param {string | undefined} t @param {string | undefined} projectDir @returns {string} */
export function shortenPath(t, projectDir) {
  const dir = projectDir?.replace(/\/+$/, "");
  if (!dir || !t) return t ?? "";
  let out = "";
  let from = 0;
  for (let at = t.indexOf(dir); at !== -1; ) {
    const end = at + dir.length;
    const next = codePointAt(t, end);
    const leftOk = isSeparator(codePointBefore(t, at));
    if (leftOk && next === "/") {
      out += t.slice(from, at);
      from = end + 1;
    } else if (leftOk && isSeparator(next)) {
      out += t.slice(from, at) + ".";
      from = end;
    }
    at = t.indexOf(dir, Math.max(from, at + 1));
  }
  return out + t.slice(from);
}

/** The command line and verb-pill kind of a permission card (approvals.js:90-100).
 * @param {string} toolName @param {ToolInput | undefined} input @param {string} [projectDir]
 * @returns {{ cmd: string, kind: string }} */
export function permissionView(toolName, input, projectDir) {
  const raw = input?.command
    ? stripEnvPrefix(input.command)
    : (input?.file_path ?? JSON.stringify(input ?? {}).slice(0, 200));
  return { cmd: shortenPath(raw, projectDir), kind: VERB_KIND[toolName] ?? "task" };
}

/** The text of a pointer mini in the right panel (ask: approvals.js:219; form and design:
 * form.js:150 with the mini title of form.js:128 and design.js:241). A permission mini has none.
 * @param {import("../../../../client/core/store.js").Approval} a @returns {string} */
export function miniText(a) {
  if (a.kind === "ask") return `❓ ${a.questions?.[0]?.question?.slice(0, 60) ?? "question"}`;
  if (a.kind === "form") return `📋 ${(a.form?.title ?? "form").slice(0, 60)}`;
  if (a.kind === "design") {
    const d = a.design;
    return `📋 ${(d ? `#${d.issue} · ${d.title}` : "design").slice(0, 60)}`;
  }
  return "";
}

/** An ask option's label, string or `{label}` (approvals.js:168).
 * @param {NonNullable<Question["options"]>[number]} opt @returns {string} */
export const optionLabel = (opt) => (typeof opt === "string" ? opt : opt.label);

/** One click on an option: multi toggles membership, single replaces the pick.
 * @param {string[]} picks @param {string} label @param {boolean} [multi] @returns {string[]} */
export function togglePick(picks, label, multi) {
  if (!multi) return [label];
  return picks.includes(label) ? picks.filter((p) => p !== label) : [...picks, label];
}

/** The ask card's picks after a click on `label` of question `qi`.
 * @param {string[][]} picks @param {Question[]} questions @param {number} qi @param {string} label
 * @returns {string[][]} */
export const toggleAskPick = (picks, questions, qi, label) =>
  questions.map((q, i) =>
    i === qi ? togglePick(picks[i] ?? [], label, q.multiSelect) : (picks[i] ?? []),
  );

/** The reply `answers` (approvals.js:198-206): own answer trimmed, else picks joined, else "".
 * @param {Question[]} questions @param {string[][]} picks @param {string[]} own
 * @returns {Record<string, string>} */
export function askAnswers(questions, picks, own) {
  /** @type {Record<string, string>} */
  const answers = {};
  questions.forEach((q, qi) => {
    const custom = own[qi]?.trim() ?? "";
    answers[q.question] = custom || (picks[qi] ?? []).join(", ") || "";
  });
  return answers;
}

/** HTML "valid floating-point number": what `<input type="number">` keeps as its value. */
const VALID_FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/** The starting draft per field id (form.js:36, 48-51, 84); note fields have none. A number
 * default the number input would reject starts empty, as the browser shows it.
 * @param {FormField[]} fields @returns {Record<string, FieldDraft>} */
export function formInitial(fields) {
  /** @type {Record<string, FieldDraft>} */
  const draft = {};
  for (const f of fields) {
    if (f.type === "note") continue;
    if (f.type === "checkbox") draft[f.id] = f.value === true;
    else if (f.type === "select" || f.type === "multiselect") {
      const initial = Array.isArray(f.value) ? f.value : f.value != null ? [f.value] : [];
      // A Set, like form.js:48-51: a default picked twice is one pick, first order kept.
      const picks = [...new Set(initial.map(String))];
      draft[f.id] = picks.filter((v) => (f.options ?? []).some((o) => o.label === v));
    } else {
      const v = f.value != null ? String(f.value) : "";
      draft[f.id] = f.type === "number" && !VALID_FLOAT.test(v) ? "" : v;
    }
  }
  return draft;
}

/** A field's value as form.js's readers give it (form.js:40, 76, 90-93).
 * @param {FormField} f @param {FieldDraft | undefined} d @returns {FieldValue} */
function readField(f, d) {
  if (f.type === "checkbox") return d === true;
  if (f.type === "select" || f.type === "multiselect") {
    const picks = Array.isArray(d) ? d : [];
    return f.type === "multiselect" ? [...picks] : (picks[0] ?? "");
  }
  const v = typeof d === "string" ? d.trim() : "";
  return f.type === "number" && v !== "" ? Number(v) : v;
}

/** Ids of required fields with no value (form.js:103-107).
 * @param {FormField[]} fields @param {Record<string, FieldDraft>} draft @returns {string[]} */
export const formMissing = (fields, draft) =>
  fields
    .filter((f) => {
      if (f.type === "note" || !f.required) return false;
      const v = readField(f, draft[f.id]);
      return v === "" || v === false || (Array.isArray(v) && !v.length);
    })
    .map((f) => f.id);

/** The reply `values` (form.js:115-118); note fields never appear.
 * @param {FormField[]} fields @param {Record<string, FieldDraft>} draft
 * @returns {Record<string, FieldValue>} */
export function formValues(fields, draft) {
  /** @type {Record<string, FieldValue>} */
  const values = {};
  for (const f of fields) if (f.type !== "note") values[f.id] = readField(f, draft[f.id]);
  return values;
}
