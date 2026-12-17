// Pulse check "deployed, not yet in Proof" (#201): an issue whose How far is the landing point of
// a route with `live` waits at Ready, not published for the client's timer deploy. Each beat asks
// the shared per-issue verdict (`issuekit deploy-check <n>`, read back by readIssueDeployLine) as
// a child process through Pulse's own runner (async, its timeout and output cap; never the
// synchronous issueDeployed on the timer). Deployed → an item naming the call that moves it to
// Waiting for the proof; a failed deploy → an item with the run link; waiting → nothing.
import { ISSUEKIT, PROJECT_DIR } from "../../core/config.js";
import { readIssueDeployLine } from "../../cli/issuekit-plumb.deploy.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { stopLandsOnMain } from "../../../lib/stop-points.js";
import { findOpenFlow, openFlowIssues } from "../tasks/flow-task.js";
import { issueStop } from "../tasks/flow-objective.js";
import { readTasksChecked } from "../tasks/tasks-store.js";

/** @typedef {import("../../../lib/types.js").PulseItem} PulseItem */
/** @typedef {import("../../../lib/types.js").Task} Task */
/** One child process through Pulse's runner: its stdout, or why it failed with what it printed.
 * @typedef {(bin: string, args: string[], cwd: string) =>
 *   Promise<{ ok: true, out: string } | { ok: false, why: string, text: string }>} Exec */
/** `exec` the runner, `fail` records a failure (the sweep is degraded), `cap` MAX_ITEMS_PER_CHECK.
 * `readBoard`, `readWays` and `stopOf` default to the real readers.
 * @typedef {{ exec: Exec, fail: (why: string) => void, cap: number,
 *   readBoard?: typeof readTasksChecked, readWays?: typeof readWaysOfWorking,
 *   stopOf?: typeof issueStop }} DeployedIo */

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** The exact session calls that move a deployed issue at Ready, not published (publish-tool.js
 * `landed`: Publish then asks the verdict and exits to Waiting for the proof). @param {string} n */
export const deployedAction = (n) =>
  `move #${n} to Publish (tasks op "flow", to "publish"), then call publish for #${n}: it goes to Waiting for the proof`; // prettier-ignore

/** The issues at Ready, not published whose stored How far lands on main, or null (recorded)
 * when the board cannot be read. @param {DeployedIo} io @param {import("../../../lib/ways-of-working.js").WaysOfWorking} ways
 * @returns {string[] | null} */
function waitingIssues(io, ways) {
  const board = (io.readBoard ?? readTasksChecked)();
  if (!board.ok) {
    io.fail("deployed check: the board cannot be read");
    return null;
  }
  /** @type {Task[]} */ const list = board.tasks;
  const stopOf = io.stopOf ?? issueStop;
  return openFlowIssues(list).filter((n) => {
    if (findOpenFlow(list, n)?.flow?.at !== "ready-not-published") return false;
    const stop = stopOf(list, n);
    return stop !== null && stopLandsOnMain(stop, ways);
  });
}

/** One issue's item from its deploy-check line, or null (waiting, not landed), or undefined when
 * the line is none of the verdict lines or GitHub was not read: that is recorded as a failure.
 * @param {DeployedIo} io @param {string} n @param {string} cwd @returns {Promise<PulseItem | null | undefined>} */
async function issueItem(io, n, cwd) {
  const r = await io.exec(process.execPath, [ISSUEKIT, "deploy-check", n], cwd);
  const text = r.ok ? r.out : r.text;
  const v = readIssueDeployLine(text);
  const id = `issue:${n}:deployed`;
  if (v?.state === "deployed")
    return { id, fp: `deployed ${v.url}`, action: "act", title: `#${n} is deployed (${v.url}) → ${deployedAction(n)}` }; // prettier-ignore
  if (v?.state === "failed")
    return { id, fp: `failed ${v.url}`, action: "ask", title: `the deploy that carries #${n} failed at "${v.job}" (${v.url})` }; // prettier-ignore
  if (v?.state === "waiting" || v?.state === "not-landed") return null;
  io.fail(`deploy-check ${n}: ${v?.state === "undecided" ? v.detail : r.ok ? text.trim() : r.why}`);
  return undefined;
}

/** Per project (PROJECT_DIR and the code folder): the sweep count, the sweep each waiting issue
 * was first seen waiting in and last checked in (by issue number), and each waiting issue's last
 * known item (null: waiting). An issue that is no longer waiting leaves every map at the next
 * sweep (the memory holds the waiting issues only); when it comes back it is new again.
 * @typedef {{ sweep: number, seen: Map<string, number>, checked: Map<string, number>,
 *   known: Map<string, PulseItem | null> }} DeployedMemory */
/** @type {Map<string, DeployedMemory>} */
const memory = new Map();

/** Test seam: forget every project's rotation and last known items. */
export function resetDeployedRotation() {
  memory.clear();
}

/** The order of the sweep's checks: never checked first, by the sweep first seen waiting; then
 * by the sweep last checked (a stable sort keeps board order on ties). @param {DeployedMemory} mem */
function byOwed(mem) {
  /** @param {string} n @returns {[number, number]} */
  const owed = (n) => {
    const c = mem.checked.get(n);
    return c === undefined ? [0, mem.seen.get(n) ?? mem.sweep] : [1, c];
  };
  return (/** @type {string} */ a, /** @type {string} */ b) => {
    const [x, y] = [owed(a), owed(b)];
    return x[0] - y[0] || x[1] - y[1];
  };
}

/** The check. Nothing (and no process) when the project does not deploy through CI or its way
 * of working is not recorded. At most `io.cap` deploy-checks run per sweep: the never checked
 * first, longest waiting first (the sweep first seen waiting), then the rest longest since their
 * last check; ties in board order. A new or returning issue is first seen now, so it never
 * overtakes one still awaiting its first check: an issue first seen waiting in sweep s gets its
 * first check by sweep s - 1 + ceil(E / cap), E the waiting issues in sweep s, however the list
 * changes around it (#201, the alternating-list starvation); an issue not checked
 * this sweep gives its last known item, so the list stays complete and nothing is pruned for the
 * cap alone.
 * @param {string} cwd @param {DeployedIo} io @returns {Promise<PulseItem[]>} */
export async function deployedNotInProof(cwd, io) {
  let ways;
  try {
    ways = (io.readWays ?? readWaysOfWorking)(PROJECT_DIR);
  } catch (e) {
    io.fail(`deployed check: ${why(e)}`);
    return [];
  }
  if (ways?.goLive !== "ci") return [];
  const issues = waitingIssues(io, ways) ?? [];
  const key = `${PROJECT_DIR}\0${cwd}`;
  /** @type {DeployedMemory} */ const fresh = { sweep: 0, seen: new Map(), checked: new Map(), known: new Map() }; // prettier-ignore
  const mem = memory.get(key) ?? fresh;
  memory.set(key, mem);
  mem.sweep += 1;
  for (const m of [mem.known, mem.checked, mem.seen])
    for (const n of [...m.keys()]) if (!issues.includes(n)) m.delete(n);
  for (const n of issues) if (!mem.seen.has(n)) mem.seen.set(n, mem.sweep);
  const asked = [...new Set(issues)].sort(byOwed(mem)).slice(0, io.cap);
  for (const n of asked) {
    mem.checked.set(n, mem.sweep);
    const item = await issueItem(io, n, cwd);
    if (item !== undefined) mem.known.set(n, item);
  }
  return issues.flatMap((n) => mem.known.get(n) ?? []);
}
