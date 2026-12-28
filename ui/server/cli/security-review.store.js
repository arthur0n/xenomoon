// What the security review keeps in its private folder <git common dir>/xenomoon-security/ (#276),
// beside the result files of security-review.js, never in git: each finished part of a big change
// (<commit>.parts/<content hash>.json), reused only when commit, target branch, target commit,
// merge base and content hash all match; and the output and error output of a part whose two runs
// both failed (<commit>.failed-<part>.log). Folder 0700, files 0600 (saveFile).
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { saveFile } from "../features/hub/mac-check.js";
import { REVIEW_RULES, SECURITY_DIR } from "./security-review.js";

/** @typedef {import("./security-review.js").Finding} Finding */
/** @typedef {import("./security-review.spawn.js").ClaudeOut} ClaudeOut */
/** The exact comparison a review is of: `target` the target branch's name.
 * @typedef {{ commit: string, target: string, targetCommit: string, base: string, gitDir: string }} Comparison */
/** A finished part's answer. @typedef {{ findings: Finding[], usage: Record<string, unknown>, claude: string }} PartAnswer */

/** The content hash of a part. @param {string} text */
export const hashOf = (text) => createHash("sha256").update(text).digest("hex");

/** @param {Comparison} c */
const partsDir = (c) => path.join(c.gitDir, SECURITY_DIR, `${c.commit}.parts`);

/** The saved answer of the part with content hash `hash` of exactly this comparison, or null
 * (none, unreadable, or saved for another commit, target, target commit, merge base or content).
 * @param {Comparison} c @param {string} hash @returns {PartAnswer | null} */
export function readPart(c, hash) {
  try {
    const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(path.join(partsDir(c), `${hash}.json`), "utf8"))); // prettier-ignore
    const v = /** @type {Record<string, unknown>} */ (parsed && typeof parsed === "object" ? parsed : {}); // prettier-ignore
    const same = v.rules === REVIEW_RULES && v.commit === c.commit && v.targetBranch === c.target && v.targetCommit === c.targetCommit && v.base === c.base && v.hash === hash; // prettier-ignore
    if (!same || !Array.isArray(v.findings)) return null;
    const usage = v.usage && typeof v.usage === "object" ? /** @type {Record<string, unknown>} */ (v.usage) : {}; // prettier-ignore
    const findings = /** @type {Finding[]} */ (/** @type {unknown} */ (v.findings));
    return { findings, usage, claude: typeof v.claude === "string" ? v.claude : "" }; // prettier-ignore
  } catch {
    return null;
  }
}

/** Save a finished part's answer with its comparison and content hash (best effort: a part that
 * cannot be saved is only run again after a crash).
 * @param {Comparison} c @param {string} hash @param {PartAnswer} a */
export function savePart(c, hash, a) {
  const v = { rules: REVIEW_RULES, commit: c.commit, targetBranch: c.target, targetCommit: c.targetCommit, base: c.base, hash, ...a }; // prettier-ignore
  saveFile(partsDir(c), `${hash}.json`, `${JSON.stringify(v, null, 2)}\n`);
}

/** The saved parts of the commit are deleted once its whole review finished. @param {Comparison} c */
export function dropParts(c) {
  rmSync(partsDir(c), { recursive: true, force: true });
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
