// The real-YAML check of a record's frontmatter (#224): the library's own reader (frontmatter.js)
// is lenient, so a value YAML refuses (a leading backtick, `: ` inside) or reads differently
// (` # comment`, `true`, `42`) read back "equal" and was written. This file parses the block with
// the `yaml` package (YAML 1.2, core schema) and names each disagreement.
// The package is loaded at the first check, not at import: `new.js` must still start in a fresh
// clone that has no node_modules yet (onboarding.check.js), and it imports this file's callers.
import { createRequire } from "node:module";
import { frontmatterBlock, parseFrontmatter } from "./frontmatter.js";

/** @typedef {import("./frontmatter.js").FrontmatterData} FrontmatterData */
/** @typedef {import("./frontmatter.js").FrontmatterValue} FrontmatterValue */

/** @type {typeof import("yaml") | undefined} */
let yamlPackage;
/** The `yaml` package, loaded once. @returns {typeof import("yaml")} */
function yaml() {
  yamlPackage ??= createRequire(import.meta.url)("yaml");
  return /** @type {typeof import("yaml")} */ (yamlPackage);
}

/** A plain object (not null, not a list). @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Whether real YAML's value `y` is the reader's value `r`: the same string, list of strings or
 * one-level mapping of strings (a YAML number, boolean or null is never the reader's string).
 * @param {FrontmatterValue | undefined} r @param {unknown} y
 * @returns {boolean}
 */
function same(r, y) {
  if (Array.isArray(r)) return Array.isArray(y) && y.length === r.length && r.every((x, i) => same(x, y[i])); // prettier-ignore
  if (typeof r === "object") {
    if (!isMap(y) || Object.keys(y).length !== Object.keys(r).length) return false;
    return Object.entries(r).every(([k, x]) => same(x, y[k]));
  }
  return r === y;
}

/**
 * The problems real YAML finds in a record's frontmatter: it refuses the block, or it reads a key
 * differently from the repo's reader. No frontmatter block: no problem here (other checks name it).
 * @param {string} text  the record's whole text
 * @param {FrontmatterData | null} [data]  what the repo's reader got from it (default: read it now)
 * @returns {string[]}
 */
export function yamlProblems(text, data = parseFrontmatter(text).data) {
  const fm = frontmatterBlock(text);
  if (!fm || !data) return [];
  // A CRLF block ends on the `\r` before the closing fence: YAML reads a lone `\r` as content.
  const doc = yaml().parseDocument(fm.block.replace(/\r$/, ""));
  const error = doc.errors[0];
  if (error) return [`real YAML refuses the frontmatter: ${error.message.split("\n")[0]}`];
  /** @type {unknown} */
  const js = doc.toJS() ?? {};
  if (!isMap(js)) return ["real YAML reads the frontmatter as no key: value mapping"];
  const keys = [...new Set([...Object.keys(data), ...Object.keys(js)])];
  return keys
    .filter((k) => !same(data[k], js[k]))
    .map(
      (k) =>
        `real YAML reads \`${k}\` as ${JSON.stringify(js[k])}, the library reader as ${JSON.stringify(data[k])}`,
    );
}
