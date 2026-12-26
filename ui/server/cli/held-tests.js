// The held-tests rule (#256): a repo that holds its pull-request tests behind the label
// `run-tests` merges only after a real test run on the reviewed commit. ONE rule, used by
// `issuekit pr merge --when-green` and by Publish. `gh` is injected, so a test fakes it.
//
// gh flags and JSON fields checked against gh 2.82.1 (`gh run list --help`: -c/--commit,
// -e/--event, -L/--limit, --json with databaseId,displayTitle,status; `gh run view --help`:
// --json with status,jobs; `gh api --help`: GET by default, {owner}/{repo} placeholders). A job of
// `jobs` carries `status` and `conclusion` as the REST jobs API gives them (lower case: "success",
// "skipped"). The 404 text "(HTTP 404)" on stderr is gh's error line for a REST 404; it is not
// run offline here.
import { gh as libGh, parseObject } from "./issuekit-lib.js";

/** The label that switches the held tests on, and the name of the run it starts. */
export const HELD_LABEL = "run-tests";

/** @typedef {(args: string[], opts?: { allowFail?: boolean }) => { status: number, out: string, err: string }} GhRun */
/** @typedef {{ status: string, conclusion: string }} HeldJob */
/** @typedef {{ id: string, status: string, jobs: HeldJob[] | null }} HeldRun `jobs` null: unreadable */
/** @typedef {"off" | "pass" | "label-unreadable" | "runs-unreadable" | "no-run" | "not-finished" | "no-real-job"} HeldCode */
/** @typedef {{ held: boolean, ok: boolean, code: HeldCode, reason: string }} HeldVerdict
 * `held`: the repo has the label (or it could not be read); `ok`: the merge may go on. */

/** The command that starts the tests on pull request `num`. @param {string | number} num */
export const addLabelCommand = (num) => `gh pr edit ${num} --add-label ${HELD_LABEL}`;

/** Does the repo have the label? Only a 404 means off; any other failed read is "unreadable".
 * @param {string} repo owner/name @param {GhRun} [gh]
 * @returns {{ state: "on" | "off" | "unreadable", error: string }} */
export function readHeldLabel(repo, gh = libGh) {
  const r = gh(["api", `repos/${repo}/labels/${HELD_LABEL}`], { allowFail: true });
  if (r.status === 0) return { state: "on", error: "" };
  if (/\(HTTP 404\)/.test(`${r.err}\n${r.out}`)) return { state: "off", error: "" };
  return { state: "unreadable", error: (r.err || r.out || `gh exited ${r.status}`).trim() };
}

/** @typedef {{ databaseId?: unknown, displayTitle?: unknown, status?: unknown }} ListedRun */
/** @param {unknown} v */
const low = (v) => (typeof v === "string" ? v.toLowerCase() : "");

/** The most runs of one commit read in one list. A list that comes back this long may miss a
 * `run-tests` run beyond it, so it is never judged (no pagination). */
export const RUN_LIST_LIMIT = 100;

/** The held runs of `sha` (see readHeldRuns), plus `tooMany`: the list came back as long as
 * RUN_LIST_LIMIT, so it may be incomplete; `runs` is then null.
 * @param {string} repo @param {string} sha @param {GhRun} [gh]
 * @returns {{ runs: HeldRun[] | null, tooMany: boolean }} */
export function readHeldRunList(repo, sha, gh = libGh) {
  const fields = "databaseId,displayTitle,status";
  const list = gh(["run", "list", "-R", repo, "--commit", sha, "--event", "pull_request", "-L", String(RUN_LIST_LIMIT), "--json", fields], { allowFail: true }); // prettier-ignore
  const runs = list.status === 0 ? parseObject(list.out) : null;
  if (!Array.isArray(runs)) return { runs: null, tooMany: false };
  if (runs.length >= RUN_LIST_LIMIT) return { runs: null, tooMany: true };
  const held = /** @type {(ListedRun | null)[]} */ (runs)
    .filter((r) => r?.displayTitle === HELD_LABEL)
    .map((r) => {
      const id = String(r?.databaseId);
      const v = gh(["run", "view", id, "-R", repo, "--json", "status,jobs"], { allowFail: true });
      const node = v.status === 0 ? parseObject(v.out) : null;
      const jobs = Array.isArray(node?.jobs) ? /** @type {HeldJob[]} */ (node.jobs) : null;
      return { id, status: low(node?.status ?? r?.status), jobs };
    });
  return { runs: held, tooMany: false };
}

/** The runs whose run-name (shown as displayTitle) is `run-tests`, as the recipe sets it
 * (`run-name: run-tests`), of the pull_request event on `sha`, each with its jobs; null when the
 * list cannot be read or may be incomplete. The workflow name does not count: another run of a
 * workflow named `run-tests` is not the held run.
 * @param {string} repo @param {string} sha @param {GhRun} [gh] @returns {HeldRun[] | null} */
export const readHeldRuns = (repo, sha, gh = libGh) => readHeldRunList(repo, sha, gh).runs;

/** THE rule, from facts already read. Pure.
 * @param {{ label: ReturnType<typeof readHeldLabel>, runs: HeldRun[] | null, tooMany?: boolean, sha: string, num: string | number }} facts
 * @returns {HeldVerdict} */
export function heldTestsVerdict({ label, runs, tooMany = false, sha, num }) {
  /** Every refusal ends naming the command that starts the tests.
   * @param {HeldCode} code @param {string} reason @returns {HeldVerdict} */
  const no = (code, reason) => ({ held: true, ok: false, code, reason: `${reason}; the tests run only with the label: \`${addLabelCommand(num)}\`` }); // prettier-ignore
  if (label.state === "off") return { held: false, ok: true, code: "off", reason: "" };
  if (label.state === "unreadable")
    return no("label-unreadable", `the label ${HELD_LABEL} could not be read (${label.error}), so it is not known whether the tests are held`); // prettier-ignore
  if (tooMany)
    return no("runs-unreadable", `there are too many runs on ${sha} (${RUN_LIST_LIMIT} or more) to judge: a ${HELD_LABEL} run beyond them would not be seen`); // prettier-ignore
  if (runs === null || runs.some((r) => r.jobs === null))
    return no("runs-unreadable", `the ${HELD_LABEL} runs of ${sha} could not be read`);
  if (!runs.length) return no("no-run", `no ${HELD_LABEL} run on the reviewed commit ${sha}`);
  const open = runs.filter((r) => r.status !== "completed");
  if (open.length)
    return no("not-finished", `${open.length} ${HELD_LABEL} run(s) on ${sha} not finished (${open.map((r) => r.id).join(", ")}): wait for them`); // prettier-ignore
  const real = runs.some((r) => (r.jobs ?? []).some((j) => low(j?.conclusion) === "success"));
  if (!real)
    return no("no-real-job", `no ${HELD_LABEL} job on ${sha} really succeeded (a skipped job is not a success)`); // prettier-ignore
  return { held: true, ok: true, code: "pass", reason: "" };
}

/** Read the label and the runs of `sha`, then judge. The runs are read only when the label is on.
 * @param {string} repo owner/name @param {string} sha the reviewed commit @param {string | number} num
 * the pull request @param {GhRun} [gh] @returns {HeldVerdict} */
export function heldTestsCheck(repo, sha, num, gh = libGh) {
  const label = readHeldLabel(repo, gh);
  const { runs, tooMany } = label.state === "on" ? readHeldRunList(repo, sha, gh) : { runs: [], tooMany: false }; // prettier-ignore
  return heldTestsVerdict({ label, runs, tooMany, sha, num });
}
