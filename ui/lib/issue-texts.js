/**
 * The texts the framework writes on a GitHub issue as records (issue #114): the Design
 * comment and the Plan comment, each carrying a hidden mark that names its kind, and the
 * one table of their size limits. Pure: no imports but JSDoc types, no file access, no
 * `process`, no gh. A text over a limit is refused with `{ error }`, never cut.
 */

/** @typedef {import("./types.js").DesignLines} DesignLines */
/** @typedef {import("./types.js").DesignRecord} DesignRecord */
/** @typedef {{ lines: number, chars: number }} Limit */

/** The proof template of the "Test and proof" line (#237), the only home of its words: the
 * Design fills it with a real run of the changed behaviour, not only unit tests. */
export const PROOF_TEMPLATE = "For this change, prove it works with ...";

/** The eight text lines of the Design template, in order. The slices are the ninth line.
 * The only home of the labels: ui/server/features/tasks/design-record.js re-exports it. A line
 * with a `template` must hold its words, filled (design-record.js checkDesign). */
export const DESIGN_LINES = Object.freeze(
  /** @type {ReadonlyArray<Readonly<{ id: keyof DesignLines, label: string, template?: string }>>} */ ([
    Object.freeze({ id: "ui", label: "UI" }),
    Object.freeze({ id: "api", label: "API" }),
    Object.freeze({ id: "server", label: "Server" }),
    Object.freeze({ id: "db", label: "DB" }),
    Object.freeze({ id: "external", label: "External" }),
    Object.freeze({ id: "deploy", label: "Deploy" }),
    Object.freeze({ id: "test", label: "Test and proof", template: PROOF_TEMPLATE }),
    Object.freeze({ id: "notDelivered", label: "Not delivered" }),
  ]),
);

/** The kinds of record comment, the only list. A later kind is added here only; its template
 * lives in ui/lib/issue-kinds.js (KINDS). `original` has no template: it marks the comment that
 * keeps an issue's original text when the contract replaces the body (issuekit-record.js). */
export const RECORD_KINDS = Object.freeze(
  /** @type {const} */ ([
    "design",
    "plan",
    "screening",
    "triage",
    "waiting",
    "qa",
    "review",
    "proof",
    "attempt",
    "contract",
    "intake",
    "prd",
    "original",
    "library",
  ]),
);

/**
 * The size limits, the only home of the numbers. A line limit counts non-blank lines only
 * (see `measure`). A Plan's line limit is `plan.whole.headLines` plus the number of slices
 * (one line per slice).
 */
export const LIMITS = Object.freeze({
  design: Object.freeze({
    line: Object.freeze({ lines: 3, chars: 400 }),
    sliceTitle: Object.freeze({ lines: 1, chars: 80 }),
    sliceText: Object.freeze({ lines: 3, chars: 400 }),
    whole: Object.freeze({ lines: 40, chars: 8000 }),
  }),
  plan: Object.freeze({
    whole: Object.freeze({ headLines: 2, chars: 4000 }),
  }),
});

// A `library` mark also names the repo and the file path of its record (#294).
const MARK_RE = /^<!-- issuekit:record kind=([a-z]+)(?: repo=(\S+) path=(\S+))? -->$/;

/** The hidden mark of the comment of one client library record (#294): found again by repo and
 * path. @param {string} repo owner/name @param {string} path repo-relative */
export const libraryMark = (repo, path) =>
  `<!-- issuekit:record kind=library repo=${repo} path=${path} -->`;

/** The repo and path of a `library` comment's mark, or null. @param {unknown} body
 * @returns {{ repo: string, path: string } | null} */
export function libraryMarkOf(body) {
  if (typeof body !== "string") return null;
  const m = MARK_RE.exec(body.trimStart().split("\n", 1)[0]?.trimEnd() ?? "");
  return m?.[1] === "library" && m[2] && m[3] ? { repo: m[2], path: m[3] } : null;
}

