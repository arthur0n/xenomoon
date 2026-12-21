// The text of a new record and its checks (#76), moved out of record-ops.js so a pure caller (the
// Design's decisions to keep) refuses at approval what createRecord would refuse at write time:
// one renderer, one check. No file access here.
import { formatScalar, formatValue, parseFrontmatter } from "../../../lib/frontmatter.js";
import { yamlProblems } from "../../../lib/frontmatter-yaml.js";
import { AUDIENCE_KEY, RECORD_STATUSES, bodyProblems, fieldProblems } from "../../../lib/records.js"; // prettier-ignore
import { roundTripProblems } from "./library-write-check.js";

/** A kind or slug: kebab-case, so a reference never leaves its root. */
export const KEBAB = /^[a-z0-9][a-z0-9-]*$/;

/** @typedef {{ why?: string, context?: string, rejected?: string, consequences?: string }} Body */
/** @typedef {{ kind: string, slug: string, description: string, title?: string, tags?: string[],
 *   status?: string, audience?: string, sections?: Body }} NewRecord */

/**
 * The strict field + body problems of one record's complete text, each prefixed with its name.
 * @param {string} label @param {string} text @param {string} [folder]  its kind folder, when known
 */
export function strictProblems(label, text, folder) {
  const { data, body } = parseFrontmatter(text);
  const problems = data
    ? [
        ...fieldProblems(data, { strict: true, folder }),
        ...bodyProblems(body),
        ...yamlProblems(text, data),
      ]
    : ["no frontmatter"];
  return problems.map((p) => `${label}: ${p}`);
}

/** The refusal text of `what` when any problem is listed, else null.
 * @param {string} what @param {string[]} problems */
export const problemsText = (what, problems) =>
  problems.length ? `${what} — nothing written; fix these first:\n  ${problems.join("\n  ")}` : null; // prettier-ignore

/** The sections after the decision line: Why, Context (only when given), Rejected, Consequences;
 * an absent section is an empty heading. @param {Body} b */
function bodySectionsText(b) {
  /** @type {[string, string | undefined][]} */
  const parts = [
    ["## Why", b.why],
    ["## Rejected", b.rejected],
    ["## Consequences", b.consequences],
  ];
  if (b.context !== undefined) parts.splice(1, 0, ["## Context", b.context]);
  return parts.map(([h, t]) => (t?.trim() ? `${h}\n\n${t.trim()}\n\n` : `${h}\n\n`)).join("");
}

/** The print width of the repo's .prettierrc, which the library records are checked against. */
const WIDTH = 100;

/**
 * One frontmatter line as prettier 3.10.2 prints it: a list too long for its line moves to the
 * next line indented, and when it does not fit there either, one item per line with a trailing
 * comma (both shapes read back through parseFrontmatter).
 * @param {string} key @param {import("../../../lib/frontmatter.js").FrontmatterValue} value
 */
export function fieldText(key, value) {
  const inline = formatValue(value);
  if (!Array.isArray(value) || key.length + 2 + inline.length <= WIDTH) return `${key}: ${inline}`;
  if (2 + inline.length <= WIDTH) return `${key}:\n  ${inline}`;
  return `${key}:\n  [\n${value.map((v) => `    ${formatScalar(v, true)},\n`).join("")}  ]`;
}

/**
 * The OKF v0.3 text of a new record stamped `generated: { by, at }`, or the refusal createRecord
 * gives it (slug, kind or status shape; a field that does not read back; a strict problem).
 * @param {NewRecord} rec @param {string} by @param {string} [at]  default now
 * @returns {{ text: string } | { refused: string }}
 */
export function renderRecord(rec, by, at = new Date().toISOString()) {
  const { kind, slug, description } = rec;
  if (!KEBAB.test(slug)) return { refused: `slug \`${slug}\` must be kebab-case` };
  if (!KEBAB.test(kind)) return { refused: `kind \`${kind}\` must be kebab-case` };
  const status = rec.status ?? "draft";
  if (!RECORD_STATUSES.includes(/** @type {any} */ (status)))
    return { refused: `unknown status \`${status}\` (allowed: ${RECORD_STATUSES.join("|")})` };
  /** @type {[string, import("../../../lib/frontmatter.js").FrontmatterValue][]} */
  const fields = [
    ["type", kind],
    ["title", rec.title ?? slug],
    ["description", description],
    ["status", status],
    ["tags", rec.tags ?? []],
    ["generated", { by, at }],
  ];
  if (rec.audience !== undefined) fields.push([AUDIENCE_KEY, rec.audience]);
  const fm = fields.map(([k, v]) => fieldText(k, v)).join("\n");
  const body = `${description}\n\n${bodySectionsText(rec.sections ?? {})}`.trimEnd();
  const text = `---\n${fm}\n---\n\n${body}\n`;
  const refused = problemsText(`new ${kind}/${slug}`, [
    ...roundTripProblems(text, Object.fromEntries(fields), { exact: true }),
    ...strictProblems(`${kind}/${slug}`, text, kind),
  ]);
  return refused ? { refused } : { text };
}
