// Test fixture of the contract How far (#124): writes the owner's answered `how-far` question
// task to a temp project's board, the file `issuekit record --kind contract` reads.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectTasksFile } from "../../lib/project-paths.js";

/** Add one answered `how-far` task to `dir`'s board (kept tasks stay). Defaults: octo/app #7,
 * created 2026-12-01. @param {string} dir @param {string} answer
 * @param {{ repo?: string, issue?: number, created?: string }} [o] @returns {string} dir */
export function answerHowFar(dir, answer, { repo = "octo/app", issue = 7, created } = {}) {
  const file = projectTasksFile(dir);
  mkdirSync(path.dirname(file), { recursive: true });
  /** @type {unknown[]} */
  let list = [];
  try {
    const v = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    if (Array.isArray(v)) list = /** @type {unknown[]} */ (v);
  } catch {
    /* no board yet */
  }
  const at = created ?? "2026-12-01T00:00:00.000Z";
  list.push({ id: `t${list.length}`, kind: "question", title: "How far?", status: "done",
    created: at, preset: "how-far", repo, issue, answer }); // prettier-ignore
  writeFileSync(file, JSON.stringify(list, null, 2));
  return dir;
}