/** The hidden mark of a record comment of `kind`. @param {string} kind @returns {string} */
export function markOf(kind) {
  if (!RECORD_KINDS.includes(/** @type {any} */ (kind)))
    throw new TypeError(
      `markOf: "${kind}" is not a record kind. Use one of ${RECORD_KINDS.join(", ")}, or add it to RECORD_KINDS.`,
    );
  return `<!-- issuekit:record kind=${kind} -->`;
}

/**
 * The kind of a comment body whose first line is a record mark, or null (no mark, the
 * mark not on the first line, or an unknown kind).
 * @param {unknown} body @returns {string | null}
 */
export function kindOf(body) {
  if (typeof body !== "string") return null;
  const first = body.trimStart().split("\n", 1)[0]?.trimEnd() ?? "";
  const [, kind, repo] = MARK_RE.exec(first) ?? [];
  if (repo && kind !== "library") return null;
  return kind && RECORD_KINDS.includes(/** @type {any} */ (kind)) ? kind : null;
}

/** A text with Windows line endings (CRLF, lone CR) turned into LF, then trimmed.
 * @param {unknown} v */
export const clean = (v) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");

/**
 * The issue number for a heading: a positive integer, as a number or a digit string with
 * no leading zero. Anything else is a caller bug and throws, as `markOf` does for a kind.
 * @param {string} fn @param {unknown} issue @returns {string}
 */
export function issueOf(fn, issue) {
  const ok =
    (typeof issue === "number" && Number.isSafeInteger(issue) && issue > 0) ||
    (typeof issue === "string" && /^[1-9]\d*$/.test(issue));
  if (!ok)
    throw new TypeError(
      `${fn}: issue ${JSON.stringify(issue)} is not a positive integer. Pass the issue number, such as 114 or "114".`,
    );
  return String(issue);
}

/**
 * Lines and characters (code points) of a text. Blank lines are layout (the markdown
 * spacing between heading, list and slices), so only non-blank lines count toward a line
 * limit; the characters of every line count.
 * @param {string} text
 */
export const measure = (text) => ({
  lines: text.split("\n").filter((l) => l.trim() !== "").length,
  chars: [...text].length,
});

/**
 * One markdown list item: `marker` then the text, each continuation line indented by the
 * marker's width so GitHub keeps it inside the item (a blank line stays empty).
 * @param {string} marker @param {string} text
 */
export const item = (marker, text) => {
  const pad = " ".repeat(marker.length);
  return `${marker}${text.split("\n").join(`\n${pad}`).replace(/^ +$/gm, "")}`;
};

/** @typedef {{ title?: string, text?: string, together?: number[] }} SliceText */

/** The slices slice `s` can be built together with as saved on it; `[]` for a slice with no field.
 * @param {{ together?: number[] } | undefined} s @returns {number[]} */
export const togetherOf = (s) => (Array.isArray(s?.together) ? [...s.together] : []);

/**
 * The slices that slice `n` (1-based position) can be built together with, read two-way from the
 * whole list (slice 2 lists 3 → slice 3 shows 2), sorted. Read two-way so a Design measured
 * before its marks are mirrored renders the same text as the saved record.
 * @param {Array<SliceText | undefined>} slices @param {number} n @returns {number[]}
 */
export function togetherAt(slices, n) {
  const set = new Set(togetherOf(slices[n - 1]));
  slices.forEach((s, i) => {
    if (togetherOf(s).includes(n)) set.add(i + 1);
  });
  set.delete(n);
  return [...set].sort((a, b) => a - b);
}

/**
 * The mark of a slice in plain words, the only wording: "" for none, else "Can be built
 * together with slice 3." / "… slices 3 and 4." / "… slices 2, 3 and 4.".
 * @param {number[]} list @returns {string}
 */
export function togetherWords(list) {
  const last = list.at(-1);
  if (last === undefined) return "";
  const named =
    list.length === 1 ? `slice ${last}` : `slices ${list.slice(0, -1).join(", ")} and ${last}`;
  return `Can be built together with ${named}.`;
}

/** The mark of slice `n` of `slices`, or "". @param {Array<SliceText | undefined>} slices @param {number} n */
const markAt = (slices, n) => togetherWords(togetherAt(slices, n));

/** @typedef {import("./types.js").DesignKeep} DesignKeep */

