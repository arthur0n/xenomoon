// One read-only copy of a pull request's head for both reviewers (#165, F9): fetch pull/<n>/head
// into the code folder's object store, check its sha is the PR head GitHub gave, `git archive` it
// into a fresh tmp folder. Nothing is checked out in the code folder; no code of the PR is run.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** @typedef {import("./publish-parts.io.js").Run} Run */
/** @typedef {{ ok: true, dir: string, remove: () => Promise<void> } | { ok: false, message: string }} Snapshot */

/** @param {{ stderr: string, stdout: string, code: number }} r */
const why = (r) => (r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`).slice(0, 600);

/** The PR head as a tmp folder, or why not. `remote` defaults to origin; `tmpRoot` (tests) to
 * the OS tmp folder; `stopped` (the caller's pause watch) is asked before every command: once it
 * is true nothing more starts, the tmp folder is removed and the answer is a refusal.
 * @param {{ pr: number, head: string, codeDir: string, run: Run, remote?: string, tmpRoot?: string,
 *   stopped?: () => boolean }} a
 * @returns {Promise<Snapshot>} */
export async function snapshotPr({
  pr,
  head,
  codeDir,
  run,
  remote = "origin",
  tmpRoot = tmpdir(),
  stopped = () => false,
}) {
  const halt = { code: -1, stdout: "", stderr: "stopped (paused)" };
  /** @param {string} cmd @param {string[]} args @param {string} cwd */
  const step = (cmd, args, cwd) => (stopped() ? halt : run(cmd, args, { cwd }));
  const fetched = await step("git", ["fetch", "--no-tags", remote, `pull/${pr}/head`], codeDir); // prettier-ignore
  if (fetched === halt) return { ok: false, message: `PR #${pr}: ${halt.stderr}` };
  if (fetched.code !== 0) return { ok: false, message: `git fetch of PR #${pr} failed: ${why(fetched)}` }; // prettier-ignore
  const rev = await step("git", ["rev-parse", "FETCH_HEAD"], codeDir);
  if (rev === halt) return { ok: false, message: `PR #${pr}: ${halt.stderr}` };
  const sha = rev.code === 0 ? rev.stdout.trim().toLowerCase() : "";
  if (!sha || sha !== head.toLowerCase())
    return { ok: false, message: `PR #${pr} head moved: GitHub gave ${head}, the fetch gave ${sha || "nothing"}. Call again.` }; // prettier-ignore
  const dir = await mkdtemp(path.join(tmpRoot, `xeno-pr-${pr}-`));
  const remove = () => rm(dir, { recursive: true, force: true });
  const tar = path.join(dir, ".snapshot.tar");
  const archived = await step("git", ["archive", "--format=tar", "-o", tar, sha], codeDir);
  const unpacked = archived.code === 0 ? await step("tar", ["-xf", tar, "-C", dir], dir) : archived; // prettier-ignore
  if (unpacked.code !== 0) {
    await remove();
    return { ok: false, message: `git archive of PR #${pr} at ${sha} failed: ${why(unpacked)}` };
  }
  await rm(tar, { force: true });
  return { ok: true, dir, remove };
}
