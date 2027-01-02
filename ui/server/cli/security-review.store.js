// What the security review keeps in its private folder <git common dir>/xenomoon-security/ (#276),
// beside the result files of security-review.js, never in git: each finished part
// (parts/<key>.json, #345), reused by its content for any commit: its key is the rules version and
// the part's text without line numbers and index lines (security-review.parts.reuse.js keyText); a
// part shown in pieces of a long line is never saved or reused;
// the saved groups by their first piece (parts/groups-<piece>.json), so the next packing rebuilds
// them; and the output and error output of a part whose two runs both failed
// (<commit>.failed-<part>.log). No end date. Folder 0700, files 0600 (saveFile).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { saveFile } from "../features/hub/mac-check.js";
import { REVIEW_RULES, SECURITY_DIR } from "./security-review.js";

/** @typedef {import("./security-review.parts.reuse.js").SavedFinding} SavedFinding */
/** @typedef {import("./security-review.spawn.js").ClaudeOut} ClaudeOut */
/** The exact comparison a review is of: `target` the target branch's name.
 * @typedef {{ commit: string, target: string, targetCommit: string, base: string, gitDir: string }} Comparison */
/** A finished part's answer. @typedef {{ findings: SavedFinding[], usage: Record<string, unknown>, claude: string }} PartAnswer */

/** The key of a part: the rules version and the text its key is made of. @param {string} norm */
export const hashOf = (norm) =>
  createHash("sha256").update(`rules ${REVIEW_RULES}\n${norm}`).digest("hex");

/** @param {Comparison} c */
const partsDir = (c) => path.join(c.gitDir, SECURITY_DIR, "parts");

/** @param {string} file @returns {unknown} */
function readJson(file) {
  try {
    return /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** The saved answer of the part with key `hash`, or null (none, unreadable, another rules version
 * or another key). @param {Comparison} c @param {string} hash @returns {PartAnswer | null} */
export function readPart(c, hash) {
  const parsed = readJson(path.join(partsDir(c), `${hash}.json`));
  const v = /** @type {Record<string, unknown>} */ (parsed && typeof parsed === "object" ? parsed : {}); // prettier-ignore
  if (v.rules !== REVIEW_RULES || v.hash !== hash || !Array.isArray(v.findings)) return null;
  const usage = v.usage && typeof v.usage === "object" ? /** @type {Record<string, unknown>} */ (v.usage) : {}; // prettier-ignore
  const findings = /** @type {SavedFinding[]} */ (/** @type {unknown} */ (v.findings));
  return { findings, usage, claude: typeof v.claude === "string" ? v.claude : "" };
}

/** @param {unknown} v @returns {v is string[]} */
const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

/** The saved groups whose first piece is `first`: each its pieces. @param {Comparison} c
 * @returns {import("./security-review.parts.reuse.js").SavedGroups} */
export const savedGroups = (c) => (first) => {
  const v = readJson(path.join(partsDir(c), `groups-${first}.json`));
  return Array.isArray(v) ? v.filter(strings) : [];
};

/** Save a finished part's answer under its key, and its group under its first piece (best effort:
 * a part that cannot be saved is only run again). Saved before any reason exists: a reason is
 * never carried to another commit. @param {Comparison} c @param {string} hash @param {PartAnswer} a
 * @param {string[]} [group] its pieces */
export function savePart(c, hash, a, group) {
  const v = { rules: REVIEW_RULES, hash, ...a };
  saveFile(partsDir(c), `${hash}.json`, `${JSON.stringify(v, null, 2)}\n`);
  const first = group?.[0];
  if (!group || !first) return;
  const had = savedGroups(c)(first).filter((g) => g.join() !== group.join());
  saveFile(partsDir(c), `groups-${first}.json`, `${JSON.stringify([...had, group])}\n`);
}

/** Keep both failed runs of `name` (their reason, output and error output); the file's path, or
 * "" when it could not be written. @param {Comparison} c @param {string} name
 * @param {{ why: string, r: ClaudeOut }[]} tries @returns {string} */
export function keepFailed(c, name, tries) {
  const dir = path.join(c.gitDir, SECURITY_DIR);
  const file = `${c.commit}.failed-${name.replace(/[^a-z0-9]+/gi, "-")}.log`;
  const text = tries.map((t, i) => `== run ${i + 1}: ${t.why}\n-- output --\n${t.r.stdout}\n-- error output --\n${t.r.stderr ?? ""}\n`).join("\n"); // prettier-ignore
  return saveFile(dir, file, text) ? path.join(dir, file) : "";
}
