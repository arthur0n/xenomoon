// Run one approved promotion row (#147): kind `library` is a lesson, prepared again from the record
// and published as a pull request on the framework repo; every other kind is the plugin move of
// promote-run.js. The board's "Promote now" and `npm run promote -- --pending` both call runApproved.
import { createHash } from "node:crypto";
import path from "node:path";
import { FRAMEWORK_DIR } from "../../core/config.js";
import { resolveProjectDomain } from "../../core/project-domain.js";
import { prepareLesson, projectTermsOf } from "./promote-lesson.js";
import { publishLesson } from "./promote-lesson.publish.js";
import { existsSync } from "node:fs";
import { isPlainName, locate, promoteOne, PROMOTE_KINDS } from "./promote-run.js";
import { markFailed, markPromoted, readPromotions } from "./promotions-store.js";

/** @typedef {import("../../../lib/types.js").Promotion} Promotion */
/**
 * @typedef {object} LessonDeps
 * @property {string} [frameworkDir] the framework repo (default: this framework)
 * @property {typeof publishLesson} [publish]
 */
/** @typedef {{ ok: boolean, msg: string, items: Promotion[], pr?: string }} RunResult */

/** The sentence `--force` gets for a lesson: no check of a lesson is skipped. */
export const LESSON_NO_FORCE =
  "--force does nothing for a lesson: its checks always run, so a refused lesson is changed in the project and promoted again.";

/** The project's domain name and the pack library its lessons land in, or the refusal.
 * @param {string} projectDir @param {string} [frameworkDir]
 * @returns {{ domain: string, packLibraryDir: string } | { refusal: string }} */
export function lessonPack(projectDir, frameworkDir = FRAMEWORK_DIR) {
  try {
    const d = resolveProjectDomain({ frameworkDir, projectDir });
    return { domain: d.name, packLibraryDir: path.join(d.domainPluginDir, "library") };
  } catch (e) {
    return { refusal: /** @type {Error} */ (e).message };
  }
}

/** The pack form of the lesson `name`, or the refusal sentence.
 * @param {string} projectDir @param {string} name @param {string} [frameworkDir] */
export function prepareProjectLesson(projectDir, name, frameworkDir) {
  const pack = lessonPack(projectDir, frameworkDir);
  if ("refusal" in pack) return { ok: /** @type {const} */ (false), refusal: pack.refusal };
  return { ...prepareLesson({ projectDir, name, packLibraryDir: pack.packLibraryDir }), pack };
}

/** Prepare the lesson again (the record may have changed since the request) and publish it.
 * @param {string} name @param {string} projectDir @param {LessonDeps} deps
 * @returns {{ ok: true, pr: string, lesson: NonNullable<Promotion["lesson"]> } | { ok: false, refusal: string }} */
function runLesson(name, projectDir, { frameworkDir = FRAMEWORK_DIR, publish = publishLesson }) {
  const prepared = prepareProjectLesson(projectDir, name, frameworkDir);
  if (!prepared.ok) return prepared;
  const { lesson, pack } = prepared;
  const project = projectTermsOf(projectDir);
  const published = publish({ frameworkDir, domain: pack.domain, lesson, project });
  if (!published.ok) return published;
  const packSha256 = createHash("sha256").update(lesson.text).digest("hex");
  return {
    ok: true,
    pr: published.url,
    lesson: { relPath: lesson.relPath, source: lesson.source, packSha256 },
  };
}

/** Whether runApproved can apply this approved row now, read only: a lesson whose record
 * prepares, or a plugin move of a known kind and one plain name whose source exists and whose
 * target is not core yet. The one rule for promote and the health check (#343).
 * @param {Pick<Promotion, "kind" | "name">} entry @param {string} projectDir
 * @param {string} [frameworkDir] @returns {boolean} */
export function canApply(entry, projectDir, frameworkDir = FRAMEWORK_DIR) {
  if (entry.kind === "library") {
    try {
      return prepareProjectLesson(projectDir, entry.name, frameworkDir).ok;
    } catch {
      return false; // a record that cannot be read (a folder, no access): promote cannot apply it
    }
  }
  if (!PROMOTE_KINDS.has(entry.kind) || !isPlainName(entry.name)) return false;
  const { src, dst } = locate(entry.kind, entry.name, projectDir);
  return existsSync(src) && !existsSync(dst);
}

/** Run one approved row and record the outcome in the store. A lesson that fails stays approved
 * with `error`; a skipped plugin move leaves the row as it was. `force` only adds the sentence that
 * it does nothing for a lesson; the plugin move is called exactly as before (#147).
 * @param {Promotion} entry @param {string} projectDir
 * @param {{ force?: boolean }} [opts] @param {LessonDeps} [deps] @returns {RunResult} */
export function runApproved(entry, projectDir, opts = {}, deps = {}) {
  const now = new Date().toISOString();
  if (entry.kind !== "library") {
    const r = promoteOne(entry.kind, entry.name, projectDir);
    return { ...r, items: r.ok ? markPromoted(entry.id, now) : readPromotions() };
  }
  const note = opts.force ? ` (${LESSON_NO_FORCE})` : "";
  const r = runLesson(entry.name, projectDir, deps);
  if (!r.ok)
    return { ok: false, msg: `${r.refusal}${note}`, items: markFailed(entry.id, r.refusal) };
  const items = markPromoted(entry.id, now, { pr: r.pr, lesson: r.lesson });
  return {
    ok: true,
    msg: `opened the pull request for lesson ${entry.name}: ${r.pr}${note}`,
    items,
    pr: r.pr,
  };
}