/**
 * The "Decisions to keep" block (#76) in its published form: a blank line, the heading, a blank
 * line, one item per `client` entry `<sentence> — <why> (client)`; the text of an `internal` entry
 * never reaches the issue, only their count in one last item. No lines at all for none, so a
 * Design without it renders as before. @param {DesignKeep[] | undefined} keep @returns {string[]}
 */
function keepText(keep) {
  if (!Array.isArray(keep) || keep.length === 0) return [];
  const shown = keep.filter((k) => k?.audience === "client");
  const hidden = keep.length - shown.length;
  return [
    "",
    "**Decisions to keep**",
    "",
    ...shown.map((k) => item("- ", `${clean(k?.sentence)} — ${clean(k?.why)} (${k?.audience})`)),
    ...(hidden ? [`- and ${hidden} internal, kept in the project's internal library`] : []),
  ];
}

/**
 * @param {Partial<DesignLines>} lines @param {Array<SliceText>} slices
 * @param {number | string} issue @param {DesignKeep[]} [keep]
 */
function designText(lines, slices, issue, keep) {
  return [
    markOf("design"),
    `## 🔬 DESIGN — #${issue}`,
    "",
    ...DESIGN_LINES.map(({ id, label }) => item("- ", `**${label}:** ${clean(lines?.[id])}`)),
    "",
    "**Slices**",
    "",
    ...slices.map((s, i) => {
      const mark = markAt(slices, i + 1);
      const text = `**${clean(s?.title)}**: ${clean(s?.text)}`;
      return item(`${i + 1}. `, mark ? `${text}\n${mark}` : text);
    }),
    ...keepText(keep),
  ].join("\n");
}

/** @param {Array<SliceText>} slices @param {number | string} issue */
function planText(slices, issue) {
  return [
    markOf("plan"),
    `## 📋 PLAN — #${issue}`,
    "",
    ...slices.map((s, i) => {
      const mark = markAt(slices, i + 1);
      return item(`${i + 1}. `, mark ? `${clean(s?.title)} — ${mark}` : clean(s?.title));
    }),
  ].join("\n");
}

/**
 * The text of the Design comment: mark, heading, the eight lines, the slices; a slice built
 * together with others carries one more line in its item (`togetherWords`); then, only when the
 * record has some, the decisions to keep (`keepText`). No done state, no ticks, no dates.
 * @param {DesignRecord} record @param {{ issue: number | string }} opts @returns {string}
 */
export function renderDesign(record, { issue }) {
  return designText(record.lines, record.slices, issueOf("renderDesign", issue), record.keep);
}

/**
 * The text of the Plan comment: mark, heading, one line per slice title, with the slice's
 * `together` mark after a dash on the same line when it has one. No ticks: the comment is
 * re-rendered whole from the record, so a finished slice keeps its mark.
 * @param {DesignRecord} record @param {{ issue: number | string }} opts @returns {string}
 */
export function renderPlan(record, { issue }) {
  return planText(record.slices, issueOf("renderPlan", issue));
}

/** The comment delimiters a text may not hold: an unclosed `<!--` hides the rest of the
 * comment on GitHub, and a `-->` could close a comment the text opens. */
const COMMENT_MARKS = Object.freeze(["<!--", "-->"]);

/**
 * The refusal for `what` measured against `limit`, or null when it fits.
 * @param {string} what @param {string} text @param {Limit} limit @param {string} fix
 */
export function over(what, text, limit, fix) {
  const m = measure(text);
  if (m.lines > limit.lines)
    return `${what} is ${m.lines} lines long, over the limit of ${limit.lines}: ${fix}; nothing is cut.`;
  if (m.chars > limit.chars)
    return `${what} is ${m.chars} characters long, over the limit of ${limit.chars}: ${fix}; nothing is cut.`;
  return null;
}

/**
 * The refusal for one written field: a `<!--` or `-->` in it first (nothing is escaped),
 * then its size limit; `fix` says what to do when it is too long.
 * @param {string} what @param {string} text @param {Limit} limit @param {string} [fix]
 */
