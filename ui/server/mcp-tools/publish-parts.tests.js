// Publish starts the held tests after the review (#256). In a repo with the label `run-tests`
// (held-tests.js, the one rule), the ci-wait and merge-main parts call startHeldTests before they
// watch the checks: it puts the label on the pull request and waits for the run to start. A repo
// without the label: nothing is read beyond the label, nothing waits.
//
// gh flags checked against gh 2.82.1: `gh pr view --json labels,mergeable` (both in its JSON
// fields list), `gh pr edit --add-label/--remove-label name`. `mergeable` is GitHub's
// MergeableState (CONFLICTING, MERGEABLE, UNKNOWN; GraphQL enum docs); not run offline here.
import { conflictBlocker } from "../cli/issuekit-plumb.js";
import { HELD_LABEL, addLabelCommand, readHeldLabel, readHeldRuns } from "../cli/held-tests.js";
import { clip, refusalText, refusedOrConflict } from "./publish-parts.io.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("../cli/held-tests.js").GhRun} GhRun */

/** How long Publish waits for the run the label starts. */
export const TESTS_START_MS = 5 * 60_000;
/** Milliseconds between two reads of the runs while it waits. */
export const TESTS_POLL_MS = 15_000;
/** The block when the tests could not be started; publish-tool.js runs it again (RETRYABLE). */
export const TESTS_NOT_STARTED = "tests-not-started";

const MISS = Symbol("gh call not read yet");

/** A held-tests reader (sync gh) over the parts' async runner: each gh call it makes runs once
 * through `x.run` in `cwd`, then the reader runs again with the answers it has, until it needs none.
 * @template T @param {Io} x @param {string} cwd @param {(gh: GhRun) => T} read @returns {Promise<T>} */
async function overRun(x, cwd, read) {
  /** @type {Map<string, { status: number, out: string, err: string }>} */ const seen = new Map();
  for (;;) {
    /** @type {string[] | null} */ let miss = null;
    /** @type {GhRun} */
    const gh = (args) => {
      const hit = seen.get(JSON.stringify(args));
      if (hit) return hit;
      miss = args;
      throw MISS;
    };
    try {
      return read(gh);
    } catch (e) {
      if (e !== MISS || !miss) throw e;
    }
    const args = /** @type {string[]} */ (miss);
    const r = await x.run("gh", args, { cwd });
    seen.set(JSON.stringify(args), { status: r.code, out: r.stdout, err: r.stderr });
  }
}

/** @param {string} text @returns {PartResult} */
const notStarted = (text) => ({ blocked: TESTS_NOT_STARTED, text: clip(text) });

/** Has a `run-tests` run started on `sha`? Null: the runs could not be read.
 * @param {Io} x @param {string} repo @param {string} sha @param {string} cwd */
async function started(x, repo, sha, cwd) {
  const runs = await overRun(x, cwd, (gh) => readHeldRuns(repo, sha, gh));
  return runs === null ? null : runs.length > 0;
}

/** Starts the held tests of pull request `pr` on its reviewed commit `sha`, before the checks are
 * watched. Null: go on to the watch (no label in the repo, or a run on `sha` has started). A
 * conflicting pull request gets no label and goes back to Fix as the merge would send it; no run
 * yet → the label off (when the pull request has it) and on, then up to `waitMs` for the run to
 * start. The label or the runs unreadable, the label not put on, or no run in time →
 * `tests-not-started`. The merge itself needs the rule (held-tests.js) in `issuekit pr merge`.
 * @param {Io} x @param {{ ctx: PublishCtx, pr: number, sha: string | undefined, cwd: string, part: string }} at
 * @param {number} [waitMs] @param {number} [pollMs] @returns {Promise<PartResult | null>} */
