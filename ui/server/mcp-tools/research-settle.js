// The feedback verdict settles a Hermes run's research file (#225): `useful` moves it to
// .xenomoon/handoffs/ (the handoff agent writes its short handoff over it there); `partial` and
// `not-useful` delete it. Only the run's own file, of the name the delivery wrote, is touched.
import { constants, copyFileSync, mkdirSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import path from "node:path";
import { PROJECT_DIR } from "../core/config.js";
import { researchFileName } from "./hermes-delivery.js";
import { resolveResearchFile } from "./research-check-tool.js";

/** @typedef {"useful" | "partial" | "not-useful"} FeedbackVerdict */
/** @typedef {{ kind: "moved", from: string, file: string } | { kind: "deleted", file: string } |
 *   { kind: "none" } | { kind: "refused", reason: string }} Settled */

/** How many handoff names are tried (the plain one, then `-2` … `-N`) before the move gives up. */
const MAX_TRIES = 20;

/** The writer's name pattern for one run: `<ISO stamp with - for : and .>-hermes-<id>(-n)?.md`
 * (run-file.js writeRunFile, hermes-delivery.js researchFileName; the name holds only
 * [A-Za-z0-9_-], so it needs no escaping). @param {string} runId */
const namePattern = (runId) =>
  new RegExp(
    `^\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z-${researchFileName(runId)}(?:-\\d+)?\\.md$`,
  );

/** Copy `file` into .xenomoon/handoffs/ under a free name, then remove the original; never
 * overwrites. A handoffs folder that resolves anywhere but the canonical project's
 * .xenomoon/handoffs/ (a symlink) is refused. @param {string} file @param {string} projectDir
 * @returns {Settled} */
function moveToHandoffs(file, projectDir) {
  const dir = path.join(projectDir, ".xenomoon", "handoffs");
  mkdirSync(dir, { recursive: true });
  const real = realpathSync(dir);
  if (real !== path.join(realpathSync(projectDir), ".xenomoon", "handoffs"))
    return { kind: "refused", reason: `${dir} resolves outside the project` };
  const base = path.join(real, path.basename(file, ".md"));
  for (let i = 1; i <= MAX_TRIES; i++) {
    const target = i === 1 ? `${base}.md` : `${base}-${i}.md`;
    try {
      copyFileSync(file, target, constants.COPYFILE_EXCL);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === "EEXIST") continue;
      throw e;
    }
    unlinkSync(file);
    return { kind: "moved", from: file, file: target };
  }
  return { kind: "refused", reason: `${base}.md and ${MAX_TRIES - 1} suffixed names all exist` };
}

/** Settle the research file of `runId` by the feedback verdict. Another run's file, a name off the
 * writer's pattern, a file that resolves outside .xenomoon/research/ (a symlink out): untouched.
 * @param {string} runId @param {FeedbackVerdict} verdict @param {string} [projectDir]
 * @returns {Settled} */
export function settleResearch(runId, verdict, projectDir = PROJECT_DIR) {
  const dir = path.join(projectDir, ".xenomoon", "research");
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return { kind: "none" };
  }
  const name = names.filter((n) => namePattern(runId).test(n)).sort()[0];
  if (!name) return { kind: "none" };
  const r = resolveResearchFile(name, projectDir);
  if ("error" in r) return { kind: "refused", reason: r.error };
  if (verdict === "useful") return moveToHandoffs(r.file, projectDir);
  unlinkSync(r.file);
  return { kind: "deleted", file: r.file };
}

/** The one reply line of hermes_feedback about the research file. @param {string} runId
 * @param {FeedbackVerdict} verdict @param {string} [projectDir] @returns {string} */
export function settleLine(runId, verdict, projectDir = PROJECT_DIR) {
  /** @type {Settled} */
  let s;
  try {
    s = settleResearch(runId, verdict, projectDir);
  } catch (err) {
    s = { kind: "refused", reason: err instanceof Error ? err.message : String(err) };
  }
  if (s.kind === "moved")
    return (
      `Research file moved to ${s.file}. In this turn, dispatch the xenomoon:handoff-summarizer ` +
      `agent on ${s.file}: it writes the short handoff over that file.`
    );
  if (s.kind === "deleted") return `Research file deleted (verdict ${verdict}): ${s.file}.`;
  if (s.kind === "none")
    return `No research file found for run ${runId}: nothing moved or deleted.`;
  return `Research file of run ${runId} left in place: ${s.reason}.`;
}