export function fieldError(what, text, limit, fix = "shorten it") {
  const mark = COMMENT_MARKS.find((c) => text.includes(c));
  if (mark)
    return `${what} contains "${mark}": remove it (an unclosed "<!--" hides the rest of the comment on GitHub); nothing is escaped or cut.`;
  return over(what, text, limit, fix);
}

/** @typedef {import("./issue-kinds.js").FieldSpec} FieldSpec */
/** @typedef {import("./issue-kinds.js").KindSpec} KindSpec */

/**
 * One field of a record kind (ui/lib/issue-kinds.js), frozen.
 * @param {string} name @param {string} label @param {boolean} required @param {number} lines
 * @param {number} chars
 * @param {{ values?: string[], list?: boolean, heading?: boolean, form?: { re: RegExp, text: string }, fix?: string, saved?: boolean }} [extra]
 * @returns {FieldSpec}
 */
export const field = (name, label, required, lines, chars, extra = {}) =>
  Object.freeze({
    name,
    label,
    required,
    lines,
    chars,
    ...extra,
    ...(extra.values ? { values: Object.freeze([...extra.values]) } : {}),
    ...(extra.form ? { form: Object.freeze({ ...extra.form }) } : {}),
  });

/** One record kind, frozen. @param {Omit<KindSpec, "fields" | "whole"> & { fields: FieldSpec[], whole: Limit }} k
 * @returns {KindSpec} */
export const kind = (k) =>
  Object.freeze({ ...k, whole: Object.freeze(k.whole), fields: Object.freeze(k.fields) });

/** A value counts as given unless it is null, undefined, a blank text or an empty list; a
 * value of another type is given (and refused by its field check). @param {unknown} v */
export const given = (v) =>
  Array.isArray(v) ? v.length > 0 : v != null && (typeof v !== "string" || clean(v) !== "");

/** @param {Partial<DesignLines>} lines */
function lineError(lines) {
  for (const { id, label } of DESIGN_LINES) {
    const e = fieldError(`the line "${label}"`, clean(lines?.[id]), LIMITS.design.line);
    if (e) return e;
  }
  return null;
}

/** @param {Array<{ title?: string, text?: string }>} slices */
function sliceError(slices) {
  const { sliceTitle, sliceText } = LIMITS.design;
  for (const [i, s] of slices.entries()) {
    const n = i + 1;
    const e =
      fieldError(`slice ${n} title`, clean(s?.title), sliceTitle) ??
      fieldError(`slice ${n} text`, clean(s?.text), sliceText);
    if (e) return e;
  }
  return null;
}

/**
 * Refuses a Design whose text does not fit: a line, a slice title or a slice text over its
 * limit, a text holding `<!--` or `-->`, or the rendered Design or Plan over its whole
 * limit. The `together` marks are part of the rendered texts, so their words count toward the
 * whole Design and whole Plan limits (not toward a slice text's limit). The decisions to keep
 * (`opts.keep`, each entry already checked by design-record.keep.js) count the same way: their
 * block is part of the rendered Design, so it counts toward the whole Design limit only. Never
 * truncates or escapes. `issue` only sizes the heading (default 1, as small
 * as an issue number gets); a given `issue` that is not a positive integer throws.
 * @param {Partial<DesignLines>} lines @param {Array<SliceText>} slices
 * @param {{ issue?: number | string, keep?: DesignKeep[] }} [opts] @returns {{ error?: string }}
 */
export function checkDesignText(lines, slices, opts = {}) {
  const list = Array.isArray(slices) ? slices : [];
  const issue = issueOf("checkDesignText", opts.issue ?? 1);
  const fix = opts.keep?.length
    ? "shorten the lines, the slices or the decisions to keep"
    : "shorten the lines or the slices";
  const plan = { lines: LIMITS.plan.whole.headLines + list.length, chars: LIMITS.plan.whole.chars };
  const error =
    lineError(lines) ??
    sliceError(list) ??
    over(
      "the rendered Design",
      designText(lines, list, issue, opts.keep),
      LIMITS.design.whole,
      fix,
    ) ??
    over("the rendered Plan", planText(list, issue), plan, "shorten the slice titles");
  return error ? { error } : {};
}