export async function startHeldTests(x, at, waitMs = TESTS_START_MS, pollMs = TESTS_POLL_MS) {
  const { ctx, pr, sha, cwd, part } = at;
  const label = await overRun(x, cwd, (gh) => readHeldLabel(ctx.repo ?? "{owner}/{repo}", gh));
  if (label.state === "off") return null;
  const start = `Start them with \`${addLabelCommand(pr)}\` or call publish again.`;
  if (label.state === "unreadable")
    return notStarted(`The label ${HELD_LABEL} could not be read (${label.error}), so the tests of pull request #${pr} were not started. ${start}`); // prettier-ignore
  if (!sha) return notStarted(`No reviewed commit of pull request #${pr} is known in this run, so its tests were not started.`); // prettier-ignore
  const repo = await x.repoOf(ctx, cwd);
  if (!("repo" in repo)) return notStarted(`The repository of pull request #${pr} could not be read (${refusalText(repo.out)}), so its tests were not started.`); // prettier-ignore
  if (await started(x, repo.repo, sha, cwd)) return null;
  const view = /** @type {{ mergeable?: unknown, labels?: { name?: unknown }[] } | null} */ (await x.ghJson(["pr", "view", String(pr), "--json", "labels,mergeable"], cwd)); // prettier-ignore
  if (!view) return notStarted(`Pull request #${pr} could not be read, so its tests were not started. ${start}`); // prettier-ignore
  if (view.mergeable === "CONFLICTING")
    return refusedOrConflict(part, { code: 1, stdout: "", stderr: `  ${conflictBlocker(pr)}` });
  const on = Array.isArray(view.labels) && view.labels.some((l) => l?.name === HELD_LABEL);
  const put = await putLabel(x, pr, cwd, on);
  if (put) return put;
  if (await waitStarted(x, { repo: repo.repo, sha, cwd }, waitMs, pollMs)) return null;
  return notStarted(`No ${HELD_LABEL} run started on ${sha.slice(0, 12)} of pull request #${pr} within ${waitMs / 1000} s after the label was put on. ${start}`); // prettier-ignore
}

/** Puts the label on pull request `pr`; `on`: it has it, so it goes off and on again (the add is
 * what starts the run). A failed add after the removal is tried once more; failing again, the
 * block says the label is now off the pull request. Null: the label is on.
 * @param {Io} x @param {number} pr @param {string} cwd @param {boolean} on
 * @returns {Promise<PartResult | null>} */
async function putLabel(x, pr, cwd, on) {
  /** @param {string} flag */
  const edit = (flag) => x.calm("gh", ["pr", "edit", String(pr), flag, HELD_LABEL], { cwd }); // an edit once started finishes (#345)
  /** @param {{ code: number, stdout: string, stderr: string }} r */
  const failed = (r) => notStarted(`The label ${HELD_LABEL} could not be put on pull request #${pr}: ${refusalText(r)}`); // prettier-ignore
  // #345: no label edit starts after a stop. Putting the label on is what starts a GitHub run, so a
  // label the stop found off stays off (no new run after a stop) and the answer names the command.
  /** @param {boolean} taken */
  const halted = (taken) => ({ blocked: "stopped", text: `Stopped before the label ${HELD_LABEL} was put on pull request #${pr}, so no test run was started${taken ? `; the label is now off the pull request. Put it back with \`${addLabelCommand(pr)}\` or call publish again` : ""}.` }); // prettier-ignore
  if (x.stopped()) return halted(false);
  if (on) {
    const off = await edit("--remove-label");
    if (off.code !== 0) return failed(off);
    if (x.stopped()) return halted(true);
  }
  const add = await edit("--add-label");
  if (add.code === 0) return null;
  if (!on) return failed(add);
  if (x.stopped()) return halted(true);
  const again = await edit("--add-label");
  if (again.code === 0) return null;
  return notStarted(`The label ${HELD_LABEL} was taken off pull request #${pr} and could not be put back (${refusalText(again)}): the label is now off the pull request. Put it back with \`${addLabelCommand(pr)}\` or call publish again.`); // prettier-ignore
}

/** Reads the runs every `pollMs` until one started on `sha` (true) or `waitMs` is over (false).
 * @param {Io} x @param {{ repo: string, sha: string, cwd: string }} at @param {number} waitMs @param {number} pollMs */
async function waitStarted(x, { repo, sha, cwd }, waitMs, pollMs) {
  const end = x.now() + waitMs;
  while (x.now() < end && !x.stopped()) {
    await x.sleep(Math.min(pollMs, Math.max(0, end - x.now())));
    if (await started(x, repo, sha, cwd)) return true;
  }
  return false;
}
